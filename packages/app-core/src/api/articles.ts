import type { PublicPlace } from '@tubutree/shared-types';
import type { HttpClient } from '../http';
import type { ProductCard } from './catalog';

/** Số bài mỗi lần tải ở danh sách Cẩm nang (web "Xem thêm", Mini "Tải thêm"). */
export const ARTICLE_PAGE_SIZE = 12;

export interface ArticleTopicRef {
  slug: string;
  name: string;
}

/** Một thẻ bài (`ArticleListItem` của API). `topic` có thể thiếu ở bản API cũ hơn. */
export interface ArticleSummary {
  slug: string;
  title: string;
  description: string;
  coverImage: string | null;
  coverAlt: string | null;
  publishedAt: string;
  updatedAt: string;
  topic?: ArticleTopicRef | null;
  /** Bài ẩn khỏi Google: chỉ có mặt (true) khi bật. */
  noindex?: boolean;
}

export interface ArticleFaq {
  q: string;
  a: string;
}

export interface ArticleSource {
  label: string;
  url: string;
}

/** `GET /articles/:slug`. Các trường thêm sau (FAQ, nguồn, người viết, ngày duyệt) để tuỳ chọn: bản API chưa có thì màn hình bỏ khối đó. */
export interface ArticleDetail extends ArticleSummary {
  bodyHtml: string;
  products: ProductCard[];
  /** Món máy chủ gợi ý theo từ khoá chính khi bài chưa gắn món nào (`products` rỗng). Trường riêng để Mini App đã phát hành không hiện chúng như hàng biên tập chọn; API cũ không có: coi như không gợi ý. */
  suggestedProducts?: ProductCard[];
  related: ArticleSummary[];
  faq?: ArticleFaq[];
  sources?: ArticleSource[];
  bylineName?: string;
  expertName?: string | null;
  expertTitle?: string | null;
  reviewedAt?: string | null;
  /** Địa điểm của các thẻ `{{place:…}}` trong bài; chỉ có khi gọi với `?places=cards` và cờ `articles.places_enabled` bật. */
  places?: PublicPlace[];
}

export interface ArticlePage {
  data: ArticleSummary[];
  meta: { page: number; limit: number; total: number };
}

/** `GET /articles/topics` và `/articles/topics/:slug`; `articleCount` chỉ đếm bài đã đăng. */
export interface ArticleTopicSummary {
  slug: string;
  name: string;
  intro: string;
  coverImage: string | null;
  articleCount: number;
}

export interface ArticlePageQuery {
  page: number;
  limit?: number;
  topic?: string;
  /** Từ khoá tìm bài (không phân biệt dấu, hoa/thường); rỗng thì không gửi. */
  q?: string;
  /** Vài bài chọn sẵn theo slug (tối đa 12). API cũ trả 400 với tham số này: nơi gọi phải tự bắt lỗi. */
  slugs?: readonly string[];
}

// Công khai và cache được: `anonymous` để khách đã đăng nhập không bị preflight CORS/refresh token vì dữ liệu không theo người.
export const fetchArticlePage = (http: HttpClient, { page, limit = ARTICLE_PAGE_SIZE, topic, q, slugs }: ArticlePageQuery): Promise<ArticlePage> =>
  http.get<ArticlePage>('/articles', {
    query: { page: String(page), limit: String(limit), ...(topic ? { topic } : {}), ...(q?.trim() ? { q: q.trim() } : {}), ...(slugs?.length ? { slugs: slugs.join(',') } : {}) },
    anonymous: true,
  });

export const fetchArticle = (http: HttpClient, slug: string): Promise<ArticleDetail> =>
  http.get<ArticleDetail>(`/articles/${encodeURIComponent(slug)}`, { anonymous: true });

export const fetchArticleTopics = (http: HttpClient): Promise<ArticleTopicSummary[]> =>
  http.get<ArticleTopicSummary[]>('/articles/topics', { anonymous: true });

export const fetchArticleTopic = (http: HttpClient, slug: string): Promise<ArticleTopicSummary> =>
  http.get<ArticleTopicSummary>(`/articles/topics/${encodeURIComponent(slug)}`, { anonymous: true });

export const fetchArticlesForProduct = (http: HttpClient, productSlug: string): Promise<ArticleSummary[]> =>
  http.get<ArticleSummary[]>(`/articles/for-product/${encodeURIComponent(productSlug)}`, { anonymous: true });

const HTTP_URL = /^https?:\/\//i;

/** Ảnh bìa dùng được (chỉ http/https); không thì null để màn hình bỏ ô ảnh thay vì vẽ ảnh hỏng. */
export const articleCoverUrl = (a: Pick<ArticleSummary, 'coverImage'>): string | null => (a.coverImage && HTTP_URL.test(a.coverImage) ? a.coverImage : null);

/** Còn trang sau không (cùng luật với "Xem thêm" của lưới chiến dịch). */
export const hasMoreArticles = (pages: readonly (ArticlePage | undefined)[]): boolean => {
  const last = pages[pages.length - 1];
  if (!last) return false;
  return last.meta.page * last.meta.limit < last.meta.total && last.data.length > 0;
};

/** Nối các trang, bỏ bài trùng (bài mới đăng giữa hai lần tải đẩy bài cũ sang trang sau). */
export const mergeArticlePages = (pages: readonly (ArticlePage | undefined)[]): ArticleSummary[] => {
  const seen = new Set<string>();
  const out: ArticleSummary[] = [];
  for (const p of pages) for (const a of p?.data ?? []) if (!seen.has(a.slug)) (seen.add(a.slug), out.push(a));
  return out;
};

/** Sản phẩm gắn kèm bài cho khối "Mua chính hãng": bỏ món hết hàng (giá lấy nguyên từ thẻ của API, không tính lại). Món đã có thẻ `{{product:…}}` giữa bài (`inlineSlugs`) không lặp lại ở khối này. */
export function articleShopProducts<T extends { inStock: boolean; slug: string }>(products: readonly T[] | undefined, inlineSlugs: readonly string[] = []): T[] {
  const shown = new Set(inlineSlugs);
  return (products ?? []).filter((p) => p.inStock && !shown.has(p.slug));
}
