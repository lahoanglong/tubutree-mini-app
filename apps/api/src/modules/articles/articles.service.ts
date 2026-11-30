import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Article, Prisma } from '@prisma/client';
import { ARTICLE_PRODUCTS_MAX, ARTICLE_SLUG_RE, articleClaimProblems, safeArticleUrl, sanitizeArticleHtml, type ArticleClaimProblem } from '@tubutree/shared-types';
import { paginated } from '../../common/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { CatalogService } from '../catalog/catalog.service';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import type { ArticleStatusInput, CreateArticleDto, UpdateArticleDto } from './dto/article.dto';

/** Slug trùng đường dẫn con của API công khai (`GET /articles/public-slugs`) thì bài không mở được. */
const RESERVED_SLUGS = new Set(['public-slugs']);
/** Sitemap đọc hết slug một lần; trần để một request không quét bảng vô hạn. */
const SITEMAP_MAX = 5000;
export const RELATED_ARTICLES = 3;

export interface ArticleListItem {
  slug: string;
  title: string;
  description: string;
  coverImage: string | null;
  coverAlt: string | null;
  publishedAt: string;
  updatedAt: string;
}

export interface ArticleSlugRow {
  slug: string;
  updatedAt: string;
}

const LIST_SELECT = {
  slug: true,
  title: true,
  description: true,
  coverImage: true,
  coverAlt: true,
  publishedAt: true,
  contentUpdatedAt: true,
} satisfies Prisma.ArticleSelect;

type ListRow = Prisma.ArticleGetPayload<{ select: typeof LIST_SELECT }>;

const toListItem = (a: ListRow): ArticleListItem => ({
  slug: a.slug,
  title: a.title,
  description: a.description,
  coverImage: a.coverImage,
  coverAlt: a.coverAlt,
  // Bài PUBLISHED luôn có publishedAt (service đặt khi đăng); dòng hỏng thì dùng ngày sửa thay vì trả null cho trang.
  publishedAt: (a.publishedAt ?? a.contentUpdatedAt).toISOString(),
  updatedAt: a.contentUpdatedAt.toISOString(),
});

const isP2002 = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';

const FIELD_LABEL: Record<ArticleClaimProblem['field'], string> = {
  title: 'Tiêu đề',
  description: 'Mô tả SEO',
  body: 'Nội dung',
  coverAlt: 'Chữ thay thế ảnh',
};

/** Lời báo cho admin: từng câu bị chặn kèm ô chứa nó. */
export function claimProblemsMessage(problems: readonly ArticleClaimProblem[]): string {
  const lines = problems.slice(0, 8).map((p) => `${FIELD_LABEL[p.field]}: "${p.sentence}"`);
  const more = problems.length > 8 ? ` (và ${problems.length - 8} câu khác)` : '';
  return `Chưa đăng được: có câu nêu công dụng y tế, chứng nhận, con số hoặc lời hứa ("tốt nhất", "an toàn", "tự nhiên"...). Sửa các câu sau rồi đăng lại: ${lines.join('; ')}${more}.`;
}

/** Slug hợp lệ hoặc lỗi 400 có lời. */
export function assertArticleSlug(slug: string): string {
  if (!ARTICLE_SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug)) {
    throw new BadRequestException('Slug chỉ gồm chữ thường không dấu, số và dấu gạch nối (vd qua-tet-cho-bo-me).');
  }
  return slug;
}

/** Ảnh đại diện: chỉ link http(s); rỗng hay null là bỏ ảnh. */
export function normalizeCover(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null || raw.trim() === '') return null;
  const safe = safeArticleUrl(raw, 'src');
  if (!safe || safe.startsWith('/')) throw new BadRequestException('Ảnh đại diện phải là link ảnh bắt đầu bằng https://');
  return safe;
}

/** Mã sản phẩm gắn kèm: bỏ trùng, giữ thứ tự, tối đa 4. */
export function normalizeProductIds(ids: readonly string[] | undefined): string[] {
  return [...new Set((ids ?? []).map((s) => s.trim()).filter(Boolean))].slice(0, ARTICLE_PRODUCTS_MAX);
}

/**
 * Bài "Cẩm nang" của web. Công khai chỉ thấy bài PUBLISHED (bài nháp 404). Thân bài luôn được làm sạch khi lưu (`sanitizeArticleHtml`);
 * bài chỉ được ở trạng thái PUBLISHED khi chữ khách đọc được qua bộ chặn tuyên bố `strict` (cùng chuẩn chữ mô tả sản phẩm).
 */
@Injectable()
export class ArticlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
  ) {}

  async listPublished(page: number, limit: number) {
    const where = { status: 'PUBLISHED' } as const;
    const [rows, total] = await Promise.all([
      this.prisma.article.findMany({
        where,
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: LIST_SELECT,
      }),
      this.prisma.article.count({ where }),
    ]);
    return paginated(rows.map(toListItem), page, limit, total);
  }

  async publicSlugs(): Promise<ArticleSlugRow[]> {
    const rows = await this.prisma.article.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: SITEMAP_MAX,
      select: { slug: true, contentUpdatedAt: true },
    });
    return rows.map((r) => ({ slug: r.slug, updatedAt: r.contentUpdatedAt.toISOString() }));
  }

  /** Bài đã đăng + thẻ sản phẩm gắn kèm (sản phẩm ngừng bán tự rơi) + vài bài mới nhất khác. Không có hoặc còn nháp: 404. */
  async getPublished(slug: string) {
    const a = await this.prisma.article.findFirst({ where: { slug, status: 'PUBLISHED' } });
    if (!a) throw new NotFoundException('Không tìm thấy bài viết');
    const [products, related] = await Promise.all([
      this.catalog.cardsByIds(a.productIds.slice(0, ARTICLE_PRODUCTS_MAX)),
      this.prisma.article.findMany({
        where: { status: 'PUBLISHED', id: { not: a.id } },
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        take: RELATED_ARTICLES,
        select: LIST_SELECT,
      }),
    ]);
    return {
      ...toListItem(a),
      bodyHtml: a.bodyHtml,
      products,
      related: related.map(toListItem),
    };
  }

  adminList() {
    return this.prisma.article.findMany({
      orderBy: [{ updatedAt: 'desc' }],
      select: { id: true, slug: true, title: true, status: true, publishedAt: true, contentUpdatedAt: true, updatedAt: true, coverImage: true },
      take: 500,
    });
  }

  async adminGet(id: string) {
    const a = await this.prisma.article.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Không tìm thấy bài viết');
    return this.withProductNames(a);
  }

  async create(dto: CreateArticleDto, adminId: string) {
    const data = {
      slug: assertArticleSlug(dto.slug),
      title: dto.title,
      description: dto.description,
      coverImage: normalizeCover(dto.coverImage),
      coverAlt: dto.coverAlt?.trim() || null,
      bodyHtml: sanitizeArticleHtml(dto.bodyHtml),
      productIds: await this.checkedProductIds(dto.productIds),
      status: dto.status ?? 'DRAFT',
    };
    this.assertPublishable(data);
    try {
      const a = await this.prisma.article.create({
        data: { ...data, publishedAt: data.status === 'PUBLISHED' ? new Date() : null, createdById: adminId, updatedById: adminId },
      });
      return this.withProductNames(a);
    } catch (e) {
      throw isP2002(e) ? new ConflictException('Slug này đã có bài khác dùng.') : e;
    }
  }

  async update(id: string, dto: UpdateArticleDto, adminId: string) {
    const cur = await this.prisma.article.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Không tìm thấy bài viết');
    const next = {
      slug: dto.slug !== undefined ? assertArticleSlug(dto.slug) : cur.slug,
      title: dto.title ?? cur.title,
      description: dto.description ?? cur.description,
      coverImage: dto.coverImage !== undefined ? normalizeCover(dto.coverImage) : cur.coverImage,
      coverAlt: dto.coverAlt !== undefined ? dto.coverAlt?.trim() || null : cur.coverAlt,
      bodyHtml: dto.bodyHtml !== undefined ? sanitizeArticleHtml(dto.bodyHtml) : cur.bodyHtml,
      productIds: dto.productIds !== undefined ? await this.checkedProductIds(dto.productIds) : cur.productIds,
      status: (dto.status ?? cur.status) as ArticleStatusInput,
    };
    this.assertPublishable(next);
    const contentChanged =
      next.title !== cur.title ||
      next.description !== cur.description ||
      next.coverImage !== cur.coverImage ||
      next.coverAlt !== cur.coverAlt ||
      next.bodyHtml !== cur.bodyHtml ||
      next.productIds.join(',') !== cur.productIds.join(',');
    const firstPublish = next.status === 'PUBLISHED' && !cur.publishedAt;
    const now = new Date();
    try {
      const a = await this.prisma.article.update({
        where: { id },
        data: {
          ...next,
          publishedAt: firstPublish ? now : cur.publishedAt,
          // Bản nháp soạn từ hôm trước rồi mới đăng: ngày sửa không được trước ngày đăng (dateModified, lastmod sitemap).
          ...(contentChanged || firstPublish ? { contentUpdatedAt: now } : {}),
          updatedById: adminId,
        },
      });
      return this.withProductNames(a);
    } catch (e) {
      throw isP2002(e) ? new ConflictException('Slug này đã có bài khác dùng.') : e;
    }
  }

  /** Bài đăng phải có thân và qua bộ chặn tuyên bố; bản nháp thì lưu được để admin sửa dần. */
  private assertPublishable(a: { status: string; title: string; description: string; bodyHtml: string; coverAlt: string | null }) {
    if (a.status !== 'PUBLISHED') return;
    if (a.bodyHtml.trim() === '') throw new BadRequestException('Bài chưa có nội dung nên chưa đăng được.');
    const problems = articleClaimProblems(a);
    if (problems.length > 0) throw new BadRequestException(claimProblemsMessage(problems));
  }

  /** Mã sản phẩm phải có thật (sản phẩm đang ẩn vẫn gắn được, trang khách tự bỏ qua). */
  private async checkedProductIds(ids: readonly string[] | undefined): Promise<string[]> {
    const wanted = normalizeProductIds(ids);
    if (wanted.length === 0) return [];
    const found = await this.prisma.product.findMany({ where: { id: { in: wanted } }, select: { id: true } });
    const ok = new Set(found.map((p) => p.id));
    const missing = wanted.filter((id) => !ok.has(id));
    if (missing.length > 0) throw new BadRequestException(`Không tìm thấy sản phẩm: ${missing.join(', ')}`);
    return wanted;
  }

  /** Bản admin kèm tên sản phẩm gắn kèm và cờ đang bán, để form hiện tên thay vì mã. */
  private async withProductNames(a: Article) {
    if (a.productIds.length === 0) return { ...a, products: [] };
    const [rows, live] = await Promise.all([
      this.prisma.product.findMany({ where: { id: { in: a.productIds } }, select: { id: true, name: true, slug: true } }),
      this.prisma.product.findMany({ where: { id: { in: a.productIds }, ...PUBLIC_PRODUCT_WHERE }, select: { id: true } }),
    ]);
    const byId = new Map(rows.map((p) => [p.id, p]));
    const onSale = new Set(live.map((p) => p.id));
    return {
      ...a,
      products: a.productIds.map((id) => ({ id, name: byId.get(id)?.name ?? id, slug: byId.get(id)?.slug ?? null, onSale: onSale.has(id) })),
    };
  }
}
