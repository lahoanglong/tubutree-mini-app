import type { Metadata } from 'next';
import type { HttpClient } from '@tubutree/app-core/http';
import type { ProductCard } from '@tubutree/app-core/api/catalog';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ogBase, OG_IMAGE, withBrand } from './og';
import { breadcrumbJsonLd } from './product-seo';
import { SITE_URL } from './site';

/** Mục "Cẩm nang" (chỉ web): bài SEO mới viết trên tubutree.com, admin soạn ở /admin/cam-nang. API ở `apps/api/src/modules/articles`. */
export const GUIDE_PATH = '/cam-nang';
/** Số bài mỗi lần tải ở trang danh sách (trang 1 dựng ở máy chủ, "Xem thêm" tải tiếp ở client). */
export const GUIDE_PAGE_SIZE = 12;

export const GUIDE_SEO = {
  path: GUIDE_PATH,
  title: 'Cẩm nang sống xanh',
  description: 'Cẩm nang Tubu Tree: mẹo dọn nhà, giặt giũ, chọn quà Tết và sống xanh mỗi ngày, kèm gợi ý món dùng được ngay.',
} as const;

/** Một thẻ bài (`ArticleListItem` của API). */
export interface ArticleSummary {
  slug: string;
  title: string;
  description: string;
  coverImage: string | null;
  coverAlt: string | null;
  publishedAt: string;
  updatedAt: string;
}

export interface ArticleDetail extends ArticleSummary {
  bodyHtml: string;
  products: ProductCard[];
  related: ArticleSummary[];
}

export interface ArticlePage {
  data: ArticleSummary[];
  meta: { page: number; limit: number; total: number };
}

export const articlePath = (slug: string): string => `${GUIDE_PATH}/${encodeURIComponent(slug)}`;

export const fetchArticlePage = (http: HttpClient, page: number, limit = GUIDE_PAGE_SIZE): Promise<ArticlePage> =>
  http.get<ArticlePage>('/articles', { query: { page: String(page), limit: String(limit) } });

export const fetchArticle = (http: HttpClient, slug: string): Promise<ArticleDetail> => http.get<ArticleDetail>(`/articles/${encodeURIComponent(slug)}`);

/** Thân trả về không phải mảng hay dòng thiếu slug thì bỏ (không đoán URL). */
export const articleSlugRows = (json: unknown): { slug: string; updatedAt?: string }[] =>
  Array.isArray(json)
    ? json.filter((r): r is { slug: string; updatedAt?: string } => typeof r === 'object' && r !== null && typeof (r as { slug?: unknown }).slug === 'string' && (r as { slug: string }).slug !== '')
    : [];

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

const HTTP_URL = /^https?:\/\//i;
const coverOf = (a: Pick<ArticleSummary, 'coverImage'>): string | null => (a.coverImage && HTTP_URL.test(a.coverImage) ? a.coverImage : null);
export { coverOf as articleCover };

/** Tiêu đề, mô tả, canonical, og (kiểu article, ảnh đại diện của bài, ngày đăng/sửa) của một bài. */
export function articleMetadata(a: ArticleSummary): Metadata {
  const path = articlePath(a.slug);
  const cover = coverOf(a);
  return {
    title: a.title,
    description: a.description,
    alternates: { canonical: path },
    openGraph: {
      ...ogBase,
      type: 'article',
      url: path,
      title: withBrand(a.title),
      description: a.description,
      publishedTime: a.publishedAt,
      modifiedTime: a.updatedAt,
      images: cover ? [{ url: cover, alt: a.coverAlt || a.title }] : [OG_IMAGE],
    },
  };
}

/** Vệt breadcrumb của bài: Trang chủ › Cẩm nang › tên bài (cùng chữ với phần hiển thị). */
export const articleCrumbs = (a: Pick<ArticleSummary, 'slug' | 'title'>) => [
  { name: fillCopy('browse.crumbHome'), href: '/' },
  { name: fillCopy('guide.title'), href: GUIDE_PATH },
  { name: a.title, href: articlePath(a.slug) },
];

/**
 * Article + BreadcrumbList (một `@graph`). Chỉ khai điều trang hiển thị: tiêu đề, mô tả, ảnh đại diện, ngày đăng và ngày sửa; tác giả và nhà xuất
 * bản là tổ chức Tubu Tree (cùng `@id` Organization với trang chủ nếu có, kèm tên để đọc được riêng).
 */
export function articleJsonLd(a: ArticleSummary): Record<string, unknown> {
  const url = `${SITE_URL}${articlePath(a.slug)}`;
  const cover = coverOf(a);
  const org = { '@type': 'Organization', '@id': `${SITE_URL}/#organization`, name: 'Tubu Tree', url: `${SITE_URL}/` };
  const { itemListElement } = breadcrumbJsonLd(articleCrumbs(a));
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        '@id': `${url}#article`,
        mainEntityOfPage: url,
        headline: a.title,
        description: a.description,
        ...(cover ? { image: [cover] } : {}),
        datePublished: a.publishedAt,
        dateModified: a.updatedAt,
        inLanguage: 'vi',
        author: org,
        publisher: org,
        isPartOf: { '@id': `${SITE_URL}/#website` },
      },
      { '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`, itemListElement },
    ],
  };
}
