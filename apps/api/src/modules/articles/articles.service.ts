import { curatedLinks } from './article-link-picks';
import { suggestArticleLinks, type ArticleLinkSuggestion } from './article-link-suggest';
import { articleLinksToProduct, productLinkNeedle } from './article-product-links';
import { ArticleQualityService } from './article-quality.service';
import { liveRedirects, redirectTargetId } from './article-redirects';
import { pickRelated, type RelatedSignals } from './article-related';
import { foldVi } from './article-seo-prompt';
import { isPublicArticle, isScheduledArticle, publicArticleWhere } from './public-article';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Article, Prisma } from '@prisma/client';
import {
  ARTICLE_PRODUCTS_MAX,
  ARTICLE_SLUG_RE,
  ARTICLE_UNVERIFIED_MARK,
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
import { channelProductWhere, MINIAPP_RESTRICTED_PRODUCT_WHERE } from '../catalog/miniapp-restricted';
import { PUBLIC_VARIATION_WHERE } from '../catalog/price-hygiene';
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

/**
 * Slug trùng đường dẫn con của API công khai (`GET /articles/public-slugs`, `/topics`, `/for-product`) hoặc thư mục tĩnh của trang web
 * (`/cam-nang/video`, `/cam-nang/chu-de`) thì bài không mở được: route tĩnh thắng route `[slug]`.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set(['public-slugs', 'public-redirects', 'topics', 'for-product', 'video', 'chu-de']);
/** Sitemap đọc hết slug một lần; trần để một request không quét bảng vô hạn. */
const SITEMAP_MAX = 5000;
export const RELATED_ARTICLES = 3;
/** Trần đọc của một lượt gợi ý liên kết: bài mới nhất, chủ đề, sản phẩm bán chạy nhất. */
const LINK_ARTICLES_MAX = 300;
const LINK_TOPICS_MAX = 100;
const LINK_PRODUCTS_MAX = 2000;
const LINK_PRODUCT_ORDER: Prisma.ProductOrderByWithRelationInput[] = [{ soldExternal: 'desc' }, { id: 'asc' }];
/** Số bài mới nhất được chấm điểm cho "bài liên quan"; chặn để một lượt xem không đọc cả bảng khi kho bài lớn. */
const RELATED_SCAN_MAX = 500;
/** Số thẻ sản phẩm gợi ý tối đa cho bài chưa gắn sản phẩm. */
const ARTICLE_SUGGEST_MAX = 3;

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
  /** Chỉ có mặt khi bài ẩn khỏi Google: web bỏ bài khỏi JSON-LD danh sách và khai robots noindex. */
  noindex?: true;
}

/** Một chuyển hướng đang có hiệu lực: slug cũ sang slug hiện tại của bài đích (luôn một bước). */
export interface ArticleRedirectRow {
  from: string;
  to: string;
}

export type ArticleFaqItem = { q: string; a: string };
export type ArticleSourceItem = { label: string; url: string };

export interface ArticleSlugRow {
  slug: string;
  updatedAt: string;
}

/** Số bài mới nhất mà tìm kiếm quét (kho thật xa mức này; chặn để một từ khoá không đọc cả bảng). */
const SEARCH_SCAN_MAX = 1000;

const LIST_SELECT = {
  slug: true,
  title: true,
  description: true,
  coverImage: true,
  coverAlt: true,
  publishedAt: true,
  contentUpdatedAt: true,
  noindex: true,
  topic: { select: { slug: true, name: true, isActive: true } },
} satisfies Prisma.ArticleSelect;

const TOPIC_INCLUDE = { topic: { select: { slug: true, name: true, isActive: true } } } satisfies Prisma.ArticleInclude;

type ListRow = Prisma.ArticleGetPayload<{ select: typeof LIST_SELECT }>;
/** Như LIST_SELECT kèm id (để xếp "bài liên quan" theo điểm); id không ra ngoài API vì toListItem chỉ chép các trường công khai. */
const RELATED_SELECT = { ...LIST_SELECT, id: true } satisfies Prisma.ArticleSelect;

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
  ...(a.noindex ? { noindex: true as const } : {}),
});

const prismaCode = (e: unknown): string | undefined => (typeof e === 'object' && e !== null ? (e as { code?: string }).code : undefined);
const isP2002 = (e: unknown) => prismaCode(e) === 'P2002';
const isP2025 = (e: unknown) => prismaCode(e) === 'P2025';

const FIELD_LABEL: Record<ArticleClaimProblem['field'], string> = {
  title: 'Tiêu đề',
  description: 'Mô tả SEO',
  body: 'Nội dung',
  coverAlt: 'Chữ thay thế ảnh',
  faq: 'Câu hỏi thường gặp',
  byline: 'Tên người viết',
  expert: 'Chuyên gia',
  source: 'Nguồn tham khảo',
};

/** Lời báo cho admin: từng câu bị chặn kèm ô chứa nó. `action` là việc đang làm ("đăng", "gửi duyệt") để lời báo nói đúng nút vừa bấm. */
export function claimProblemsMessage(problems: readonly ArticleClaimProblem[], action: 'đăng' | 'gửi duyệt' = 'đăng'): string {
  const lines = problems.slice(0, 8).map((p) => `${FIELD_LABEL[p.field]}: "${p.sentence}"`);
  const more = problems.length > 8 ? ` (và ${problems.length - 8} câu khác)` : '';
  const again = action === 'đăng' ? 'đăng lại' : 'gửi lại';
  const why = [
    ...(problems.some((p) => p.reason === undefined) ? ['có câu hứa chữa bệnh, diệt khuẩn hoặc so sánh tuyệt đối ("chữa", "điều trị", "tốt nhất", "cam kết"...)'] : []),
    ...(problems.some((p) => p.reason === 'unverified') ? [`còn dấu ${ARTICLE_UNVERIFIED_MARK} ở câu chưa có căn cứ`] : []),
  ].join('; ');
  return `Chưa ${action} được: ${why}. Sửa các câu sau rồi ${again}: ${lines.join('; ')}${more}.`;
}

export const ARTICLE_STALE_MESSAGE = 'Bài vừa được người khác sửa. Tải lại để xem bản mới rồi duyệt lại.';

/** Máy khách gửi `expectedUpdatedAt` thì chỉ ghi khi bài chưa ai đổi từ lúc đó: ném 409 nếu đã đổi, 400 nếu ngày giờ sai khuôn. Không gửi thì bỏ qua (máy khách cũ). */
function assertFreshVersion(cur: { updatedAt: Date }, expected: string | undefined): void {
  if (expected === undefined) return;
  const t = new Date(expected).getTime();
  if (Number.isNaN(t)) throw new BadRequestException('expectedUpdatedAt phải là ngày giờ hợp lệ (ISO 8601).');
  if (cur.updatedAt.getTime() !== t) throw new ConflictException(ARTICLE_STALE_MESSAGE);
}

/** Điều kiện ghi: có kiểm phiên bản thì khoá thêm `updatedAt` đã đọc, để người khác chen vào giữa lúc đọc và lúc ghi cũng thành 409 (Prisma P2025) thay vì bị đè. */
const writeWhere = (id: string, cur: { updatedAt: Date }, expected: string | undefined) => (expected === undefined ? { id } : { id, updatedAt: cur.updatedAt });

/** Hẹn xa hơn chừng này gần như chắc là gõ nhầm năm. */
const SCHEDULE_MAX_MS = 366 * 24 * 60 * 60 * 1000;

/** Giờ hẹn đăng phải ở tương lai. Khác video: giờ đã qua là lỗi 400 chứ không đăng ngay, vì gõ nhầm giờ mà bài lên liền thì không rút lại được. */
function futureSchedule(raw: string, now: Date): Date {
  const at = new Date(raw);
  const ms = at.getTime() - now.getTime();
  if (Number.isNaN(ms)) throw new BadRequestException('Giờ hẹn đăng không hợp lệ.');
  if (ms <= 0) throw new BadRequestException('Giờ hẹn đã qua. Chọn giờ khác, hoặc bấm Đăng để đăng ngay.');
  if (ms > SCHEDULE_MAX_MS) throw new BadRequestException('Chỉ hẹn được trong vòng 1 năm tới.');
  return at;
}

/** Slug hợp lệ hoặc lỗi 400 có lời. */
export function assertArticleSlug(slug: string): string {
  if (!ARTICLE_SLUG_RE.test(slug) || RESERVED_SLUGS.has(slug)) {
    throw new BadRequestException('Slug chỉ gồm chữ thường không dấu, số và dấu gạch nối (vd qua-tet-cho-bo-me).');
  }
  return slug;
}

/** Ảnh đại diện: chỉ link https; rỗng hay null là bỏ ảnh. */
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

/** Mọi ô chữ của bài mà bộ lọc quét, theo dạng `articleClaimReport` nhận. `faq` và `sources` là cột Json: đọc qua `readFaq`/`readSources`. */
function claimInput(a: { title: string; description: string; bodyHtml: string; coverAlt: string | null; faq: unknown; sources: unknown; bylineName: string; expertName: string | null; expertTitle: string | null }): ArticleClaimInput {
  return {
    title: a.title,
    description: a.description,
    bodyHtml: a.bodyHtml,
    coverAlt: a.coverAlt,
    faq: readFaq(a.faq),
    sources: readSources(a.sources),
    bylineName: a.bylineName,
    expertName: a.expertName,
    expertTitle: a.expertTitle,
  };
}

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
  const safe = safeArticleUrl(raw, 'href');
  return safe && /^https?:/i.test(safe) ? safe : null;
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
 * Bài "Cẩm nang" của web. Công khai chỉ thấy bài qua `publicArticleWhere` (nháp, chờ duyệt và bài hẹn giờ chưa tới đều 404). Thân bài luôn được làm sạch
 * khi lưu (`sanitizeArticleHtml`). Trạng thái chỉ đổi qua `submit` (STAFF/ADMIN), `publish` và `unpublish` (ADMIN), trừ một ngoại lệ: sửa nội dung bài đang hẹn giờ
 * đưa bài về chờ duyệt. Bài lên PUBLISHED khi đủ ô bắt buộc, không còn chữ mức CHẶN và mọi chữ mức CẢNH BÁO đã được người duyệt xác nhận (`warnAck`).
 *
 * Bài hẹn giờ là PUBLISHED với `scheduledAt` ở tương lai và `publishedAt = scheduledAt`, nên xếp theo `publishedAt` luôn đúng và tới giờ không cần cron đổi gì.
 */
@Injectable()
export class ArticlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly quality: ArticleQualityService,
  ) {}

  async listPublished(page: number, limit: number, topicSlug?: string, search?: string, slugsCsv?: string) {
    const slugs = (slugsCsv ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const where = {
      ...publicArticleWhere(new Date()),
      ...(topicSlug ? { topic: { slug: topicSlug } } : {}),
      ...(slugs.length > 0 ? { slug: { in: slugs } } : {}),
    } satisfies Prisma.ArticleWhereInput;
    const tokens = foldVi(search ?? '').split(/\s+/).filter(Boolean);
    if (tokens.length > 0) return this.searchPublished(where, tokens, page, limit);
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

  /**
   * Tìm theo từ khoá: kho bài đã đăng nhỏ (hàng trăm), nên đọc tiêu đề, mô tả, từ khoá chính và tên chủ đề rồi so trong bộ nhớ sau khi bỏ dấu và hạ chữ thường
   * (Postgres không có `unaccent` ở đây). Bài khớp MỌI từ; mới đăng trước, cùng thứ tự với danh sách thường. Chỉ đọc tối đa `SEARCH_SCAN_MAX` bài mới nhất.
   */
  private async searchPublished(where: Prisma.ArticleWhereInput, tokens: string[], page: number, limit: number) {
    const rows = await this.prisma.article.findMany({
      where,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: SEARCH_SCAN_MAX,
      select: { ...LIST_SELECT, focusKeyword: true },
    });
    const hits = rows.filter((r) => {
      const hay = foldVi(`${r.title} ${r.description} ${r.focusKeyword ?? ''} ${r.topic?.name ?? ''}`);
      return tokens.every((t) => hay.includes(t));
    });
    return paginated(hits.slice((page - 1) * limit, page * limit).map(toListItem), page, limit, hits.length);
  }

  /** Bài ẩn khỏi Google không nộp sitemap. Viết bằng OR vì `not: true` của SQL loại luôn dòng NULL. */
  async publicSlugs(): Promise<ArticleSlugRow[]> {
    const rows = await this.prisma.article.findMany({
      where: { ...publicArticleWhere(new Date()), OR: [{ noindex: false }, { noindex: null }] },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: SITEMAP_MAX,
      select: { slug: true, contentUpdatedAt: true },
    });
    return rows.map((r) => ({ slug: r.slug, updatedAt: r.contentUpdatedAt.toISOString() }));
  }

  /**
   * Chuyển hướng đang có hiệu lực: bài đích đang đăng (đích bị gỡ thì link cũ 404 như chính đích, không 301 vào trang 404) và không bài đang đăng nào dùng slug cũ
   * (script nhập bài ghi thẳng DB có thể đăng lại một slug đã chuyển hướng: bài thật thắng).
   */
  publicRedirects(): Promise<ArticleRedirectRow[]> {
    return liveRedirects(this.prisma, new Date());
  }

  /** Bài mà một slug cũ đang dẫn tới. */
  private async redirectedArticle(slug: string, now: Date) {
    const id = await redirectTargetId(this.prisma, slug, now);
    return id ? this.prisma.article.findFirst({ where: { ...publicArticleWhere(now), id }, include: TOPIC_INCLUDE }) : null;
  }

  /**
   * "Bài liên quan" cuối bài: tối đa 3 bài ĐÃ ĐĂNG đạt điểm liên quan tối thiểu (`pickRelated`). Ít bài gần nghĩa thì trả ít hơn 3, kể cả rỗng: không bù bài lạ.
   * Lần đọc đầu chỉ lấy vài cột ngắn để chấm điểm; mô tả, ảnh và chủ đề chỉ đọc cho các bài được chọn.
   */
  private async relatedArticles(a: RelatedSignals & { id: string; topic: { slug: string; name: string } | null }) {
    const shown = publicArticleWhere(new Date());
    const candidates = await this.prisma.article.findMany({
      where: { ...shown, id: { not: a.id } },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: RELATED_SCAN_MAX,
      select: { id: true, title: true, focusKeyword: true, topicId: true, productIds: true },
    });
    const ids = pickRelated(a, a.topic, candidates, RELATED_ARTICLES).map((c) => c.id);
    if (ids.length === 0) return [];
    const rows = await this.prisma.article.findMany({ where: { ...shown, id: { in: ids } }, select: RELATED_SELECT });
    return ids.flatMap((id) => rows.find((r) => r.id === id) ?? []);
  }

  /**
   * Bài đã đăng + thẻ sản phẩm gắn kèm (sản phẩm ngừng bán tự rơi) + bài liên quan. Slug cũ của bài đã gộp hay đổi slug trả bài đích (`slug` trong thân là
   * slug mới): Mini App đã phát hành mở link cũ ra đúng bài, web so slug để chuyển hướng. Không có hoặc chưa đăng: 404.
   */
  async getPublished(slug: string) {
    const now = new Date();
    const a = (await this.prisma.article.findFirst({ where: { slug, ...publicArticleWhere(now) }, include: TOPIC_INCLUDE })) ?? (await this.redirectedArticle(slug, now));
    if (!a || !isPublicArticle(a, now)) throw new NotFoundException('Không tìm thấy bài viết');
    const attachedIds = a.productIds.slice(0, ARTICLE_PRODUCTS_MAX);
    const [attached, related] = await Promise.all([attachedIds.length > 0 ? this.catalog.cardsByIds(attachedIds) : Promise.resolve([]), this.relatedArticles(a)]);
    // Bài chưa gắn sản phẩm nào (biên tập chưa chọn) mà có từ khoá chính thì gợi ý theo từ khoá: khách đọc về một nhu cầu thấy ngay món đúng nhu cầu đó.
    const suggested = attachedIds.length === 0 ? await this.suggestProducts(a.focusKeyword) : [];
    return {
      ...toListItem(a),
      bodyHtml: a.bodyHtml,
      faq: readFaq(a.faq),
      sources: readSources(a.sources),
      bylineName: a.bylineName,
      expertName: a.expertName,
      expertTitle: a.expertTitle,
      reviewedAt: a.reviewedAt ? a.reviewedAt.toISOString() : null,
      // `products` chỉ là món biên tập gắn: Mini App đã phát hành đọc đúng trường này dưới tiêu đề "Mua chính hãng", nên gợi ý theo từ khoá nằm ở trường riêng
      // (app cũ bỏ qua).
      products: attached,
      suggestedProducts: suggested,
      related: related.map(toListItem),
    };
  }

  /** Tối đa ARTICLE_SUGGEST_MAX thẻ sản phẩm công khai khớp từ khoá chính. Tìm lỗi thì không có gợi ý (trang bài không bao giờ hỏng vì khối này). */
  private async suggestProducts(focusKeyword: string | null) {
    const q = (focusKeyword ?? '').trim();
    if (q === '') return [];
    try {
      // Chỉ món còn hàng: web lọc món hết hàng sau đó, nên 3 món đầu hết hàng sẽ làm bài mất gợi ý dù món thứ 4 còn.
      const page = await this.catalog.list({ q, page: 1, limit: ARTICLE_SUGGEST_MAX, inStock: true } as Parameters<CatalogService['list']>[0]);
      return (page.data as unknown[]).slice(0, ARTICLE_SUGGEST_MAX) as Awaited<ReturnType<CatalogService['cardsByIds']>>;
    } catch {
      return [];
    }
  }

  /**
   * Khối "Cẩm nang liên quan" của trang sản phẩm: tối đa 3 bài ĐÃ ĐĂNG (nháp không bao giờ lọt). Bài gắn rõ sản phẩm này (`productIds`) đứng trước; kế đó là bài
   * chỉ nhắc sản phẩm bằng liên kết `/san-pham/<slug>` trong thân bài (dò thô bằng LIKE rồi kiểm lại đúng ranh giới slug). Mỗi nhóm mới nhất trước.
   * Sản phẩm không công khai thì không có gì để hiện.
   */
  async relatedForProduct(productSlug: string): Promise<ArticleListItem[]> {
    const product = await this.prisma.product.findFirst({ where: channelProductWhere({ slug: productSlug, ...PUBLIC_PRODUCT_WHERE }), select: { id: true } });
    if (!product) return [];
    const rows = await this.prisma.article.findMany({
      where: { ...publicArticleWhere(new Date()), OR: [{ productIds: { has: product.id } }, { bodyHtml: { contains: productLinkNeedle(productSlug) } }] },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      // Lấy dư: một số dòng chỉ khớp LIKE thô (slug dài hơn cùng tiền tố) sẽ bị loại ở bước kiểm lại.
      take: RELATED_ARTICLES * 4,
      select: { ...LIST_SELECT, productIds: true, bodyHtml: true },
    });
    const attached = rows.filter((r) => r.productIds.includes(product.id));
    const mentioned = rows.filter((r) => !r.productIds.includes(product.id) && articleLinksToProduct(r.bodyHtml, productSlug));
    return [...attached, ...mentioned].slice(0, RELATED_ARTICLES).map(toListItem);
  }

  adminList() {
    return this.prisma.article.findMany({
      orderBy: [{ updatedAt: 'desc' }],
      select: { id: true, slug: true, title: true, status: true, topicId: true, scheduledAt: true, publishedAt: true, contentUpdatedAt: true, updatedAt: true, coverImage: true, noindex: true },
      take: 500,
    });
  }

  async adminGet(id: string) {
    const a = await this.prisma.article.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Không tìm thấy bài viết');
    return this.withProductNames(a);
  }

  /**
   * Tối đa 6 gợi ý liên kết cho thân bài ĐÃ LƯU (nháp hay đang đăng), chỗ chọn tay của bài đứng trước. Chỉ đọc: người biên tập chèn ở form rồi tự lưu. Đích là bài đã đăng, chủ đề đang bật có bài,
   * sản phẩm công khai còn hàng. Nhóm hàng Mini App ẩn không vào, vì cùng thân bài này hiện ở cả Mini App và liên kết sẽ dẫn tới trang trống.
   */
  async linkSuggestions(id: string): Promise<ArticleLinkSuggestion[]> {
    const select = { slug: true, title: true, focusKeyword: true, bodyHtml: true, topic: { select: { slug: true } } } satisfies Prisma.ArticleSelect;
    const a = await this.prisma.article.findUnique({ where: { id }, select: { ...select, productIds: true } });
    if (!a) throw new NotFoundException('Không tìm thấy bài viết');
    const shelf = await this.catalog.generalShelfWhere();
    const shown = publicArticleWhere(new Date());
    const [others, topics, names, sellable, oldSlugs] = await Promise.all([
      this.prisma.article.findMany({ where: { ...shown, id: { not: id } }, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], take: LINK_ARTICLES_MAX, select }),
      this.prisma.articleTopic.findMany({
        where: { isActive: true, articles: { some: shown } },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        take: LINK_TOPICS_MAX,
        select: { slug: true, name: true },
      }),
      this.prisma.product.findMany({ orderBy: LINK_PRODUCT_ORDER, take: LINK_PRODUCTS_MAX, select: { id: true, slug: true, name: true, brand: true, soldExternal: true, soldApp: true } }),
      this.prisma.product.findMany({
        where: { AND: [{ ...PUBLIC_PRODUCT_WHERE, variations: { some: { ...PUBLIC_VARIATION_WHERE, stock: { gt: 0 } } } }, { NOT: MINIAPP_RESTRICTED_PRODUCT_WHERE }, shelf] },
        orderBy: LINK_PRODUCT_ORDER,
        take: LINK_PRODUCTS_MAX,
        select: { id: true, categoryIds: true },
      }),
      this.prisma.articleRedirect.findMany({ where: { ownerId: id }, select: { fromSlug: true } }),
    ]);
    const onSale = new Set(sellable.map((p) => p.id));
    const attached = new Set(a.productIds);
    const toLink = (r: (typeof others)[number]) => ({ slug: r.slug, title: r.title, focusKeyword: r.focusKeyword, bodyHtml: r.bodyHtml, topicSlug: r.topic?.slug ?? null });
    return suggestArticleLinks({
      article: toLink(a),
      others: others.map(toLink),
      topics,
      products: names.map((p) => ({ slug: p.slug, name: p.name, brand: p.brand, sold: p.soldExternal + p.soldApp, sellable: onSale.has(p.id), attached: attached.has(p.id) })),
      categories: new Set(sellable.flatMap((p) => p.categoryIds)),
      ...curatedLinks(...new Set([a.slug, ...oldSlugs.map((r) => r.fromSlug)])),
    });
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
      noindex: dto.noindex ?? false,
    };
    await this.assertSlugNotRedirecting(data.slug);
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
    assertFreshVersion(cur, dto.expectedUpdatedAt);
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
      noindex: dto.noindex ?? cur.noindex ?? false,
    };
    const now = new Date();
    const scheduled = isScheduledArticle(cur, now);
    const slugChanged = next.slug !== cur.slug;
    if (slugChanged) await this.assertSlugNotRedirecting(next.slug, id, isPublicArticle(cur, now));
    const warnAck = cur.status === 'PUBLISHED' && !scheduled ? this.assertStillPublishable(next, [...cur.warnAck, ...(dto.warnAck ?? [])]) : undefined;
    const contentChanged =
      next.slug !== cur.slug ||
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
    // Nhân viên sửa bài đang chờ duyệt thì bài thành nháp: ADMIN không được đăng bản sửa mà mình chưa đọc.
    const backToDraft = cur.status === 'IN_REVIEW' && role !== 'ADMIN';
    // Bài hẹn giờ tự lên lúc không ai nhìn: bản duyệt chỉ có giá trị với đúng nội dung lúc duyệt, sửa là rời lịch và chờ duyệt lại (kể cả ADMIN sửa).
    const leavesSchedule = scheduled && (contentChanged || slugChanged);
    // Mọi quyết định ở trên dựa vào status và giờ hẹn đọc lúc đầu: người khác đổi xen giữa lúc đọc và lúc ghi (ADMIN đăng, hẹn giờ, trả về nháp) thì lần lưu này
    // phải thua ngay trong lệnh ghi, không đè lên trạng thái mới hay lọt bản sửa vào bài vừa được hẹn giờ. Đổi slug ghi kèm chuyển hướng theo slug vừa đọc nên cũng
    // phải thua khi người khác vừa đổi slug bài này.
    const write = this.prisma.article.update({
      where: { ...writeWhere(id, cur, dto.expectedUpdatedAt), status: cur.status, scheduledAt: cur.scheduledAt, ...(slugChanged ? { slug: cur.slug } : {}) },
      data: {
        ...next,
        ...(warnAck ? { warnAck } : {}),
        ...(backToDraft ? { status: 'DRAFT' as const } : {}),
        ...(contentChanged ? { contentUpdatedAt: now } : {}),
        ...(leavesSchedule ? { status: 'IN_REVIEW' as const, scheduledAt: null, publishedAt: null, warnAck: [], contentUpdatedAt: now } : {}),
        updatedById: adminId,
      },
    });
    try {
      const a = slugChanged ? (await this.prisma.$transaction([write, ...this.settleReturn(cur, now), ...this.slugRedirectWrites(cur, next.slug, adminId, now)]))[0] : await write;
      return this.withProductNames(a);
    } catch (e) {
      if (isP2025(e)) throw new ConflictException(ARTICLE_STALE_MESSAGE);
      throw isP2002(e) ? new ConflictException('Slug này đã có bài khác dùng.') : e;
    }
  }

  /**
   * Slug đang dẫn sang bài khác thì không cấp cho bài này: link cũ của khách sẽ mở nhầm bài. Slug cũ của chính bài này thì lấy lại được, kể cả dòng còn ghi bài đích
   * của lần gộp trước khi bài đã hiện lại theo lịch (`ownShown`).
   */
  private async assertSlugNotRedirecting(slug: string, ownId?: string, ownShown = false): Promise<void> {
    const r = await this.prisma.articleRedirect.findUnique({ where: { fromSlug: slug }, select: { articleId: true, ownerId: true, article: { select: { title: true } } } });
    if (!r) return;
    // Bài từng dùng slug này đã hiện lại theo lịch thì link đang mở ra nó, dù dòng còn ghi bài đích cũ: bài đích cũ cũng không được lấy.
    const owner = r.ownerId && r.ownerId !== ownId ? await this.prisma.article.findFirst({ where: { ...publicArticleWhere(new Date()), id: r.ownerId }, select: { title: true } }) : null;
    if (!owner && (r.articleId === ownId || (ownShown && r.ownerId === ownId))) return;
    throw new ConflictException(`Đường dẫn này đang chuyển sang bài "${(owner ?? r.article).title}". Chọn đường dẫn khác.`);
  }

  /** Bài hiện ra: slug của nó là bài thật nên thôi dẫn sang bài khác, các slug cũ hơn của chính nó cũng quay về. */
  private returnSlugs(db: Pick<PrismaService, 'articleRedirect'>, a: { id: string; slug: string }): Prisma.PrismaPromise<unknown>[] {
    return [db.articleRedirect.deleteMany({ where: { fromSlug: a.slug } }), db.articleRedirect.updateMany({ where: { ownerId: a.id }, data: { articleId: a.id } })];
  }

  /**
   * Hẹn giờ thì chưa đụng đích của slug nào: khách vẫn được dẫn như trước cho tới lúc bài hiện. Hẹn giờ thay ngày đăng đầu bằng mốc hẹn, nên bài từng hiện phải
   * để lại một dòng ghi slug khách đã biết; thiếu nó thì huỷ hẹn rồi đổi slug là link cũ mất hẳn. Dòng đã có (bài đã gộp) thì giữ nguyên.
   */
  private keepOldLink(cur: Article, now: Date, userId: string): Prisma.PrismaPromise<unknown>[] {
    if (cur.publishedAt === null || isScheduledArticle(cur, now)) return [];
    const row = { fromSlug: cur.slug, articleId: cur.id, ownerId: cur.id, createdById: userId };
    return [this.prisma.articleRedirect.upsert({ where: { fromSlug: cur.slug }, create: row, update: {} })];
  }

  /**
   * Bài hiện ra theo lịch thì chưa lệnh nào ghi việc slug quay về (`redirectTargetId` tính lúc đọc). Trước khi gỡ, gộp hay đổi slug bài đó phải ghi lại,
   * kẻo bài vừa thôi hiện là link cũ nhảy về bài đích của lần gộp trước.
   */
  private settleReturn(cur: Article, now: Date) {
    return cur.scheduledAt && isPublicArticle(cur, now) ? this.returnSlugs(this.prisma, cur) : [];
  }

  /**
   * Lệnh ghi đi kèm một lần đổi slug: slug mới không còn là slug cũ của ai; slug vừa bỏ của bài từng hiện dẫn về chính bài này. Bài nháp đã gộp sang bài khác thì giữ
   * đích của lần gộp (update rỗng). Bài đang hẹn giờ: khách chưa thấy slug này nên không giữ chỗ.
   */
  private slugRedirectWrites(cur: Article, nextSlug: string, userId: string, now: Date) {
    // Không có ngày đăng thì không ghi lại được slug vừa bỏ, nên cũng không xoá gì: quay về slug khách đã biết rồi đi tiếp mà đã xoá là mất link cũ. Lúc bài hiện
    // thì bài thật thắng dòng trỏ về chính nó.
    if (cur.publishedAt === null || isScheduledArticle(cur, now)) return [];
    // Chỉ xoá dòng của chính bài này: người khác vừa rời `nextSlug` xen giữa lúc kiểm và lúc ghi thì không mất chuyển hướng của họ.
    const drop = this.prisma.articleRedirect.deleteMany({ where: { fromSlug: nextSlug, articleId: cur.id } });
    return [
      drop,
      this.prisma.articleRedirect.upsert({
        where: { fromSlug: cur.slug },
        create: { fromSlug: cur.slug, articleId: cur.id, ownerId: cur.id, createdById: userId },
        update: isPublicArticle(cur, now) ? { articleId: cur.id, ownerId: cur.id, createdById: userId } : {},
      }),
    ];
  }

  /**
   * Gộp bài vào bài khác: bài này về nháp (bình luận, số liệu giữ nguyên ở nó), slug của nó và mọi slug đang dẫn về nó sang thẳng bài đích. Đăng lại bài này là hoàn
   * tác: mọi slug từng là của nó (`ownerId`) quay về. Khoá hai dòng theo thứ tự id nên hai lần gộp ngược chiều cùng lúc không thể cùng thành (sẽ mất cả hai bài).
   */
  async merge(id: string, targetId: string, adminId: string) {
    if (id === targetId) throw new BadRequestException('Không gộp bài vào chính nó được.');
    const a = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "articles" WHERE "id" IN (${id}, ${targetId}) ORDER BY "id" FOR UPDATE`;
      const [source, target] = await Promise.all([
        tx.article.findUnique({ where: { id }, select: { id: true, slug: true, status: true, scheduledAt: true, publishedAt: true } }),
        tx.article.findUnique({ where: { id: targetId }, select: { slug: true, status: true, scheduledAt: true } }),
      ]);
      const now = new Date();
      if (!source) throw new NotFoundException('Không tìm thấy bài viết');
      if (!target) throw new NotFoundException('Không tìm thấy bài đích');
      if (!isPublicArticle(target, now)) throw new BadRequestException('Bài đích phải đang đăng. Đăng bài đích trước rồi gộp.');
      // Bài đang hẹn mang `publishedAt` là mốc tương lai; huỷ hẹn thì về NULL. Bài từng hiện mà hẹn lại vẫn nhận ra được nhờ dòng chuyển hướng của chính nó.
      const pending = isScheduledArticle(source, now);
      const onceShown = (source.publishedAt !== null && !pending) || (await tx.articleRedirect.count({ where: { ownerId: id } })) > 0;
      if (!onceShown) throw new BadRequestException('Bài này chưa từng đăng nên không có link cũ để chuyển.');
      if (source.scheduledAt && !pending) for (const write of this.returnSlugs(tx, source)) await write;
      await tx.articleRedirect.deleteMany({ where: { fromSlug: target.slug } });
      await tx.articleRedirect.updateMany({ where: { articleId: id }, data: { articleId: targetId } });
      await tx.articleRedirect.upsert({
        where: { fromSlug: source.slug },
        create: { fromSlug: source.slug, articleId: targetId, ownerId: id, createdById: adminId },
        update: { articleId: targetId, ownerId: id, createdById: adminId },
      });
      return tx.article.update({ where: { id }, data: { status: 'DRAFT', scheduledAt: null, ...(pending ? { publishedAt: null, contentUpdatedAt: now } : {}), updatedById: adminId } });
    });
    return this.withProductNames(a);
  }

  /**
   * Nháp sang "chờ duyệt". Người soạn (STAFF MARKETING hay ADMIN) gọi được; chỉ ADMIN mới đăng. Bài còn câu mức CHẶN thì không gửi: ADMIN không phải
   * là người đọc lại lời hứa chữa bệnh hộ người soạn. Chữ CẢNH BÁO không cản (ADMIN xác nhận từng từ lúc đăng).
   */
  async submit(id: string, userId: string) {
    const cur = await this.prisma.article.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Không tìm thấy bài viết');
    if (cur.status !== 'DRAFT') throw new BadRequestException('Chỉ bài nháp mới gửi duyệt được.');
    if (cur.bodyHtml.trim() === '') throw new BadRequestException('Bài chưa có nội dung nên chưa gửi duyệt được.');
    const { block } = articleClaimReport(claimInput(cur));
    if (block.length > 0) throw new BadRequestException(claimProblemsMessage(block, 'gửi duyệt'));
    try {
      // ADMIN đăng hoặc hẹn giờ xen giữa lúc đọc và lúc ghi thì lần gửi duyệt này thua, không kéo bài về chờ duyệt.
      return await this.withProductNames(await this.prisma.article.update({ where: { id, status: cur.status }, data: { status: 'IN_REVIEW', updatedById: userId } }));
    } catch (e) {
      if (isP2025(e)) throw new ConflictException(ARTICLE_STALE_MESSAGE);
      throw e;
    }
  }

  /**
   * Đăng bài (hoặc đăng lại để xác nhận thêm chữ cảnh báo): đủ ô bắt buộc, không còn chữ CHẶN, mọi chữ CẢNH BÁO nằm trong `warnAck`.
   * Người bấm là người duyệt. `contentUpdatedAt` không đổi: đăng không phải là sửa nội dung. Gửi `expectedUpdatedAt` thì chỉ đăng đúng bản người duyệt đã đọc:
   * bài đã bị sửa từ lúc đó là 409, kiểm trước mọi lỗi khác vì lời báo thiếu ô của bản cũ không còn đúng.
   *
   * Gửi `scheduledAt` (mốc tương lai) là hẹn giờ, hoặc đổi giờ của bài đang hẹn: qua đúng các kiểm tra trên NGAY LÚC HẸN, khách chỉ thấy bài từ mốc đó và thấy mốc đó
   * là ngày đăng. Đổi giờ dùng lại xác nhận chữ cảnh báo đã lưu vì nội dung chưa đổi từ lúc duyệt. Không gửi `scheduledAt` trên bài đang hẹn thì giữ lịch cũ.
   */
  async publish(id: string, adminId: string, warnAck: readonly string[] = [], expectedUpdatedAt?: string, scheduledAt?: string) {
    const cur = await this.prisma.article.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Không tìm thấy bài viết');
    assertFreshVersion(cur, expectedUpdatedAt);
    const now = new Date();
    const at = scheduledAt === undefined ? null : futureSchedule(scheduledAt, now);
    const scheduled = isScheduledArticle(cur, now);
    if (at && isPublicArticle(cur, now)) throw new BadRequestException('Bài đang hiện với khách nên không hẹn giờ được. Gỡ bài về nháp trước nếu muốn đăng lại sau.');
    const missing: string[] = [];
    if (!cur.coverImage) missing.push('ảnh bìa');
    if (cur.description.trim() === '') missing.push('mô tả');
    if (!cur.topicId) missing.push('chủ đề');
    if (cur.productIds.length === 0) missing.push('sản phẩm gắn kèm');
    if (cur.bodyHtml.trim() === '') missing.push('nội dung');
    if (missing.length > 0) throw new BadRequestException(`Chưa đăng được, còn thiếu: ${missing.join(', ')}.`);

    const report = articleClaimReport(claimInput(cur));
    if (report.block.length > 0) throw new BadRequestException(claimProblemsMessage(report.block));
    const acked = new Set([...warnAck, ...(scheduled ? cur.warnAck : [])].map(lowerTrim));
    const unacked = report.warn.filter((w) => !acked.has(w));
    if (unacked.length > 0) throw new BadRequestException(`Còn chữ cần xác nhận: ${unacked.join(', ')}`);
    const qualityAck = await this.assertQuality(cur, acked, now);

    try {
      const [a] = await this.prisma.$transaction([
        this.prisma.article.update({
          // Chữ chặn/cảnh báo ở trên kiểm theo bản vừa đọc: status đã đổi xen giữa (nhân viên sửa bài chờ duyệt về nháp) thì không đăng đè.
          where: { ...writeWhere(id, cur, expectedUpdatedAt), status: cur.status, slug: cur.slug },
          data: {
            status: 'PUBLISHED',
            publishedAt: at ?? cur.publishedAt ?? now,
            ...(at ? { scheduledAt: at } : scheduled ? {} : { scheduledAt: null }),
            // Nháp soạn từ hôm trước rồi mới đăng: ngày sửa không được trước ngày đăng (dateModified, lastmod sitemap).
            ...(at ? { contentUpdatedAt: at } : cur.publishedAt ? {} : { contentUpdatedAt: now }),
            reviewedById: adminId,
            reviewedAt: now,
            warnAck: [...report.warn, ...qualityAck],
            updatedById: adminId,
          },
        }),
        ...(at || scheduled ? this.keepOldLink(cur, now, adminId) : this.returnSlugs(this.prisma, cur)),
      ]);
      return this.withProductNames(a);
    } catch (e) {
      if (isP2025(e)) throw new ConflictException(ARTICLE_STALE_MESSAGE);
      throw e;
    }
  }

  /** Cổng chất lượng lúc đăng: trả các mã cảnh báo đã xác nhận để lưu cùng `warnAck`. Cờ tắt hoặc bài đang hiện sẵn thì không kiểm; bài đang hẹn giờ vẫn kiểm. */
  private async assertQuality(cur: Article, acked: ReadonlySet<string>, now: Date): Promise<string[]> {
    if (isPublicArticle(cur, now) || !(await this.quality.isEnabled())) return [];
    const { block, warn } = await this.quality.report({ ...cur, faq: readFaq(cur.faq), sources: readSources(cur.sources) });
    if (block.length > 0) throw new BadRequestException(`Chưa đăng được. ${block.map((b) => b.message).join(' ')}`);
    const unacked = warn.filter((w) => !acked.has(lowerTrim(w.code)));
    if (unacked.length > 0) throw new BadRequestException(`Còn mục chất lượng cần xác nhận: ${unacked.map((w) => w.message).join(' ')}`);
    return warn.map((w) => w.code);
  }

  /**
   * Gỡ về nháp (bài đang đăng), huỷ hẹn (bài hẹn giờ) hoặc trả về nháp (bài chờ duyệt). Giữ ngày đăng đầu và người duyệt cũ để đăng lại không mất lịch sử;
   * riêng bài hẹn giờ chưa tới thì bỏ ngày đăng, vì mốc đó chưa từng xảy ra (bài từng đăng rồi mới hẹn lại thì ngày đầu đã được thay bằng mốc hẹn lúc hẹn).
   */
  async unpublish(id: string, adminId: string) {
    const cur = await this.prisma.article.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Không tìm thấy bài viết');
    if (cur.status === 'DRAFT') throw new BadRequestException('Bài đang là bản nháp.');
    const now = new Date();
    const neverShown = isScheduledArticle(cur, now) ? { publishedAt: null, contentUpdatedAt: now } : {};
    try {
      const [a] = await this.prisma.$transaction([
        // `settleReturn` ghi theo slug và lịch vừa đọc: người khác gộp hay đổi slug xen giữa thì lần gỡ này thua, không xoá chuyển hướng họ vừa ghi.
        this.prisma.article.update({
          where: { id, status: cur.status, slug: cur.slug, scheduledAt: cur.scheduledAt },
          data: { status: 'DRAFT', scheduledAt: null, ...neverShown, updatedById: adminId },
        }),
        ...this.settleReturn(cur, now),
      ]);
      return this.withProductNames(a);
    } catch (e) {
      if (isP2025(e)) throw new ConflictException(ARTICLE_STALE_MESSAGE);
      throw e;
    }
  }

  /** Báo cáo chữ lúc đang soạn (không ghi gì): câu bị chặn theo ô, chữ cần xác nhận. */
  claimsCheck(input: ArticleClaimInput) {
    return articleClaimReport(input);
  }

  /**
   * Bài đang đăng mà sửa thì chạy lại bộ lọc như lúc đăng: chữ CHẶN bị từ chối; chữ CẢNH BÁO phải nằm trong `acked` (`warnAck` đã lưu hợp với `warnAck` ADMIN gửi kèm lần sửa này),
   * nếu không thì 400 nêu từ còn thiếu để ADMIN tích xác nhận rồi lưu lại. Không bắt đủ ô như lúc đăng lần đầu: bài chuyển từ WordPress chưa có chủ đề vẫn sửa chính tả được.
   * Trả danh sách chữ cảnh báo hiện có của bản sửa: đó là `warnAck` mới (từ không còn trong bài thì rơi khỏi danh sách).
   */
  private assertStillPublishable(next: Parameters<typeof claimInput>[0], acked: readonly string[]): string[] {
    if (next.bodyHtml.trim() === '') throw new BadRequestException('Bài đang đăng không được để trống nội dung.');
    const report = articleClaimReport(claimInput(next));
    if (report.block.length > 0) throw new BadRequestException(claimProblemsMessage(report.block));
    const ok = new Set(acked.map(lowerTrim));
    const unacked = report.warn.filter((w) => !ok.has(w));
    if (unacked.length > 0) {
      throw new BadRequestException(`Bài đang đăng còn chữ cảnh báo chưa xác nhận: ${unacked.join(', ')}. Tích xác nhận từng từ rồi bấm Lưu thay đổi.`);
    }
    return report.warn;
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

  /** Nơi link của một bài chưa đăng đang dẫn tới (bài đã gộp); `live` false khi bài đích đang bị gỡ nên link cũ tạm 404. */
  private async redirectTo(a: Article) {
    const now = new Date();
    if (isPublicArticle(a, now)) return null;
    const r = await this.prisma.articleRedirect.findUnique({ where: { fromSlug: a.slug }, select: { articleId: true, article: { select: { slug: true, title: true, status: true, scheduledAt: true } } } });
    return r && r.articleId !== a.id ? { slug: r.article.slug, title: r.article.title, live: isPublicArticle(r.article, now) } : null;
  }

  /** Bản admin kèm nơi link đang dẫn tới, tên sản phẩm gắn kèm và cờ đang bán, để form hiện tên thay vì mã. */
  private async withProductNames(row: Article) {
    const a = { ...row, redirectTo: await this.redirectTo(row) };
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
