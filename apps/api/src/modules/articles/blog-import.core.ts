import {
  ARTICLE_BODY_MAX,
  ARTICLE_DESC_MAX,
  ARTICLE_PRODUCTS_MAX,
  ARTICLE_SLUG_MAX,
  ARTICLE_SLUG_RE,
  ARTICLE_TITLE_MAX,
  articleClaimReport,
  sanitizeArticleHtml,
  type ArticleClaimProblem,
} from '@tubutree/shared-types';

/**
 * Chuyển bài từ blog WordPress (blog.tubutree.com) sang Cẩm nang (tubutree.com/cam-nang). Tệp này không import Nest hay Prisma để
 * `scripts/import-blog-articles.ts` và spec dùng chung; script lo việc tải và ghi DB.
 */

/** 5 bài Tết viết ngày 30/11/2026 (WordPress post id → slug), chuyển trước mùa quà Tết. */
export const TET_2027_POSTS: readonly { id: number; slug: string }[] = [
  { id: 10145, slug: 'cach-lau-ban-tho-ngay-tet' },
  { id: 10146, slug: 'don-nha-don-tet-lich-don-tung-phong' },
  { id: 10147, slug: 'giat-chan-man-cuoi-nam' },
  { id: 10148, slug: 'qua-tet-cho-bo-me' },
  { id: 10149, slug: 'qua-tet-ca-phe' },
];

/**
 * Sửa chữ PO đã duyệt (30/11/2026) để bài qua bộ chặn tuyên bố: "bác sĩ" thuộc nhóm y tế bị chặn, đổi thành cụm trung tính, giữ nguyên ý khuyên
 * người đọc hỏi người có chuyên môn trước khi chọn đồ ăn uống.
 */
export const APPROVED_REWRITES: readonly [RegExp, (m: string) => string][] = [
  [/bác sĩ/giu, (m) => (m[0] === m[0]!.toUpperCase() ? 'Người có chuyên môn y tế' : 'người có chuyên môn y tế')],
];

/** Áp các sửa chữ đã duyệt lên một chuỗi (thân bài, tiêu đề, mô tả, chữ thay thế ảnh). */
export function applyApprovedRewrites(text: string): string {
  return APPROVED_REWRITES.reduce((t, [re, to]) => t.replace(re, to), text);
}

/** Phần của bài WordPress mà REST `wp/v2/posts/<id>?_embed=wp:featuredmedia` trả về và script cần. */
export interface WpPost {
  id: number;
  slug: string;
  status: string;
  date_gmt: string;
  modified_gmt: string;
  link: string;
  title: { rendered: string };
  excerpt: { rendered: string };
  content: { rendered: string };
  _embedded?: { 'wp:featuredmedia'?: { source_url?: string; alt_text?: string }[] };
}

export interface ImportedArticle {
  slug: string;
  title: string;
  description: string;
  coverImage: string | null;
  coverAlt: string | null;
  bodyHtml: string;
  /** Slug sản phẩm theo thứ tự xuất hiện (khối "Mua chính hãng" trước, rồi link trong bài); script đổi sang id. */
  productSlugs: string[];
  publishedAt: Date;
  contentUpdatedAt: Date;
  /** Câu bị chặn (mức CHẶN). */
  problems: ArticleClaimProblem[];
  /** Chữ cảnh báo cần ADMIN xác nhận từng từ; script chuyển bài không tự xác nhận nên bài còn chữ này vào nháp. */
  warn: string[];
  /** Ảnh trong bài gốc bị bỏ vì nằm ở máy chủ khác. */
  droppedImages: string[];
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—' };

/** Giải thực thể HTML của chữ thuần (tiêu đề, mô tả). */
export function decodeText(s: string): string {
  return s
    .replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
      }
      return NAMED[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** Mô tả Rank Math nằm trong `<meta name="description">` của trang bài (REST không trả trường này). */
export function metaDescriptionOf(pageHtml: string): string | null {
  const m = /<meta\s+name=["']description["']\s+content=["']([^"']*)["']/i.exec(pageHtml) ?? /<meta\s+content=["']([^"']*)["']\s+name=["']description["']/i.exec(pageHtml);
  const text = m ? decodeText(m[1]!) : '';
  return text === '' ? null : text;
}

/** Mô tả dự phòng khi trang không có thẻ meta: đoạn trích bỏ thẻ, cắt ở ranh giới từ trong 155 ký tự. */
export function excerptDescription(excerptHtml: string): string {
  const text = decodeText(excerptHtml.replace(/<[^>]*>/g, ' ').replace(/\[…\]|\[&hellip;\]|\[&#8230;\]/g, ''));
  if (text.length <= 155) return text;
  const cut = text.slice(0, 154);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 100)).trim()}…`;
}

/** Từ khoá chính Rank Math: `keywords` trong JSON-LD của trang bài, lấy cụm đầu (REST không trả trường này). */
export function focusKeywordOf(pageHtml: string): string | null {
  const raw = /"keywords":("(?:[^"\\]|\\.)*")/.exec(pageHtml)?.[1];
  if (!raw) return null;
  try {
    return decodeText(String(JSON.parse(raw)).split(',')[0]!).slice(0, 120) || null;
  } catch {
    return null;
  }
}

export type PostRef = { id: number } | { slug: string };

/** Danh sách bài cần chuyển: id, slug hoặc địa chỉ bài trên blog, cách nhau bằng dấu phẩy hay xuống dòng; `#` mở đầu dòng chú thích. */
export function parsePostRefs(text: string): PostRef[] {
  const out = new Map<string, PostRef>();
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue;
    for (const item of line.split(',').map((s) => s.trim()).filter(Boolean)) {
      if (/^\d+$/.test(item)) {
        out.set(item, { id: Number(item) });
        continue;
      }
      const slug = /^https?:/i.test(item) ? /^https:\/\/blog\.tubutree\.com\/\d{4}\/\d{2}\/\d{2}\/([a-z0-9-]+)\/?(?:[?#].*)?$/i.exec(item)?.[1]?.toLowerCase() : item;
      if (!slug || !ARTICLE_SLUG_RE.test(slug)) throw new Error(`không đọc được "${item}": cần id, slug hoặc https://blog.tubutree.com/YYYY/MM/DD/<slug>/`);
      out.set(slug, { slug });
    }
  }
  if (out.size === 0) throw new Error('danh sách bài rỗng');
  return [...out.values()];
}

/** Tham số của script nhập. Cờ lạ phải dừng: gõ nhầm `--post=` mà bỏ qua thì script chạy 5 bài Tết ở chế độ được đăng. */
export function parseImportArgs(argv: readonly string[]) {
  const values = new Map<string, string>();
  for (const a of argv) {
    if (a === '--') continue;
    const m = /^--(?:(apply|overwrite)|(confirm-db|posts|file)=(.+))$/s.exec(a);
    if (!m) throw new Error(`tham số không hợp lệ: "${a}" (nhận --apply, --overwrite, --confirm-db=<DB>, --posts=<danh sách>, --file=<tệp>)`);
    values.set(m[1] ?? m[2]!, m[3] ?? '');
  }
  return { apply: values.has('apply'), overwrite: values.has('overwrite'), confirmDb: values.get('confirm-db'), posts: values.get('posts'), file: values.get('file') };
}

/** Đổi đường dẫn cũ của tubutree.com (vd `/product/<slug>`) sang đường dẫn mới; `null` = không phải đường dẫn cũ. Script truyền bảng chuyển hướng của web. */
export type ResolveOldPath = (path: string) => string | null;

const SHOP_LINK = /^https?:\/\/(?:www\.|app\.)?tubutree\.com(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i;
const SHOP_PRODUCT_PATH = /^\/san-pham\/([a-z0-9-]+)$/;
const BLOG_POST_LINK = /^https?:\/\/blog\.tubutree\.com\/(?:\d{4}\/\d{2}\/\d{2}\/)?([a-z0-9-]+)\/?(?:[?#][^"]*)?$/i;
const HREF = /href="([^"]*)"/g;
/** Đoạn "Mua chính hãng tại Tubu Tree" ở cuối bài blog: trang Cẩm nang đã có khối riêng từ sản phẩm gắn kèm, nên bỏ đoạn này khỏi thân bài. */
const SHOP_CTA = /<p\b[^>]*class="[^"]*\btubu-shop-cta\b[^"]*"[^>]*>[\s\S]*?<\/p>/gi;

const unescapeHref = (h: string) => h.replace(/&amp;/g, '&').replace(/&#038;/g, '&');

/**
 * Link tới cửa hàng thành đường dẫn trong web (bỏ utm: khách đã ở trên web, utm sẽ ghi sai nguồn vào); `null` = giữ nguyên link gốc (máy chủ khác, tệp
 * trong /wp-content/, đường dẫn cũ mà bảng chuyển hướng đưa sang blog).
 */
function shopPathOf(href: string, resolveOldPath?: ResolveOldPath): string | null {
  const m = SHOP_LINK.exec(href);
  if (!m) return null;
  const path = (m[1] ?? '/').replace(/\/+$/, '') || '/';
  if (path.toLowerCase().startsWith('/wp-content/')) return null;
  const moved = resolveOldPath?.(path);
  if (moved) return moved.startsWith('/') ? moved : null;
  if (SHOP_PRODUCT_PATH.test(path.toLowerCase())) return path.toLowerCase();
  const kept = (m[2] ?? '').slice(1).split('&').filter((p) => p !== '' && !/^utm_/i.test(p));
  return `${path}${kept.length ? `?${kept.join('&')}` : ''}${m[3] ?? ''}`;
}

/** Đổi link trong bài: cửa hàng thành đường dẫn trong web, bài blog đã chuyển thành `/cam-nang/<slug>`. Link blog chưa chuyển giữ nguyên (bài cũ vẫn ở blog). */
export function rewriteLinks(html: string, migratedSlugs: ReadonlySet<string>, resolveOldPath?: ResolveOldPath): string {
  return html.replace(HREF, (whole, raw: string) => {
    const href = unescapeHref(raw);
    const shop = shopPathOf(href, resolveOldPath);
    if (shop) return `href="${shop.replace(/&/g, '&amp;')}"`;
    const post = BLOG_POST_LINK.exec(href);
    if (post && migratedSlugs.has(post[1]!.toLowerCase())) return `href="/cam-nang/${post[1]!.toLowerCase()}"`;
    return whole;
  });
}

const uniqueMatches = (html: string, pick: (href: string) => string | undefined): string[] => [
  ...new Set([...html.matchAll(HREF)].map((m) => pick(unescapeHref(m[1]!))?.toLowerCase()).filter((s): s is string => Boolean(s))),
];

/** Slug sản phẩm trong một đoạn HTML theo thứ tự xuất hiện, không trùng. */
export function productSlugsIn(html: string, resolveOldPath?: ResolveOldPath): string[] {
  return uniqueMatches(html, (href) => SHOP_PRODUCT_PATH.exec(shopPathOf(href, resolveOldPath) ?? '')?.[1]);
}

/** Slug các bài blog mà bài này dẫn tới; script tra bài nào đang đăng ở Cẩm nang để đổi link. */
export function linkedPostSlugs(html: string): string[] {
  return uniqueMatches(html, (href) => BLOG_POST_LINK.exec(href)?.[1]);
}

const IMG_SRC = /<img\b[^>]*?\ssrc=["']([^"']*)["'][^>]*>/gi;
const OWN_IMAGE = /^https:\/\/(?:blog\.|www\.)?tubutree\.com\/wp-content\/uploads\//i;

/** Bỏ ảnh nằm ở máy chủ khác (ảnh mẫu, ảnh dẫn từ trang hãng hoặc mạng xã hội: hỏng bất cứ lúc nào, không rõ quyền dùng) cùng khung `figure` của nó. */
function dropForeignImages(html: string): { html: string; dropped: string[] } {
  const foreign = (h: string) => [...h.matchAll(IMG_SRC)].map((m) => unescapeHref(m[1]!)).filter((src) => !OWN_IMAGE.test(src));
  return {
    dropped: foreign(html),
    html: html
      .replace(/<figure\b[^>]*>(?:(?!<\/?figure\b)[\s\S])*<\/figure>/gi, (fig) => (foreign(fig).length > 0 && foreign(fig).length === (fig.match(/<img\b/gi) ?? []).length ? '' : fig))
      .replace(IMG_SRC, (img, src: string) => (OWN_IMAGE.test(unescapeHref(src)) ? img : '')),
  };
}

/** Bài WordPress thành bài Cẩm nang (chưa có id sản phẩm). `description` là mô tả Rank Math đã đọc từ trang bài, null thì lấy đoạn trích. */
export function toArticle(post: WpPost, description: string | null, migratedSlugs: ReadonlySet<string>, resolveOldPath?: ResolveOldPath): ImportedArticle {
  const raw = post.content.rendered;
  const ctaSlugs = [...raw.matchAll(SHOP_CTA)].flatMap((m) => productSlugsIn(m[0], resolveOldPath));
  const bodySlugs = productSlugsIn(raw, resolveOldPath);
  const images = dropForeignImages(raw.replace(SHOP_CTA, ''));
  const bodyHtml = sanitizeArticleHtml(applyApprovedRewrites(rewriteLinks(images.html, migratedSlugs, resolveOldPath)));
  const media = post._embedded?.['wp:featuredmedia']?.[0];
  const cover = media?.source_url && /^https:\/\//i.test(media.source_url) ? media.source_url : null;
  const article = {
    slug: post.slug.toLowerCase(),
    title: applyApprovedRewrites(decodeText(post.title.rendered)),
    description: applyApprovedRewrites(description ?? excerptDescription(post.excerpt.rendered)),
    coverImage: cover,
    coverAlt: cover ? applyApprovedRewrites(decodeText(media?.alt_text ?? '')) || null : null,
    bodyHtml,
    productSlugs: [...new Set([...ctaSlugs, ...bodySlugs])],
    publishedAt: new Date(`${post.date_gmt}Z`),
    contentUpdatedAt: new Date(`${post.modified_gmt}Z`),
  };
  const report = articleClaimReport(article);
  return { ...article, problems: report.block, warn: report.warn, droppedImages: images.dropped };
}

/** Lý do không ghi được bài vào bảng `articles` (giới hạn cột, thân rỗng); `null` = ghi được. */
function unwritableReason(a: ImportedArticle): string | null {
  if (!ARTICLE_SLUG_RE.test(a.slug) || a.slug.length > ARTICLE_SLUG_MAX) return `slug không hợp lệ hoặc dài quá ${ARTICLE_SLUG_MAX} ký tự`;
  if (a.title === '' || a.title.length > ARTICLE_TITLE_MAX) return `tiêu đề trống hoặc dài quá ${ARTICLE_TITLE_MAX} ký tự`;
  if (a.description.length > ARTICLE_DESC_MAX) return `mô tả dài quá ${ARTICLE_DESC_MAX} ký tự`;
  if (a.bodyHtml === '' || a.bodyHtml.length > ARTICLE_BODY_MAX) return `thân bài rỗng hoặc dài quá ${ARTICLE_BODY_MAX} ký tự`;
  return null;
}

/** Bài chỉ lên PUBLISHED khi không còn chữ CHẶN lẫn chữ CẢNH BÁO (người duyệt chưa xác nhận từ nào); còn lại là nháp để ADMIN đọc và tích xác nhận trên Web Admin. */
export function importStatus(a: Pick<ImportedArticle, 'problems' | 'warn' | 'bodyHtml'>): 'DRAFT' | 'PUBLISHED' {
  return a.problems.length === 0 && a.warn.length === 0 && a.bodyHtml !== '' ? 'PUBLISHED' : 'DRAFT';
}

/** Bài đã có trong DB: ghi đè được không. Bài admin đã sửa hoặc bài đang đăng mà bản blog sẽ thành nháp thì giữ nguyên (chỉ ghi khi có --overwrite). */
export function importSkipReason(existing: { status: string; updatedById: string | null } | null, nextStatus: 'DRAFT' | 'PUBLISHED'): string | null {
  if (!existing) return null;
  if (existing.updatedById) return 'admin đã sửa bài này trên Web Admin';
  if (existing.status === 'PUBLISHED' && nextStatus === 'DRAFT') return 'bài đang đăng, bản blog còn câu bị chặn hoặc chữ cần xác nhận nên sẽ thành nháp';
  return null;
}

/** Id sản phẩm theo thứ tự slug, bỏ slug không có trong DB, tối đa 4. */
export function pickProductIds(slugs: readonly string[], idBySlug: ReadonlyMap<string, string>): string[] {
  return slugs
    .map((s) => idBySlug.get(s))
    .filter((id): id is string => Boolean(id))
    .slice(0, ARTICLE_PRODUCTS_MAX);
}

export interface ImportPlanItem {
  article: ImportedArticle;
  status: 'DRAFT' | 'PUBLISHED';
  skip: string | null;
}

/**
 * Lập kế hoạch nhập cả lô: link giữa các bài chỉ đổi sang `/cam-nang/<slug>` khi bài đích sẽ đọc được trên web sau lượt này (đăng mới, hoặc bị bỏ qua
 * mà bản trong DB đang đăng). Bài đích thành nháp thì API trả 404 cho khách, nên link giữ địa chỉ blog (bài vẫn còn trên blog).
 * Trạng thái mỗi bài không phụ thuộc link, nên lặp tới khi tập bài đọc được không đổi.
 *
 * `draftOnly` (danh sách bất kỳ): mọi bài là nháp, và bài đang đăng không bao giờ bị ghi, kể cả khi `overwrite`, vì ghi sẽ gỡ nó khỏi web.
 */
export function planImport(
  posts: readonly { post: WpPost; description: string | null }[],
  existing: ReadonlyMap<string, { status: string; updatedById: string | null }>,
  overwrite: boolean,
  { draftOnly = false, resolveOldPath }: { draftOnly?: boolean; resolveOldPath?: ResolveOldPath } = {},
): { items: ImportPlanItem[]; live: Set<string> } {
  const fetched = new Set(posts.map(({ post }) => post.slug.toLowerCase()));
  let live = new Set<string>([...fetched, ...[...existing].filter(([slug, e]) => !fetched.has(slug) && e.status === 'PUBLISHED').map(([slug]) => slug)]);
  for (let round = 0; ; round++) {
    const items = posts.map(({ post, description }) => {
      const article = toArticle(post, description, live, resolveOldPath);
      const status = draftOnly ? 'DRAFT' : importStatus(article);
      const prior = existing.get(article.slug) ?? null;
      const keepLive = draftOnly && prior?.status === 'PUBLISHED' ? 'bài đang đăng trên Cẩm nang, không ghi đè bằng bản nháp' : null;
      const skip = keepLive ?? (draftOnly ? unwritableReason(article) : null) ?? (overwrite ? null : importSkipReason(prior, status));
      return { article, status, skip };
    });
    const next = new Set<string>(
      [...live].filter((slug) => !fetched.has(slug)).concat(
        items.filter((i) => (i.skip ? existing.get(i.article.slug)?.status === 'PUBLISHED' : i.status === 'PUBLISHED')).map((i) => i.article.slug),
      ),
    );
    if ((next.size === live.size && [...next].every((s) => live.has(s))) || round >= 3) return { items, live };
    live = next;
  }
}

const PRODUCT_ANCHOR = /<a\b[^>]*\bhref="\/san-pham\/([a-z0-9-]+)"[^>]*>([\s\S]*?)<\/a>/gi;

/** Sản phẩm không có trong DB thì trang `/san-pham/<slug>` 404: giữ chữ, bỏ thẻ link. */
export function unlinkProducts(html: string, missing: ReadonlySet<string>): string {
  if (missing.size === 0) return html;
  return html.replace(PRODUCT_ANCHOR, (whole, slug: string, inner: string) => (missing.has(slug.toLowerCase()) ? inner : whole));
}
