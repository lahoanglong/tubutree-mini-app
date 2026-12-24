import type { Metadata } from 'next';
import { ARTICLE_PAGE_SIZE, articleCoverUrl, type ArticleDetail, type ArticleSummary, type ArticleTopicSummary } from '@tubutree/app-core/api/articles';
import type { HttpClient } from '@tubutree/app-core/http';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { ogBase, OG_IMAGE, withBrand } from './og';
import { articleReadingMinutes, articleWordCount } from './article-reader';
import { breadcrumbJsonLd } from './product-seo';
import { SITE_URL } from './site';

/** Mục "Cẩm nang" (chỉ web): bài SEO mới viết trên tubutree.com, admin soạn ở /admin/cam-nang. API ở `apps/api/src/modules/articles`. */
export const GUIDE_PATH = '/cam-nang';
/** Số bài mỗi lần tải ở trang danh sách (trang 1 dựng ở máy chủ, "Xem thêm" tải tiếp ở client). */
export const GUIDE_PAGE_SIZE = ARTICLE_PAGE_SIZE;

export const GUIDE_SEO = {
  path: GUIDE_PATH,
  title: 'Cẩm nang sống xanh',
  description: 'Cẩm nang Tubu Tree: mẹo dọn nhà, giặt giũ, chọn quà Tết và sống xanh mỗi ngày, kèm gợi ý món dùng được ngay.',
} as const;

/** Trang bài ở web biết vẽ thẻ địa điểm nên xin bài còn thẻ kèm `places` (`?places=cards`). Mini App gọi `fetchArticle` của app-core và nhận thẻ đã thành chữ. API cũ bỏ qua tham số này. */
export const fetchArticle = (http: HttpClient, slug: string): Promise<ArticleDetail> =>
  http.get<ArticleDetail>(`/articles/${encodeURIComponent(slug)}`, { query: { places: 'cards' }, anonymous: true });

export {
  fetchArticlePage,
  fetchArticleTopic,
  fetchArticleTopics,
  fetchArticlesForProduct,
  hasMoreArticles,
  mergeArticlePages,
} from '@tubutree/app-core/api/articles';
export type {
  ArticleDetail,
  ArticleFaq,
  ArticlePage,
  ArticleSource,
  ArticleSummary,
  ArticleTopicSummary,
} from '@tubutree/app-core/api/articles';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';

export const articlePath = (slug: string): string => `${GUIDE_PATH}/${encodeURIComponent(slug)}`;
/** Trang trụ cột của một chủ đề; `chu-de` không thể trùng slug bài (API giữ chỗ `topics`, và slug bài không có dấu "/"). */
export const topicPath = (slug: string): string => `${GUIDE_PATH}/chu-de/${encodeURIComponent(slug)}`;

/** Thân trả về không phải mảng hay dòng thiếu slug thì bỏ (không đoán URL). */
export const articleSlugRows = (json: unknown): { slug: string; updatedAt?: string }[] =>
  Array.isArray(json)
    ? json.filter((r): r is { slug: string; updatedAt?: string } => typeof r === 'object' && r !== null && typeof (r as { slug?: unknown }).slug === 'string' && (r as { slug: string }).slug !== '')
    : [];

/** Chủ đề trong `GET /articles/topics` đủ để vào sitemap: có slug và ít nhất một bài đã đăng (trang chủ đề rỗng là trang mỏng, không nộp). */
export const articleTopicRows = (json: unknown): { slug: string }[] =>
  Array.isArray(json)
    ? json.filter(
        (r): r is { slug: string; articleCount: number } =>
          typeof r === 'object' && r !== null && typeof (r as { slug?: unknown }).slug === 'string' && (r as { slug: string }).slug !== '' && Number((r as { articleCount?: unknown }).articleCount) > 0,
      )
    : [];

export { articleCoverUrl as articleCover };
const coverOf = articleCoverUrl;

/** Tiêu đề, mô tả, canonical, og (kiểu article, ảnh đại diện của bài, ngày đăng/sửa) của một bài. */
export function articleMetadata(a: ArticleSummary): Metadata {
  const path = articlePath(a.slug);
  const cover = coverOf(a);
  return {
    title: a.title,
    description: a.description,
    // Noindex kèm canonical là hai tín hiệu trái nhau: bài ẩn khỏi Google chỉ khai noindex, như trang chủ đề rỗng.
    ...(a.noindex ? { robots: { index: false, follow: true } } : { alternates: { canonical: path } }),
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

/** Vệt breadcrumb của bài: Trang chủ › Cẩm nang › chủ đề (nếu có) › tên bài (cùng chữ với phần hiển thị). */
export const articleCrumbs = (a: Pick<ArticleSummary, 'slug' | 'title' | 'topic'>) => [
  { name: fillWebCopy('browse.crumbHome'), href: '/' },
  { name: fillCopy('guide.title'), href: GUIDE_PATH },
  ...(a.topic ? [{ name: a.topic.name, href: topicPath(a.topic.slug) }] : []),
  { name: a.title, href: articlePath(a.slug) },
];

/**
 * Article + BreadcrumbList (một `@graph`). Chỉ khai điều trang hiển thị: tiêu đề, mô tả, ảnh đại diện, ngày đăng và ngày sửa. Nhà xuất bản là tổ chức
 * Tubu Tree (cùng `@id` Organization với trang chủ nếu có, kèm tên để đọc được riêng); tác giả là chuyên gia khi bài ghi tên họ ở phần người viết,
 * không thì cũng là tổ chức ("Biên tập Tubu Tree").
 */
export function articleJsonLd(a: ArticleSummary & Pick<Partial<ArticleDetail>, 'expertName' | 'expertTitle' | 'bodyHtml'>): Record<string, unknown> {
  const url = `${SITE_URL}${articlePath(a.slug)}`;
  const cover = coverOf(a);
  const org = { '@type': 'Organization', '@id': `${SITE_URL}/#organization`, name: 'Tubu Tree', url: `${SITE_URL}/` };
  const author = a.expertName ? { '@type': 'Person', name: a.expertName, ...(a.expertTitle ? { jobTitle: a.expertTitle } : {}) } : org;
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
        ...(a.topic ? { articleSection: a.topic.name } : {}),
        ...(a.bodyHtml ? { wordCount: articleWordCount(a.bodyHtml), timeRequired: `PT${articleReadingMinutes(a.bodyHtml)}M` } : {}),
        author,
        publisher: org,
        isPartOf: { '@id': `${SITE_URL}/#website` },
      },
      { '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`, itemListElement },
    ],
  };
}

const META_DESC_MAX = 155;

/** Đoạn mở của chủ đề (tới 600 ký tự) cắt cho gọn như mô tả Google hiển thị: ở ranh giới từ, thêm "…". */
const clip = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '')}…`;
};

/**
 * Metadata của trang chủ đề. Chủ đề chưa có bài đã đăng thì noindex (trang mỏng) và không khai canonical, như trang bài không tìm thấy;
 * sitemap cũng không nộp chủ đề rỗng (`articleTopicRows`).
 */
export function topicMetadata(t: ArticleTopicSummary): Metadata {
  const title = `${fillCopy('guide.title')}: ${t.name}`;
  if (t.articleCount === 0) return { title, robots: { index: false, follow: true } };
  const path = topicPath(t.slug);
  const description = clip(t.intro, META_DESC_MAX);
  const cover = articleCoverUrl(t);
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { ...ogBase, url: path, title: withBrand(title), description, images: cover ? [{ url: cover, alt: t.name }] : [OG_IMAGE] },
  };
}

/** Trang chủ đề trong vệt breadcrumb: Trang chủ › Cẩm nang › tên chủ đề. */
export const topicCrumbs = (t: Pick<ArticleTopicSummary, 'slug' | 'name'>) => [
  { name: fillWebCopy('browse.crumbHome'), href: '/' },
  { name: fillCopy('guide.title'), href: GUIDE_PATH },
  { name: t.name, href: topicPath(t.slug) },
];

type ListedArticle = Pick<ArticleSummary, 'slug' | 'title' | 'noindex'>;

/**
 * CollectionPage + BreadcrumbList (một `@graph`) của trang chủ đề. Danh sách bài khai đúng các bài trang đầu đang hiện (cùng mảng vẽ lưới), mỗi bài một URL;
 * bài ẩn khỏi Google vẫn hiện trong lưới nhưng không khai ở đây.
 */
export function topicJsonLd(t: ArticleTopicSummary, listed: readonly ListedArticle[]): Record<string, unknown> {
  const articles = listed.filter((a) => !a.noindex);
  const url = `${SITE_URL}${topicPath(t.slug)}`;
  const { itemListElement } = breadcrumbJsonLd(topicCrumbs(t));
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${url}#webpage`,
        url,
        name: t.name,
        description: clip(t.intro, META_DESC_MAX),
        inLanguage: 'vi',
        isPartOf: { '@id': `${SITE_URL}/#website` },
        breadcrumb: { '@id': `${url}#breadcrumb` },
        ...(articles.length > 0
          ? {
              mainEntity: {
                '@type': 'ItemList',
                itemListElement: articles.map((a, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE_URL}${articlePath(a.slug)}`, name: a.title })),
              },
            }
          : {}),
      },
      { '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`, itemListElement },
    ],
  };
}

/**
 * JSON-LD của trang Cẩm nang `/cam-nang`: CollectionPage + BreadcrumbList (một `@graph`), cùng khuôn với trang chủ đề (`topicJsonLd`). Danh sách bài khai đúng các bài trang đầu đang hiện
 * (cùng mảng vẽ lưới, trừ bài ẩn khỏi Google), mỗi bài một URL tuyệt đối. Chưa có bài nào thì không khai `mainEntity` (không khai ItemList rỗng).
 */
export function guideListJsonLd(listed: readonly ListedArticle[]): Record<string, unknown> {
  const articles = listed.filter((a) => !a.noindex);
  const url = `${SITE_URL}${GUIDE_SEO.path}`;
  const { itemListElement } = breadcrumbJsonLd([{ name: fillWebCopy('browse.crumbHome'), href: '/' }, { name: GUIDE_SEO.title, href: GUIDE_SEO.path }]);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': `${url}#webpage`,
        url,
        name: GUIDE_SEO.title,
        description: GUIDE_SEO.description,
        inLanguage: 'vi',
        isPartOf: { '@id': `${SITE_URL}/#website` },
        breadcrumb: { '@id': `${url}#breadcrumb` },
        ...(articles.length > 0
          ? {
              mainEntity: {
                '@type': 'ItemList',
                numberOfItems: articles.length,
                itemListOrder: 'https://schema.org/ItemListOrderDescending',
                itemListElement: articles.map((a, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE_URL}${articlePath(a.slug)}`, name: a.title })),
              },
            }
          : {}),
      },
      { '@type': 'BreadcrumbList', '@id': `${url}#breadcrumb`, itemListElement },
    ],
  };
}

