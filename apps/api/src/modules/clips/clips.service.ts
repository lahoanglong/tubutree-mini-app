import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Prisma, ShortVideo } from '@prisma/client';
import { articleClaimTexts } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { publicArticleWhere } from '../articles/public-article';
import { CatalogService } from '../catalog/catalog.service';
import { isPublicProduct, PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import { MINIAPP_RESTRICTED_PRODUCT_WHERE, channelProductWhere } from '../catalog/miniapp-restricted';
import { hidesRestrictedProducts } from '../../common/client-channel';
import { newClipId } from './clip-id';
import {
  CLIP_LIST_MAX,
  CLIP_PRODUCTS_MAX,
  type ClipListQuery,
  type CreateClipDto,
  type PresignClipDto,
  type UpdateClipDto,
} from './dto/clip.dto';
import { NOT_CONFIGURED_MESSAGE, newClipKey, PRESIGN_TTL_SECONDS, VideoStorage } from './video-storage.service';

export const CLIP_HOME_MAX = 10;
const CLIP_LIST_DEFAULT = 10;
/** Sitemap đọc hết id một lần; trần để một request không quét bảng vô hạn. */
const SITEMAP_MAX = 5000;
/** Trang riêng của video chỉ được lập chỉ mục khi đủ chữ để không thành trang mỏng. */
export const CLIP_INDEXABLE_TITLE_MIN = 20;
export const CLIP_INDEXABLE_CAPTION_MIN = 80;

export interface ClipProductCard {
  id: string;
  slug: string;
  name: string;
  price: number;
  salePrice: number | null;
  image: string | null;
}

export interface ClipCard {
  id: string;
  mp4Url: string;
  posterUrl: string;
  durationSec: number;
  title: string;
  caption: string;
  indexable: boolean;
  publishedAt: string;
  products: ClipProductCard[];
}

export interface ClipIdRow {
  id: string;
  updatedAt: string;
}

export interface BulkScheduleResult {
  scheduled: { id: string; scheduledAt: string }[];
  failed: { id: string; reason: string }[];
}

/** Video khách thấy được: đã đăng và hẹn giờ (nếu có) đã tới. Dùng chung với việc kiểm nguồn nội dung của đơn và sự kiện đo. */
export const publicClipWhere = (now: Date): Prisma.ShortVideoWhereInput => ({ status: 'PUBLISHED', OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] });

export const isClipIndexable = (c: { title: string; caption: string }): boolean =>
  c.title.trim().length >= CLIP_INDEXABLE_TITLE_MIN && c.caption.trim().length >= CLIP_INDEXABLE_CAPTION_MIN;

const isP2002 = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';
const isP2025 = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2025';
export const CLIP_STALE_MESSAGE = 'Video vừa được người khác đăng hoặc sửa. Tải lại để xem bản mới.';
const lowerTrim = (s: string): string => s.trim().toLowerCase();

/** Giờ đăng theo số video mỗi ngày, giờ Việt Nam. */
const SLOT_HOURS: Readonly<Record<1 | 2 | 3, readonly number[]>> = { 1: [19], 2: [7, 19], 3: [7, 12, 19] };
const VN_UTC_OFFSET_HOURS = 7;

/**
 * Rải `count` mốc đăng từ `startDate` (YYYY-MM-DD, ngày theo giờ Việt Nam): mỗi ngày `perDay` mốc, theo thứ tự. Việt Nam không đổi giờ mùa hè
 * nên cộng thẳng 7 giờ là đủ; giờ nào cũng từ 07:00 trở đi nên đổi sang UTC không lùi qua ngày hôm trước.
 */
export function scheduleSlots(startDate: string, perDay: 1 | 2 | 3, count: number): Date[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startDate);
  const hours = SLOT_HOURS[perDay];
  if (!m || !hours) throw new BadRequestException('Ngày bắt đầu phải có dạng YYYY-MM-DD và số video mỗi ngày là 1, 2 hoặc 3.');
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) throw new BadRequestException('Ngày bắt đầu không có thật.');
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, mo - 1, d + Math.floor(i / perDay), hours[i % perDay]! - VN_UTC_OFFSET_HOURS)));
}

/** Khoá R2 của video và ảnh bìa phải cùng mã, đúng dạng `clips/<yyyy>/<mm>/<mã>.mp4|jpg`. */
const CLIP_KEY = /^clips\/\d{4}\/\d{2}\/([A-Za-z0-9_-]+)\.(mp4|jpg)$/;
export function assertClipKeys(key: string, posterKey: string): void {
  const v = CLIP_KEY.exec(key);
  const p = CLIP_KEY.exec(posterKey);
  if (!v || v[2] !== 'mp4' || !p || p[2] !== 'jpg' || key.slice(0, -4) !== posterKey.slice(0, -4)) throw new BadRequestException('Khoá tệp video hoặc ảnh bìa không hợp lệ');
}

/** Lời báo cho admin: từng câu bị chặn kèm ô chứa nó. */
export function clipClaimMessage(problems: readonly { field: 'title' | 'caption'; sentence: string }[]): string {
  const label = { title: 'Tiêu đề', caption: 'Chú thích' } as const;
  const lines = problems.slice(0, 8).map((p) => `${label[p.field]}: "${p.sentence}"`);
  const more = problems.length > 8 ? ` (và ${problems.length - 8} câu khác)` : '';
  return `Chưa đăng được: có câu hứa chữa bệnh, diệt khuẩn hoặc so sánh tuyệt đối ("chữa", "điều trị", "tốt nhất", "cam kết"...). Sửa các câu sau rồi đăng lại: ${lines.join('; ')}${more}.`;
}

/** Con trỏ phân trang: mốc đăng và id của video cuối trang, mã hoá một chuỗi để máy khách không đoán cấu trúc. */
/** Số lượt đọc tối đa để Mini App lấp đủ một trang video sau khi bỏ video chỉ gắn hàng hạn chế. */
const CLIP_FILL_ROUNDS = 4;
const encodeCursor = (v: { publishedAt: Date | null; id: string }): string => Buffer.from(`${(v.publishedAt ?? new Date(0)).toISOString()}|${v.id}`).toString('base64url');
function decodeCursor(cursor: string): { at: Date; id: string } {
  const [iso, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const at = new Date(iso ?? '');
  if (!id || Number.isNaN(at.getTime())) throw new BadRequestException('Con trỏ phân trang không hợp lệ');
  return { at, id };
}

type CatalogCard = Awaited<ReturnType<CatalogService['cardsByIds']>>[number];
interface LiveTargets {
  products: Set<string>;
  articles: Set<string>;
}

const toProductCard = (c: CatalogCard): ClipProductCard => ({ id: c.id, slug: c.slug, name: c.name, price: c.basePrice, salePrice: c.salePrice, image: c.thumbnail });

/**
 * Video ngắn của Cẩm nang. Công khai chỉ thấy video PUBLISHED mà `scheduledAt` trống hoặc đã qua (nháp, chờ duyệt, lưu trữ và video hẹn giờ chưa tới
 * đều 404 hoặc vắng khỏi danh sách). Trạng thái chỉ đổi qua `submit` (STAFF/ADMIN), `publish`, `unpublish` và `bulkSchedule` (ADMIN).
 *
 * `publishedAt` của video PUBLISHED là lúc video lên công khai: đăng hẹn giờ đặt nó bằng `scheduledAt`, nên xếp theo `publishedAt` cũng là xếp theo
 * `coalesce(scheduledAt, publishedAt)` mà không cần biểu thức trong câu truy vấn.
 */
@Injectable()
export class ClipsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly storage: VideoStorage,
  ) {}

  // ---------- Công khai ----------

  private publicWhere(now: Date): Prisma.ShortVideoWhereInput {
    return publicClipWhere(now);
  }

  async listPublic(q: Pick<ClipListQuery, 'cursor' | 'limit' | 'topic' | 'product'>): Promise<{ items: ClipCard[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(q.limit ?? CLIP_LIST_DEFAULT, 1), CLIP_LIST_MAX);
    const and: Prisma.ShortVideoWhereInput[] = [this.publicWhere(new Date())];
    if (q.topic) and.push({ topic: { slug: q.topic } });
    if (q.product) {
      const product = await this.prisma.product.findFirst({ where: channelProductWhere({ slug: q.product, ...PUBLIC_PRODUCT_WHERE }), select: { id: true } });
      if (!product) return { items: [], nextCursor: null };
      and.push({ productIds: { has: product.id } });
    }
    const after = (c: { at: Date; id: string }): Prisma.ShortVideoWhereInput => ({ OR: [{ publishedAt: { lt: c.at } }, { publishedAt: c.at, id: { lt: c.id } }] });
    let cursor = q.cursor ? decodeCursor(q.cursor) : null;
    const items: ClipCard[] = [];
    // Mini App bỏ video chỉ gắn hàng hạn chế (`toCards`): đọc tiếp tới khi đủ trang, để danh sách không trả trang rỗng mà vẫn còn trang sau.
    // Web chỉ đọc một lượt như trước.
    for (let round = 1; ; round++) {
      const need = limit - items.length;
      const rows = await this.prisma.shortVideo.findMany({
        where: { AND: cursor ? [...and, after(cursor)] : and },
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        take: need + 1,
      });
      const page = rows.slice(0, need);
      items.push(...(await this.toCards(page)));
      if (rows.length <= need) return { items, nextCursor: null };
      const next = encodeCursor(page[page.length - 1]!);
      if (items.length >= limit || !hidesRestrictedProducts() || round >= CLIP_FILL_ROUNDS) return { items, nextCursor: next };
      cursor = decodeCursor(next);
    }
  }

  /** Dải "Video mẹo" của Trang chủ: vài video đăng gần nhất. */
  async homePublic(): Promise<ClipCard[]> {
    const rows = await this.prisma.shortVideo.findMany({ where: this.publicWhere(new Date()), orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], take: CLIP_HOME_MAX });
    return this.toCards(rows);
  }

  /** Id và ngày sửa của video có trang riêng được lập chỉ mục, cho sitemap. */
  async publicIds(): Promise<ClipIdRow[]> {
    const rows = await this.prisma.shortVideo.findMany({
      where: this.publicWhere(new Date()),
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: SITEMAP_MAX,
      select: { id: true, title: true, caption: true, updatedAt: true },
    });
    return rows.filter(isClipIndexable).map((r) => ({ id: r.id, updatedAt: r.updatedAt.toISOString() }));
  }

  async getPublic(id: string): Promise<ClipCard> {
    const row = await this.prisma.shortVideo.findFirst({ where: { id, ...this.publicWhere(new Date()) } });
    const card = row ? (await this.toCards([row]))[0] : undefined;
    if (!card) throw new NotFoundException('Không tìm thấy video');
    return card;
  }

  // ---------- Quản trị ----------

  async presign(dto: PresignClipDto) {
    const id = newClipId();
    const now = new Date();
    const key = newClipKey(now, id, 'mp4');
    const posterKey = newClipKey(now, id, 'jpg');
    // Tuần tự: kho chưa cấu hình thì cả hai đều 503, lỗi nào tới trước cũng cùng một lời báo.
    const upload = await this.storage.presignUpload(key, 'video/mp4', dto.bytes);
    const posterUpload = await this.storage.presignUpload(posterKey, 'image/jpeg', dto.posterBytes);
    return { key, upload, posterKey, posterUpload };
  }

  async adminList(status?: ShortVideo['status']) {
    const rows = await this.prisma.shortVideo.findMany({ where: status ? { status } : {}, orderBy: [{ updatedAt: 'desc' }], take: 500 });
    return this.withProducts(rows);
  }

  /** Video mới luôn là nháp: không có đường đăng ngay lúc tạo. */
  async create(dto: CreateClipDto, userId: string) {
    if (!this.storage.isConfigured()) throw new ServiceUnavailableException(NOT_CONFIGURED_MESSAGE);
    assertClipKeys(dto.key, dto.posterKey);
    const data = {
      storageKey: dto.key,
      mp4Url: this.storage.publicUrl(dto.key),
      posterUrl: this.storage.publicUrl(dto.posterKey),
      durationSec: dto.durationSec,
      width: dto.width,
      height: dto.height,
      bytes: dto.bytes,
      title: dto.title ?? '',
      caption: dto.caption ?? '',
      topicId: await this.checkedTopicId(dto.topicId),
      articleId: await this.checkedArticleId(dto.articleId),
      productIds: await this.checkedProductIds(dto.productIds),
    };
    try {
      const row = await this.prisma.shortVideo.create({ data: { ...data, status: 'DRAFT', createdById: userId } });
      return (await this.withProducts([row]))[0]!;
    } catch (e) {
      throw isP2002(e) ? new ConflictException('Video này đã được tạo rồi.') : e;
    }
  }

  async update(id: string, dto: UpdateClipDto, role: string) {
    const cur = await this.findOrThrow(id);
    // Đăng là việc của ADMIN: nhân viên sửa video đang hiện cho khách sẽ là đăng nội dung mới không qua duyệt.
    if (cur.status === 'PUBLISHED' && role !== 'ADMIN') throw new ForbiddenException('Video đã đăng chỉ ADMIN sửa được. Nhờ ADMIN gỡ về nháp nếu cần sửa.');
    const next = {
      title: dto.title ?? cur.title,
      caption: dto.caption ?? cur.caption,
      topicId: dto.topicId !== undefined ? await this.checkedTopicId(dto.topicId) : cur.topicId,
      articleId: dto.articleId !== undefined ? await this.checkedArticleId(dto.articleId) : cur.articleId,
      productIds: dto.productIds !== undefined ? await this.checkedProductIds(dto.productIds) : cur.productIds,
    };
    if (cur.status === 'PUBLISHED') {
      this.assertHasLiveTarget(next, await this.liveTargets([next]));
      const report = this.claimReport(next);
      if (report.block.length > 0) throw new BadRequestException(clipClaimMessage(report.block));
      const acked = new Set(cur.warnAck.map(lowerTrim));
      if (report.warn.some((w) => !acked.has(w))) throw new BadRequestException('Video đang đăng có chữ mới cần xác nhận, hãy bấm Đăng lại');
    }
    // Lời xác nhận cảnh báo gắn với chữ lúc xác nhận: chữ đổi ở video chưa đăng thì xác nhận cũ hết giá trị (hẹn giờ hàng loạt đọc lại warnAck đã lưu).
    const textChanged = next.title !== cur.title || next.caption !== cur.caption;
    // Kiểm "đã đăng" ở trên chỉ dựa vào dòng đọc lúc đầu: ADMIN đăng xen giữa lúc đọc và lúc ghi thì nhân viên phải thua ngay trong lệnh ghi.
    const where = role !== 'ADMIN' ? { id, status: { not: 'PUBLISHED' as const } } : { id };
    let row;
    try {
      row = await this.prisma.shortVideo.update({ where, data: cur.status !== 'PUBLISHED' && textChanged ? { ...next, warnAck: [] } : next });
    } catch (e) {
      if (isP2025(e) && role !== 'ADMIN') throw new ConflictException(CLIP_STALE_MESSAGE);
      throw e;
    }
    return (await this.withProducts([row]))[0]!;
  }

  /** Nháp sang "chờ duyệt". Người soạn (STAFF MARKETING hay ADMIN) gọi được; chỉ ADMIN mới đăng. */
  async submit(id: string) {
    const cur = await this.findOrThrow(id);
    if (cur.status !== 'DRAFT') throw new BadRequestException('Chỉ video nháp mới gửi duyệt được.');
    const row = await this.prisma.shortVideo.update({ where: { id }, data: { status: 'IN_REVIEW' } });
    return (await this.withProducts([row]))[0]!;
  }

  /**
   * Đăng (hoặc đăng lại để xác nhận thêm chữ cảnh báo, hay đổi giờ hẹn): video gắn ít nhất một sản phẩm hoặc một bài, không còn chữ CHẶN, mọi chữ
   * CẢNH BÁO nằm trong `warnAck`. `scheduledAt` ở tương lai thì video chỉ hiện công khai từ mốc đó; thiếu hoặc đã qua thì hiện ngay.
   * Đăng lại video đang đăng mà không gửi `scheduledAt` giữ nguyên lịch cũ để không đẩy video lên đầu dải.
   */
  async publish(id: string, adminId: string, warnAck: readonly string[] = [], scheduledAt?: string) {
    const cur = await this.findOrThrow(id);
    if (cur.status === 'ARCHIVED') throw new BadRequestException('Video đã lưu trữ, không đăng được.');
    const now = new Date();
    const warn = this.assertPublishable(cur, warnAck, await this.liveTargets([cur]), now);
    const at = scheduledAt ? new Date(scheduledAt) : null;
    let schedule: { scheduledAt: Date | null; publishedAt: Date };
    if (at && at > now) schedule = { scheduledAt: at, publishedAt: at };
    else if (at) schedule = { scheduledAt: null, publishedAt: now };
    else if (cur.status === 'PUBLISHED' && cur.publishedAt) schedule = { scheduledAt: cur.scheduledAt, publishedAt: cur.publishedAt };
    else schedule = { scheduledAt: null, publishedAt: now };
    // Luật đăng ở trên kiểm theo bản vừa đọc: video đã đổi trạng thái xen giữa lúc đọc và lúc ghi thì thua ngay trong lệnh ghi, không đăng đè.
    let row;
    try {
      row = await this.prisma.shortVideo.update({ where: { id, status: cur.status }, data: { status: 'PUBLISHED', ...schedule, reviewedById: adminId, warnAck: warn } });
    } catch (e) {
      if (isP2025(e)) throw new ConflictException(CLIP_STALE_MESSAGE);
      throw e;
    }
    return (await this.withProducts([row]))[0]!;
  }

  /** Gỡ về nháp (video đang đăng hoặc hẹn giờ) hoặc trả về nháp (video chờ duyệt). */
  async unpublish(id: string) {
    const cur = await this.findOrThrow(id);
    if (cur.status === 'DRAFT') throw new BadRequestException('Video đang là bản nháp.');
    const row = await this.prisma.shortVideo.update({ where: { id }, data: { status: 'DRAFT', scheduledAt: null, warnAck: [] } });
    return (await this.withProducts([row]))[0]!;
  }

  /**
   * Hẹn giờ đăng nhiều video: mỗi video phải qua đúng luật đăng như `publish` (chữ CHẶN, chữ CẢNH BÁO chưa xác nhận, thiếu sản phẩm/bài). Video lỗi không
   * chiếm mốc nào và được trả về trong `failed`; các video còn lại nhận mốc liên tiếp theo thứ tự `ids`.
   */
  async bulkSchedule(ids: readonly string[], startDate: string, perDay: 1 | 2 | 3, adminId: string): Promise<BulkScheduleResult> {
    const wanted = [...new Set(ids)];
    const rows = await this.prisma.shortVideo.findMany({ where: { id: { in: wanted } } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const live = await this.liveTargets(rows);
    const now = new Date();
    const failed: BulkScheduleResult['failed'] = [];
    const ok: { row: ShortVideo; warn: string[] }[] = [];
    for (const id of wanted) {
      const row = byId.get(id);
      if (!row) {
        failed.push({ id, reason: 'Không tìm thấy video' });
        continue;
      }
      if (row.status !== 'DRAFT' && row.status !== 'IN_REVIEW') {
        failed.push({ id, reason: 'Chỉ video nháp hoặc chờ duyệt mới hẹn giờ được' });
        continue;
      }
      try {
        ok.push({ row, warn: this.assertPublishable(row, row.warnAck, live, now) });
      } catch (e) {
        failed.push({ id, reason: e instanceof BadRequestException ? errorText(e) : 'Không hẹn giờ được' });
      }
    }
    const slots = scheduleSlots(startDate, perDay, ok.length);
    const scheduled: BulkScheduleResult['scheduled'] = [];
    for (const [i, { row, warn }] of ok.entries()) {
      const at = slots[i]!;
      await this.prisma.shortVideo.update({ where: { id: row.id }, data: { status: 'PUBLISHED', scheduledAt: at, publishedAt: at, reviewedById: adminId, warnAck: warn } });
      scheduled.push({ id: row.id, scheduledAt: at.toISOString() });
    }
    return { scheduled, failed };
  }

  // ---------- Dùng chung ----------

  private async findOrThrow(id: string): Promise<ShortVideo> {
    const row = await this.prisma.shortVideo.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy video');
    return row;
  }

  private claimReport(v: { title: string; caption: string }) {
    return articleClaimTexts([
      { field: 'title' as const, text: v.title },
      { field: 'caption' as const, text: v.caption },
    ]);
  }

  /** Sản phẩm đang bán và bài đã đăng trong số những gì các video gắn vào: một lần tra cho cả lô. */
  private async liveTargets(rows: readonly { productIds: readonly string[]; articleId: string | null }[]): Promise<LiveTargets> {
    const productIds = [...new Set(rows.flatMap((r) => r.productIds))];
    const articleIds = [...new Set(rows.flatMap((r) => (r.articleId ? [r.articleId] : [])))];
    const [products, articles] = await Promise.all([
      productIds.length ? this.prisma.product.findMany({ where: { id: { in: productIds }, ...PUBLIC_PRODUCT_WHERE }, select: { id: true } }) : [],
      articleIds.length ? this.prisma.article.findMany({ where: { id: { in: articleIds }, ...publicArticleWhere(new Date()) }, select: { id: true } }) : [],
    ]);
    return { products: new Set(products.map((p) => p.id)), articles: new Set(articles.map((a) => a.id)) };
  }

  /** Video phải dẫn khách tới đâu đó: ít nhất một sản phẩm đang bán hoặc một bài đã đăng (gắn vào mã đã ẩn/chưa đăng thì không tính). */
  private assertHasLiveTarget(v: { productIds: readonly string[]; articleId: string | null }, live: LiveTargets) {
    if (v.productIds.some((id) => live.products.has(id)) || (v.articleId !== null && live.articles.has(v.articleId))) return;
    throw new BadRequestException('Chưa đăng được: video cần gắn ít nhất một sản phẩm hoặc một bài Cẩm nang đang hiện với khách (sản phẩm đang bán, bài đã đăng).');
  }

  /** Luật đăng. Trả các từ cảnh báo hiện có (đã được xác nhận) để lưu vào `warnAck`. */
  private assertPublishable(v: ShortVideo, warnAck: readonly string[], live: LiveTargets, now: Date): string[] {
    if (now.getTime() < v.createdAt.getTime() + PRESIGN_TTL_SECONDS * 1000) throw new BadRequestException('Video vừa tải lên, chờ vài phút rồi đăng.');
    this.assertHasLiveTarget(v, live);
    const report = this.claimReport(v);
    if (report.block.length > 0) throw new BadRequestException(clipClaimMessage(report.block));
    const acked = new Set(warnAck.map(lowerTrim));
    const unacked = report.warn.filter((w) => !acked.has(w));
    if (unacked.length > 0) throw new BadRequestException(`Còn chữ cần xác nhận: ${unacked.join(', ')}`);
    return report.warn;
  }

  /** Chủ đề phải có thật (kể cả chủ đề đã tắt, như bài viết). */
  private async checkedTopicId(id: string | null | undefined): Promise<string | null> {
    if (id === undefined || id === null || id.trim() === '') return null;
    const t = await this.prisma.articleTopic.findUnique({ where: { id }, select: { id: true } });
    if (!t) throw new BadRequestException('Không tìm thấy chủ đề');
    return t.id;
  }

  private async checkedArticleId(id: string | null | undefined): Promise<string | null> {
    if (id === undefined || id === null || id.trim() === '') return null;
    const a = await this.prisma.article.findUnique({ where: { id }, select: { id: true } });
    if (!a) throw new BadRequestException('Không tìm thấy bài viết');
    return a.id;
  }

  /** Mã sản phẩm: bỏ trùng, giữ thứ tự, tối đa 3 và phải có thật (sản phẩm đang ẩn vẫn gắn được, trang khách tự bỏ qua). */
  private async checkedProductIds(ids: readonly string[] | undefined): Promise<string[]> {
    const wanted = [...new Set((ids ?? []).map((s) => s.trim()).filter(Boolean))];
    if (wanted.length > CLIP_PRODUCTS_MAX) throw new BadRequestException(`Tối đa ${CLIP_PRODUCTS_MAX} sản phẩm gắn kèm.`);
    if (wanted.length === 0) return [];
    const found = await this.prisma.product.findMany({ where: { id: { in: wanted } }, select: { id: true } });
    const ok = new Set(found.map((p) => p.id));
    const missing = wanted.filter((id) => !ok.has(id));
    if (missing.length > 0) throw new BadRequestException(`Không tìm thấy sản phẩm: ${missing.join(', ')}`);
    return wanted;
  }

  /**
   * Mini App đang ẩn nhóm hàng hạn chế: bỏ video chỉ gắn sản phẩm của nhóm đó (video quay chính món hàng). Video gắn thêm món khác hay chỉ gắn bài
   * Cẩm nang vẫn hiện, thẻ sản phẩm của nó đã qua lọc kênh ở `cardsByIds`.
   */
  private async channelRows<R extends Pick<ShortVideo, 'productIds'>>(rows: readonly R[]): Promise<R[]> {
    if (!hidesRestrictedProducts()) return [...rows];
    const ids = [...new Set(rows.flatMap((r) => r.productIds))];
    if (ids.length === 0) return [...rows];
    const restricted = new Set(
      (await this.prisma.product.findMany({ where: { AND: [{ id: { in: ids } }, MINIAPP_RESTRICTED_PRODUCT_WHERE] }, select: { id: true } })).map((p) => p.id),
    );
    return rows.filter((r) => r.productIds.length === 0 || r.productIds.some((id) => !restricted.has(id)));
  }

  /** Thẻ công khai: chỉ sản phẩm đang bán, theo thứ tự đã gắn. Một lần tra catalog cho cả trang. */
  private async toCards(all: readonly ShortVideo[]): Promise<ClipCard[]> {
    const rows = await this.channelRows(all);
    const ids = [...new Set(rows.flatMap((r) => r.productIds.slice(0, CLIP_PRODUCTS_MAX)))];
    const byId = new Map((await this.catalog.cardsByIds(ids)).map((c) => [c.id, c]));
    return rows.map((r) => ({
      id: r.id,
      mp4Url: r.mp4Url,
      posterUrl: r.posterUrl,
      durationSec: r.durationSec,
      title: r.title,
      caption: r.caption,
      indexable: isClipIndexable(r),
      publishedAt: (r.scheduledAt ?? r.publishedAt ?? r.createdAt).toISOString(),
      products: r.productIds
        .slice(0, CLIP_PRODUCTS_MAX)
        .map((id) => byId.get(id))
        .filter((c): c is CatalogCard => Boolean(c))
        .map(toProductCard),
    }));
  }

  /** Bản admin kèm tên sản phẩm gắn kèm và cờ đang bán, để form hiện tên thay vì mã. */
  private async withProducts(rows: readonly ShortVideo[]) {
    const ids = [...new Set(rows.flatMap((r) => r.productIds))];
    const found = ids.length
      ? await this.prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, slug: true, isActive: true, approvalStatus: true } })
      : [];
    const byId = new Map(found.map((p) => [p.id, p]));
    return rows.map((r) => ({
      ...r,
      indexable: isClipIndexable(r),
      products: r.productIds.map((id) => {
        const p = byId.get(id);
        return { id, name: p?.name ?? id, slug: p?.slug ?? null, onSale: p ? isPublicProduct(p) : false };
      }),
    }));
  }
}

/** Câu lỗi 400 của Nest là chuỗi hoặc `{ message }`. */
function errorText(e: BadRequestException): string {
  const body = e.getResponse();
  const m = typeof body === 'string' ? body : (body as { message?: unknown }).message;
  return Array.isArray(m) ? String(m[0]) : String(m ?? e.message);
}
