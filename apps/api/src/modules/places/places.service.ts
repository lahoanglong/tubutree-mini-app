import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Place, Prisma } from '@prisma/client';
import { ARTICLE_SLUG_RE, placeClaimReport, PLACES_PER_ARTICLE_MAX, safeArticleUrl, type PlaceCheckStatus, type PlaceClaimField, type PublicPlace } from '@tubutree/shared-types';
import { paginated, skipTake } from '../../common/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import type { CreatePlaceDto, PlaceCheckDays, PlaceView, UpdatePlaceDto } from './dto/place.dto';
import { hasPlaceToken, placeSlugsIn, renderPlaceTokens, type PlaceRenderMode } from './place-tokens';
import { ARTICLE_PLACES_ENABLED_KEY } from './places.constants';

const DAY_MS = 86_400_000;

/** Ảnh trên máy chủ của Google (Maps, Street View, ảnh người dùng) không phải ảnh Tubu tự chụp. */
const GOOGLE_HOST = /(^|\.)(google(\.[a-z]{2,3}){1,2}|googleusercontent\.com|ggpht\.com|googleapis\.com|gstatic\.com|goo\.gl)$/i;

const prismaCode = (e: unknown): string | undefined => (typeof e === 'object' && e !== null ? (e as { code?: string }).code : undefined);
const notFound = () => new NotFoundException('Không tìm thấy địa điểm');

const TEXT_LABEL: Record<PlaceClaimField, string> = { placeName: 'Tên', area: 'Khu vực', kind: 'Loại', note: 'Ghi chú', openingHours: 'Giờ mở cửa' };

/** Chữ hiện công khai ngay, không qua bước duyệt như bài, nên qua bộ lọc 2 mức của Cẩm nang (bản cho địa điểm). */
function assertPlaceText(dto: Pick<UpdatePlaceDto, 'name' | 'area' | 'kind' | 'note' | 'openingHours'>, warnAck: readonly string[] | undefined): void {
  const { block, warn } = placeClaimReport({ placeName: dto.name, area: dto.area, kind: dto.kind, note: dto.note, openingHours: dto.openingHours });
  const first = block[0];
  if (first) throw new BadRequestException(`${TEXT_LABEL[first.field]} có chữ không được dùng (hứa chữa bệnh, diệt khuẩn hoặc so sánh tuyệt đối): "${first.sentence}"`);
  const acked = new Set((warnAck ?? []).map((w) => w.trim().toLowerCase()));
  const unacked = warn.filter((w) => !acked.has(w));
  if (unacked.length > 0) throw new BadRequestException(`Còn chữ cần xác nhận: ${unacked.join(', ')}. Tích xác nhận từng từ rồi lưu lại.`);
}

function assertPlaceSlug(slug: string): string {
  if (!ARTICLE_SLUG_RE.test(slug)) throw new BadRequestException('Slug chỉ gồm chữ thường không dấu, số và dấu gạch nối (vd cho-da-lat).');
  return slug;
}

function ownPhoto(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const url = safeArticleUrl(raw, 'src');
  if (!url || url.startsWith('/') || !URL.canParse(url)) throw new BadRequestException('Ảnh phải là link bắt đầu bằng https://');
  if (GOOGLE_HOST.test(new URL(url).hostname)) throw new BadRequestException('Chỉ dùng ảnh Tubu tự chụp, không dùng ảnh từ Google.');
  return url;
}

function mapsUrl(p: Pick<Place, 'name' | 'area' | 'googlePlaceId'>): string {
  const q = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.name}, ${p.area}`)}`;
  return p.googlePlaceId ? `${q}&query_place_id=${encodeURIComponent(p.googlePlaceId)}` : q;
}

function checkStatus(p: Pick<Place, 'checkedAt' | 'expiresAt'>, now: Date): PlaceCheckStatus {
  if (!p.checkedAt) return 'unchecked';
  return !p.expiresAt || p.expiresAt <= now ? 'due' : 'fresh';
}

const toPublic = (p: Place & { checkedAt: Date }, now: Date): PublicPlace => ({
  slug: p.slug,
  name: p.name,
  area: p.area,
  kind: p.kind,
  note: p.note,
  photoUrl: p.photoUrl,
  openingHours: p.openingHours,
  checkedAt: p.checkedAt.toISOString(),
  stale: checkStatus(p, now) !== 'fresh',
  mapsUrl: mapsUrl(p),
});

const isChecked = (p: Place): p is Place & { checkedAt: Date } => p.checkedAt !== null;

const toAdmin = (p: Place, now: Date, names: ReadonlyMap<string, string | null>) => ({
  id: p.id,
  slug: p.slug,
  name: p.name,
  area: p.area,
  kind: p.kind,
  googlePlaceId: p.googlePlaceId,
  note: p.note,
  photoUrl: p.photoUrl,
  openingHours: p.openingHours,
  mapsUrl: mapsUrl(p),
  status: checkStatus(p, now),
  checkedAt: p.checkedAt?.toISOString() ?? null,
  expiresAt: p.expiresAt?.toISOString() ?? null,
  checkedByName: p.checkedById ? (names.get(p.checkedById) ?? null) : null,
  deletedAt: p.deletedAt?.toISOString() ?? null,
});

/**
 * Địa điểm biên tập cho bài Cẩm nang (cờ `articles.places_enabled`, mặc định TẮT). Mọi chữ là của Tubu: service này cố ý không nhận nhà cung cấp dữ liệu trực tiếp,
 * nên dữ liệu của nhà cung cấp bản đồ không có đường vào DB, API bài viết, JSON-LD hay prompt AI.
 */
@Injectable()
export class PlacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
  ) {}

  private async enabled(): Promise<boolean> {
    return (await this.config.get<unknown>(ARTICLE_PLACES_ENABLED_KEY, false)) === true;
  }

  private async assertEnabled(): Promise<void> {
    if (!(await this.enabled())) throw new NotFoundException();
  }

  /**
   * Thay thẻ `{{place:…}}` trong bài công khai. Bài không có thẻ trả nguyên đối tượng. Cờ tắt thì bỏ thẻ và không thêm khoá nào: tắt cờ sau khi đã có bài dùng thẻ
   * không để lại ngoặc nhọn trước mắt khách. Địa điểm chưa kiểm lần nào không hiện.
   */
  async applyToArticle<T extends { bodyHtml: string }>(article: T, mode: PlaceRenderMode): Promise<T & { places?: PublicPlace[] }> {
    if (!hasPlaceToken(article.bodyHtml)) return article;
    if (!(await this.enabled())) return { ...article, bodyHtml: renderPlaceTokens(article.bodyHtml, new Map(), mode) };
    const slugs = placeSlugsIn(article.bodyHtml).slice(0, PLACES_PER_ARTICLE_MAX);
    const rows = slugs.length > 0 ? await this.prisma.place.findMany({ where: { slug: { in: slugs }, deletedAt: null, checkedAt: { not: null } } }) : [];
    const now = new Date();
    const bySlug = new Map(rows.filter(isChecked).map((r) => [r.slug, toPublic(r, now)]));
    const bodyHtml = renderPlaceTokens(article.bodyHtml, bySlug, mode);
    return mode === 'cards' ? { ...article, bodyHtml, places: slugs.flatMap((s) => bySlug.get(s) ?? []) } : { ...article, bodyHtml };
  }

  async adminList(q: { page: number; limit: number; view: PlaceView; slugs?: string }) {
    await this.assertEnabled();
    const now = new Date();
    const due: Prisma.PlaceWhereInput = { deletedAt: null, OR: [{ expiresAt: null }, { expiresAt: { lte: now } }] };
    const slugs = (q.slugs ?? '').split(',').filter((s) => ARTICLE_SLUG_RE.test(s));
    const where: Prisma.PlaceWhereInput = {
      ...(q.view === 'due' ? due : { deletedAt: q.view === 'deleted' ? { not: null } : null }),
      ...(q.slugs !== undefined ? { slug: { in: slugs } } : {}),
    };
    const orderBy: Prisma.PlaceOrderByWithRelationInput[] = q.view === 'due' ? [{ expiresAt: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }] : [{ updatedAt: 'desc' }, { id: 'asc' }];
    const [rows, total, dueCount] = await Promise.all([
      this.prisma.place.findMany({ where, orderBy, ...skipTake(q.page, q.limit) }),
      this.prisma.place.count({ where }),
      this.prisma.place.count({ where: due }),
    ]);
    const names = await this.checkerNames(rows);
    return { ...paginated(rows.map((r) => toAdmin(r, now, names)), q.page, q.limit, total), dueCount };
  }

  /** Địa điểm mới ở trạng thái "chưa kiểm": chỉ hiện với khách sau khi có người bấm Đã kiểm. */
  async create(dto: CreatePlaceDto, adminId: string) {
    await this.assertEnabled();
    assertPlaceText(dto, dto.warnAck);
    const data = {
      slug: assertPlaceSlug(dto.slug),
      name: dto.name,
      area: dto.area,
      kind: dto.kind,
      note: dto.note,
      googlePlaceId: dto.googlePlaceId || null,
      photoUrl: ownPhoto(dto.photoUrl),
      openingHours: dto.openingHours || null,
      createdById: adminId,
      updatedById: adminId,
    };
    return this.write(() => this.prisma.place.create({ data }));
  }

  async update(id: string, dto: UpdatePlaceDto, adminId: string) {
    await this.assertEnabled();
    assertPlaceText(dto, dto.warnAck);
    const data: Prisma.PlaceUpdateInput = {
      ...(dto.slug !== undefined ? { slug: assertPlaceSlug(dto.slug) } : {}),
      ...(dto.name !== undefined ? { name: dto.name } : {}),
      ...(dto.area !== undefined ? { area: dto.area } : {}),
      ...(dto.kind !== undefined ? { kind: dto.kind } : {}),
      ...(dto.note !== undefined ? { note: dto.note } : {}),
      ...(dto.googlePlaceId !== undefined ? { googlePlaceId: dto.googlePlaceId || null } : {}),
      ...(dto.photoUrl !== undefined ? { photoUrl: ownPhoto(dto.photoUrl) } : {}),
      ...(dto.openingHours !== undefined ? { openingHours: dto.openingHours || null } : {}),
      updatedById: adminId,
    };
    return this.write(() => this.prisma.place.update({ where: { id, deletedAt: null }, data }));
  }

  async check(id: string, days: PlaceCheckDays, adminId: string) {
    await this.assertEnabled();
    const checkedAt = new Date();
    const data = { checkedAt, expiresAt: new Date(checkedAt.getTime() + days * DAY_MS), checkedById: adminId, updatedById: adminId };
    return this.write(() => this.prisma.place.update({ where: { id, deletedAt: null }, data }));
  }

  /** Xoá mềm: slug vẫn được giữ chỗ để thẻ cũ trong bài không trỏ nhầm sang địa điểm khác. */
  async remove(id: string, adminId: string) {
    await this.assertEnabled();
    return this.write(() => this.prisma.place.update({ where: { id, deletedAt: null }, data: { deletedAt: new Date(), updatedById: adminId } }));
  }

  async restore(id: string, adminId: string) {
    await this.assertEnabled();
    return this.write(() => this.prisma.place.update({ where: { id, deletedAt: { not: null } }, data: { deletedAt: null, updatedById: adminId } }));
  }

  private async write(run: () => Promise<Place>) {
    try {
      const p = await run();
      return toAdmin(p, new Date(), await this.checkerNames([p]));
    } catch (e) {
      if (prismaCode(e) === 'P2025') throw notFound();
      if (prismaCode(e) === 'P2002') throw new ConflictException('Slug này đã có địa điểm khác dùng (kể cả địa điểm đã xoá).');
      throw e;
    }
  }

  private async checkerNames(rows: readonly Pick<Place, 'checkedById'>[]): Promise<Map<string, string | null>> {
    const ids = [...new Set(rows.flatMap((r) => r.checkedById ?? []))];
    if (ids.length === 0) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } });
    return new Map(users.map((u) => [u.id, u.fullName]));
  }
}
