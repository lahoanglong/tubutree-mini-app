import type { Metadata } from 'next';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import { fetchBrands, fetchCatalog, fetchCategories } from '@tubutree/app-core/api/catalog';
import { categoryTrail, findCategory, findCategoryBySlug, isEmptyCategory } from '@tubutree/app-core/browse/category-tree';
import { CATEGORY_ABOUT } from '@tubutree/app-core/commerce/category-intro-copy';
import { fillWebCopy } from '@tubutree/app-core/commerce/web-only-copy';
import { RELATED_ARTICLES_MAX } from '@/components/articles/related-articles';
import BrowseView, { type BrowseInitial } from '@/components/catalog/browse-view';
import { CategoryAbout } from '@/components/catalog/category-about';
import { fetchArticlePage } from '@/lib/articles';
import { browseText } from '@/lib/browse-text';
import { toSearchParams, type PageSearchParams } from '@/lib/catalog-filter';
import { isCategorySlug } from '@/lib/category-path';
import { createServerHttp } from '@/lib/core-http-server';
import { browseBreadcrumb, browseMetadata } from '@/lib/home-seo';
import { PAGE_WIDE } from '@/lib/page-frame';
import { jsonLdScript } from '@/lib/product-seo';
import { seoClaimOptions } from '@/lib/seo-claim';
import { serverOrderingPaused } from '@/lib/server-ordering-paused';
import { PAGE_LIMIT, browseUrl, categoryOnlyId, parseSearchState, serializeSearchState, toCatalogQuery } from '@/lib/search-state';
import { browseCollectionJsonLd, withBrowseSocial } from '@/lib/seo/browse-structured-data';

export const revalidate = 300;

interface CategoryPageProps {
  params: Promise<{ slug: string }>;
  searchParams: PageSearchParams;
}

/** Phần phụ (danh sách đầu, nhãn, bài viết): lỗi thì bỏ phần đó, trang vẫn dựng và BrowseView tự tải lại. */
const orUndefined = <T,>(p: Promise<T>): Promise<T | undefined> => p.catch(() => undefined);

export async function generateMetadata({ params }: CategoryPageProps): Promise<Metadata> {
  const { slug } = await params;
  // Lỗi API để nổi lên: nuốt lỗi thì trang thật trả 200 thiếu canonical và rớt khỏi chỉ mục.
  const [categories, claim, orderingPaused] = await Promise.all([fetchCategories(createServerHttp()), seoClaimOptions(), serverOrderingPaused(revalidate)]);
  const node = findCategoryBySlug(categories, slug);
  if (!node || isEmptyCategory(node)) return { robots: { index: false, follow: true } };
  return withBrowseSocial(browseMetadata({ category: node }, true, { ...claim, orderingPaused }));
}

/**
 * Trang một danh mục, dựng ở máy chủ. Cùng màn, bộ lọc và dữ liệu với `/san-pham`; chỉ trạng thái "một danh mục, không lọc" ở địa chỉ này, thêm bộ
 * lọc hay sang trang 2 thì về `/san-pham?category=<id>&…` (noindex).
 */
export default async function CategoryPage({ params, searchParams }: CategoryPageProps) {
  const { slug } = await params;
  const query = toSearchParams(await searchParams);
  const http = createServerHttp();
  const categories = await fetchCategories(http);
  const node = findCategoryBySlug(categories, slug);
  if (!node) {
    // Banner cũ lưu id danh mục thay cho slug.
    const byId = findCategory(categories, slug);
    if (!byId || !isCategorySlug(byId.slug)) notFound();
    query.set('category', byId.id);
    permanentRedirect(browseUrl(query, () => byId.slug));
  }

  // Slug quyết định danh mục: `?category=` khác trên cùng địa chỉ bị thay.
  query.delete('category');
  // Chuyển tạm (307), không 308: có món trở lại thì địa chỉ này mở lại như cũ.
  if (isEmptyCategory(node)) {
    query.delete('page');
    redirect(browseUrl(query));
  }
  query.set('category', node.id);
  const stateParams = new URLSearchParams(query);
  // `focus` chỉ mở ô tìm một lần (BrowseView tự gỡ), không phải bộ lọc.
  stateParams.delete('focus');
  if (!categoryOnlyId(stateParams)) redirect(browseUrl(query));

  const state = parseSearchState(stateParams);
  const about = CATEGORY_ABOUT[node.slug];
  const [catalog, brands, claim, articles, orderingPaused] = await Promise.all([
    orUndefined(fetchCatalog(http, toCatalogQuery(state, 1, PAGE_LIMIT))),
    orUndefined(fetchBrands(http)),
    seoClaimOptions(),
    about ? orUndefined(fetchArticlePage(http, { page: 1, limit: RELATED_ARTICLES_MAX, topic: about.guideTopic })) : undefined,
    serverOrderingPaused(revalidate),
  ]);
  const initial: BrowseInitial | null = catalog ? { urlKey: serializeSearchState(state).toString(), page: catalog, startPage: 1 } : null;
  const crumbs = browseBreadcrumb({ home: fillWebCopy('browse.crumbHome'), browse: browseText.title, category: categoryTrail(categories, node.id) });
  const collection = browseCollectionJsonLd(browseMetadata({ category: node }, true, { ...claim, orderingPaused }), crumbs, catalog?.data ?? []);
  return (
    <main className={`${PAGE_WIDE} md:py-8`}>
      <BrowseView
        initial={initial}
        brands={brands}
        categories={categories}
        category={{ id: node.id, slug: node.slug }}
        about={about ? <CategoryAbout name={node.name} intro={about.intro} articles={articles?.data} /> : undefined}
      />
      {collection && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(collection) }} />}
    </main>
  );
}
