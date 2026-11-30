import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Article, Prisma } from '@prisma/client';
import {
  ARTICLE_PRODUCTS_MAX,
  ARTICLE_SLUG_RE,
  articleClaimReport,
  safeArticleUrl,
  sanitizeArticleHtml,
  type ArticleClaimInput,
  type ArticleClaimProblem,
} from '@tubutree/shared-types';
import { paginated } from '../../common/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { CatalogService } from '../catalog/catalog.service';
import { PUBLIC_PRODUCT_WHERE } from '../catalog/public-product';
import {
  ARTICLE_BYLINE_DEFAULT,
  ARTICLE_FAQ_A_MAX,
  ARTICLE_FAQ_MAX,
  ARTICLE_FAQ_Q_MAX,
  ARTICLE_SOURCES_MAX,
  ARTICLE_SOURCE_LABEL_MAX,
  type CreateArticleDto,
  type UpdateArticleDto,
} from './dto/article.dto';

/** Slug trùng đường dẫn con của API công khai (`GET /articles/public-slugs`, `/topics`, `/for-product`) thì bài không mở được. */
const RESERVED_SLUGS = new Set(['public-slugs', 'topics', 'for-product']);
/** Sitemap đọc hết slug một lần; trần để một request không quét bảng vô hạn. */
const SITEMAP_MAX = 5000;
export const RELATED_ARTICLES = 3;

export interface ArticleTopicRef {
  slug: string;
  name: string;
}

export interface ArticleListItem {
  slug: string;
  title: string;
  description: string;
  coverImage: string | null;
  coverAlt: string | null;
  publishedAt: string;
  updatedAt: string;
  topic: ArticleTopicRef | null;
}

export type ArticleFaqItem = { q: string; a: string };
export type ArticleSourceItem = { label: string; url: string };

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
  topic: { select: { slug: true, name: true, isActive: true } },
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
  // Chủ đề đã tắt không có trang: không trả để khỏi link sang 404.
  topic: a.topic && a.topic.isActive ? { slug: a.topic.slug, name: a.topic.name } : null,
});

const isP2002 = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';

const FIELD_LABEL: Record<ArticleClaimProblem['field'], string> = {
  title: 'Tiêu đề',
  description: 'Mô tả SEO',
  body: 'Nội dung',
  coverAlt: 'Chữ thay thế ảnh',
  faq: 'Câu hỏi thường gặp',
};

/** Lời báo cho admin: từng câu bị chặn kèm ô chứa nó. */
export function claimProblemsMessage(problems: readonly ArticleClaimProblem[]): string {
  const lines = problems.slice(0, 8).map((p) => `${FIELD_LABEL[p.field]}: "${p.sentence}"`);
  const more = problems.length > 8 ? ` (và ${problems.length - 8} câu khác)` : '';
  return `Chưa đăng được: có câu hứa chữa bệnh, diệt khuẩn hoặc so sánh tuyệt đối ("chữa", "điều trị", "tốt nhất", "cam kết"...). Sửa các câu sau rồi đăng lại: ${lines.join('; ')}${more}.`;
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

const lowerTrim = (s: string): string => s.trim().toLowerCase();

/** FAQ 0–8 cặp: cắt khoảng trắng, bỏ cặp thiếu câu hỏi hoặc câu trả lời; quá dài là lỗi 400 (không lặng lẽ cắt chữ của người soạn). */
export function normalizeFaq(faq: readonly ArticleFaqItem[] | undefined): ArticleFaqItem[] {
  const out = (faq ?? []).map((f) => ({ q: f.q.trim(), a: f.a.trim() })).filter((f) => f.q !== '' && f.a !== '');
  if (out.length > ARTICLE_FAQ_MAX) throw new BadRequestException(`Tối đa ${ARTICLE_FAQ_MAX} câu hỏi thường gặp.`);
  for (const f of out) {
    if (f.q.length > ARTICLE_FAQ_Q_MAX) throw new BadRequestException(`Câu hỏi thường gặp tối đa ${ARTICLE_FAQ_Q_MAX} ký tự.`);
    if (f.a.length > ARTICLE_FAQ_A_MAX) throw new BadRequestException(`Câu trả lời thường gặp tối đa ${ARTICLE_FAQ_A_MAX} ký tự.`);
  }
  return out;
}

/** Nguồn tham khảo: link chỉ http(s) (không đường dẫn gốc, không scheme khác). */
const httpUrlOrNull = (raw: string): string | null => {
  const safe = safeArticleUrl(raw, 'src');
  return safe && !safe.startsWith('/') ? safe : null;
};

/** Nguồn tham khảo 0–10: nhãn ≤ 120, link chỉ http(s). */
export function normalizeSources(sources: readonly ArticleSourceItem[] | undefined): ArticleSourceItem[] {
  const list = sources ?? [];
  if (list.length > ARTICLE_SOURCES_MAX) throw new BadRequestException(`Tối đa ${ARTICLE_SOURCES_MAX} nguồn tham khảo.`);
  return list.map((s) => {
    const label = s.label.trim();
    if (label === '' || label.length > ARTICLE_SOURCE_LABEL_MAX) throw new BadRequestException(`Tên nguồn tham khảo cần 1 đến ${ARTICLE_SOURCE_LABEL_MAX} ký tự.`);
    const url = httpUrlOrNull(s.url);
    if (!url) throw new BadRequestException('Link nguồn tham khảo phải bắt đầu bằng http:// hoặc https://');
    return { label, url };
  });
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Đọc cột Json `faq` an toàn: dòng hỏng (sai kiểu, rỗng) bị bỏ thay vì làm hỏng cả trang. */
export function readFaq(json: unknown): ArticleFaqItem[] {
  if (!Array.isArray(json)) return [];
  const out: ArticleFaqItem[] = [];
  for (const f of json) {
    if (isRecord(f) && typeof f.q === 'string' && typeof f.a === 'string' && f.q.trim() !== '' && f.a.trim() !== '') out.push({ q: f.q, a: f.a });
  }
  return out.slice(0, ARTICLE_FAQ_MAX);
}

/** Đọc cột Json `sources` an toàn: nguồn có link không phải http(s) bị bỏ. */
export function readSources(json: unknown): ArticleSourceItem[] {
  if (!Array.isArray(json)) return [];
  const out: ArticleSourceItem[] = [];
  for (const s of json) {
    if (!isRecord(s) || typeof s.label !== 'string' || typeof s.url !== 'string' || s.label.trim() === '') continue;
    const url = httpUrlOrNull(s.url);
    if (url) out.push({ label: s.label, url });
  }
  return out.slice(0, ARTICLE_SOURCES_MAX);
}

/**
 * Bài "Cẩm nang" của web. Công khai chỉ thấy bài PUBLISHED (nháp và chờ duyệt đều 404). Thân bài luôn được làm sạch khi lưu (`sanitizeArticleHtml`).
 * Trạng thái chỉ đổi qua `submit` (STAFF/ADMIN), `publish` và `unpublish` (ADMIN): bài lên PUBLISHED khi đủ ô bắt buộc, không còn chữ mức CHẶN
 * và mọi chữ mức CẢNH BÁO đã được người duyệt xác nhận (`warnAck`).
 */
@Injectable()
export class ArticlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
  ) {}

  async listPublished(page: number, limit: number, topicSlug?: string) {
    const where = { status: 'PUBLISHED', ...(topicSlug ? { topic: { slug: topicSlug } } : {}) } as const;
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

  /** Bài đã đăng + thẻ sản phẩm gắn kèm (sản phẩm ngừng bán tự rơi) + vài bài mới nhất khác. Không có hoặc chưa đăng: 404. */
  async getPublished(slug: string) {
    const a = await this.prisma.article.findFirst({ where: { slug, status: 'PUBLISHED' }, include: { topic: { select: { slug: true, name: true, isActive: true } } } });
    if (!a || a.status !== 'PUBLISHED') throw new NotFoundException('Không tìm thấy bài viết');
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
      faq: readFaq(a.faq),
      sources: readSources(a.sources),
      bylineName: a.bylineName,
      expertName: a.expertName,
      expertTitle: a.expertTitle,
      reviewedAt: a.reviewedAt ? a.reviewedAt.toISOString() : null,
      products,
      related: related.map(toListItem),
    };
  }

  /** Khối "Cẩm nang liên quan" của trang sản phẩm: tối đa 3 bài đã đăng gắn sản phẩm này. Sản phẩm không công khai thì không có gì để hiện. */
  async relatedForProduct(productSlug: string): Promise<ArticleListItem[]> {
    const product = await this.prisma.product.findFirst({ where: { slug: productSlug, ...PUBLIC_PRODUCT_WHERE }, select: { id: true } });
    if (!product) return [];
    const rows = await this.prisma.article.findMany({
      where: { status: 'PUBLISHED', productIds: { has: product.id } },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: RELATED_ARTICLES,
      select: LIST_SELECT,
    });
    return rows.map(toListItem);
  }

  adminList() {
    return this.prisma.article.findMany({
      orderBy: [{ updatedAt: 'desc' }],
      select: { id: true, slug: true, title: true, status: true, topicId: true, publishedAt: true, contentUpdatedAt: true, updatedAt: true, coverImage: true },
      take: 500,
    });
  }

  async adminGet(id: string) {
    const a = await this.prisma.article.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Không tìm thấy bài viết');
    return this.withProductNames(a);
  }

  /** Bài mới luôn là nháp: không có đường đăng ngay lúc tạo. */
  async create(dto: CreateArticleDto, adminId: string) {
    const data = {
      slug: assertArticleSlug(dto.slug),
      title: dto.title,
      description: dto.description,
      coverImage: normalizeCover(dto.coverImage),
      coverAlt: dto.coverAlt?.trim() || null,
      bodyHtml: sanitizeArticleHtml(dto.bodyHtml),
      productIds: await this.checkedProductIds(dto.productIds),
      topicId: await this.checkedTopicId(dto.topicId),
      focusKeyword: dto.focusKeyword?.trim() || null,
      faq: normalizeFaq(dto.faq),
      sources: normalizeSources(dto.sources),
      bylineName: dto.bylineName?.trim() || ARTICLE_BYLINE_DEFAULT,
      expertName: dto.expertName?.trim() || null,
      expertTitle: dto.expertTitle?.trim() || null,
    };
    try {
      const a = await this.prisma.article.create({
        data: { ...data, status: 'DRAFT', publishedAt: null, createdById: adminId, updatedById: adminId },
      });
      return this.withProductNames(a);
    } catch (e) {
      throw isP2002(e) ? new ConflictException('Slug này đã có bài khác dùng.') : e;
    }
  }

  async update(id: string, dto: UpdateArticleDto, adminId: string, role: string) {
    const cur = await this.prisma.article.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Không tìm thấy bài viết');
    // Đăng là việc của ADMIN: nhân viên sửa bài đang hiện cho khách sẽ là đăng nội dung mới không qua duyệt.
    if (cur.status === 'PUBLISHED' && role !== 'ADMIN') throw new ForbiddenException('Bài đã đăng chỉ ADMIN sửa được. Nhờ ADMIN gỡ về nháp nếu cần sửa.');
    const next = {
      slug: dto.slug !== undefined ? assertArticleSlug(dto.slug) : cur.slug,
      title: dto.title ?? cur.title,
      description: dto.description ?? cur.description,
      coverImage: dto.coverImage !== undefined ? normalizeCover(dto.coverImage) : cur.coverImage,
      coverAlt: dto.coverAlt !== undefined ? dto.coverAlt?.trim() || null : cur.coverAlt,
      bodyHtml: dto.bodyHtml !== undefined ? sanitizeArticleHtml(dto.bodyHtml) : cur.bodyHtml,
      productIds: dto.productIds !== undefined ? await this.checkedProductIds(dto.productIds) : cur.productIds,
      topicId: dto.topicId !== undefined ? await this.checkedTopicId(dto.topicId) : cur.topicId,
      focusKeyword: dto.focusKeyword !== undefined ? dto.focusKeyword?.trim() || null : cur.focusKeyword,
      faq: dto.faq !== undefined ? normalizeFaq(dto.faq) : readFaq(cur.faq),
      sources: dto.sources !== undefined ? normalizeSources(dto.sources) : readSources(cur.sources),
      bylineName: dto.bylineName !== undefined ? dto.bylineName.trim() || ARTICLE_BYLINE_DEFAULT : cur.bylineName,
      expertName: dto.expertName !== undefined ? dto.expertName?.trim() || null : cur.expertName,
      expertTitle: dto.expertTitle !== undefined ? dto.expertTitle?.trim() || null : cur.expertTitle,
    };
    if (cur.status === 'PUBLISHED') this.assertStillPublishable(next, cur.warnAck);
    const contentChanged =
      next.title !== cur.title ||
      next.description !== cur.description ||
      next.coverImage !== cur.coverImage ||
      next.coverAlt !== cur.coverAlt ||
      next.bodyHtml !== cur.bodyHtml ||
      next.productIds.join(',') !== cur.productIds.join(',') ||
      next.topicId !== cur.topicId ||
      next.bylineName !== cur.bylineName ||
      next.expertName !== cur.expertName ||
      next.expertTitle !== cur.expertTitle ||
      JSON.stringify(next.faq) !== JSON.stringify(readFaq(cur.faq)) ||
      JSON.stringify(next.sources) !== JSON.stringify(readSources(cur.sources));
    try {
      const a = await this.prisma.article.update({
        where: { id },
        data: { ...next, ...(contentChanged ? { contentUpdatedAt: new Date() } : {}), updatedById: adminId },
      });
      return this.withProductNames(a);
    } catch (e) {
      throw isP2002(e) ? new ConflictException('Slug này đã có bài khác dùng.') : e;
    }
  }

  /** Nháp sang "chờ duyệt". Người soạn (STAFF MARKETING hay ADMIN) gọi được; chỉ ADMIN mới đăng. */
  async submit(id: string, userId: string) {
    const cur = await this.prisma.article.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Không tìm thấy bài viết');
    if (cur.status !== 'DRAFT') throw new BadRequestException('Chỉ bài nháp mới gửi duyệt được.');
    if (cur.bodyHtml.trim() === '') throw new BadRequestException('Bài chưa có nội dung nên chưa gửi duyệt được.');
    const a = await this.prisma.article.update({ where: { id }, data: { status: 'IN_REVIEW', updatedById: userId } });
    return this.withProductNames(a);
  }

  /**
   * Đăng bài (hoặc đăng lại để xác nhận thêm chữ cảnh báo): đủ ô bắt buộc, không còn chữ CHẶN, mọi chữ CẢNH BÁO nằm trong `warnAck`.
   * Người bấm là người duyệt. `contentUpdatedAt` không đổi: đăng không phải là sửa nội dung.
   */
  async publish(id: string, adminId: string, warnAck: readonly string[] = []) {
    const cur = await this.prisma.article.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Không tìm thấy bài viết');
    const missing: string[] = [];
    if (!cur.coverImage) missing.push('ảnh bìa');
    if (cur.description.trim() === '') missing.push('mô tả');
    if (!cur.topicId) missing.push('chủ đề');
    if (cur.productIds.length === 0) missing.push('sản phẩm gắn kèm');
    if (cur.bodyHtml.trim() === '') missing.push('nội dung');
    if (missing.length > 0) throw new BadRequestException(`Chưa đăng được, còn thiếu: ${missing.join(', ')}.`);

    const report = articleClaimReport({ title: cur.title, description: cur.description, bodyHtml: cur.bodyHtml, coverAlt: cur.coverAlt, faq: readFaq(cur.faq) });
    if (report.block.length > 0) throw new BadRequestException(claimProblemsMessage(report.block));
    const acked = new Set(warnAck.map(lowerTrim));
    const unacked = report.warn.filter((w) => !acked.has(w));
    if (unacked.length > 0) throw new BadRequestException(`Còn chữ cần xác nhận: ${unacked.join(', ')}`);

    const now = new Date();
    const a = await this.prisma.article.update({
      where: { id },
      data: {
        status: 'PUBLISHED',
        publishedAt: cur.publishedAt ?? now,
        // Nháp soạn từ hôm trước rồi mới đăng: ngày sửa không được trước ngày đăng (dateModified, lastmod sitemap).
        ...(cur.publishedAt ? {} : { contentUpdatedAt: now }),
        reviewedById: adminId,
        reviewedAt: now,
        warnAck: report.warn,
        updatedById: adminId,
      },
    });
    return this.withProductNames(a);
  }

  /** Gỡ về nháp (bài đang đăng) hoặc trả về nháp (bài chờ duyệt). Giữ ngày đăng đầu và người duyệt cũ để đăng lại không mất lịch sử. */
  async unpublish(id: string, adminId: string) {
    const cur = await this.prisma.article.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Không tìm thấy bài viết');
    if (cur.status === 'DRAFT') throw new BadRequestException('Bài đang là bản nháp.');
    const a = await this.prisma.article.update({ where: { id }, data: { status: 'DRAFT', updatedById: adminId } });
    return this.withProductNames(a);
  }

  /** Báo cáo chữ lúc đang soạn (không ghi gì): câu bị chặn theo ô, chữ cần xác nhận. */
  claimsCheck(input: ArticleClaimInput) {
    return articleClaimReport(input);
  }

  /**
   * Bài đang đăng mà sửa thì chạy lại bộ lọc như lúc đăng: chữ CHẶN bị từ chối, chữ CẢNH BÁO mới (chưa có trong `warnAck` đã lưu) bắt đăng lại
   * để người duyệt xác nhận. Không bắt đủ ô như lúc đăng lần đầu: bài chuyển từ WordPress chưa có chủ đề vẫn sửa chính tả được.
   */
  private assertStillPublishable(
    next: { title: string; description: string; bodyHtml: string; coverAlt: string | null; faq: ArticleFaqItem[] },
    ackStored: readonly string[],
  ) {
    if (next.bodyHtml.trim() === '') throw new BadRequestException('Bài đang đăng không được để trống nội dung.');
    const report = articleClaimReport(next);
    if (report.block.length > 0) throw new BadRequestException(claimProblemsMessage(report.block));
    const acked = new Set(ackStored.map(lowerTrim));
    if (report.warn.some((w) => !acked.has(w))) throw new BadRequestException('Bài đang đăng có chữ mới cần xác nhận, hãy bấm Đăng lại');
  }

  /** Chủ đề phải có thật (kể cả chủ đề đã tắt: bài vẫn gắn được, trang khách tự bỏ chủ đề tắt). */
  private async checkedTopicId(id: string | null | undefined): Promise<string | null> {
    if (id === undefined || id === null || id.trim() === '') return null;
    const t = await this.prisma.articleTopic.findUnique({ where: { id }, select: { id: true } });
    if (!t) throw new BadRequestException('Không tìm thấy chủ đề');
    return t.id;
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
