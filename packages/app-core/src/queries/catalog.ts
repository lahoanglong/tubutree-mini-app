import type { HttpClient } from '../http';
import {
  fetchBoughtTogether,
  fetchBrands,
  fetchCatalog,
  fetchCategories,
  fetchForYou,
  fetchProduct,
  fetchProductFacets,
  fetchProducts,
  fetchProductsBySlugs,
  fetchRelated,
  suggestProducts,
  suggestProductsMeta,
  type CatalogQuery,
} from '../api/catalog';

const SUGGESTED_LIMIT = 4;

export const productQuery = (http: HttpClient, slug: string) => ({
  queryKey: ['product', slug] as const,
  queryFn: () => fetchProduct(http, slug),
});
export const relatedQuery = (http: HttpClient, slug: string) => ({
  queryKey: ['related', slug] as const,
  queryFn: () => fetchRelated(http, slug),
});
export const boughtTogetherQuery = (http: HttpClient, slug: string) => ({
  queryKey: ['bought-together', slug] as const,
  queryFn: () => fetchBoughtTogether(http, slug),
});
export const brandsQuery = (http: HttpClient) => ({ queryKey: ['brands'] as const, queryFn: () => fetchBrands(http) });
export const productFacetsQuery = (http: HttpClient) => ({ queryKey: ['product-facets'] as const, queryFn: () => fetchProductFacets(http) });
export const categoriesQuery = (http: HttpClient) => ({ queryKey: ['categories'] as const, queryFn: () => fetchCategories(http) });
export const forYouQuery = (http: HttpClient) => ({ queryKey: ['for-you'] as const, queryFn: () => fetchForYou(http) });
/** Ô gợi ý tìm kiếm chung; ô chọn sản phẩm của cộng đồng và của CTV dùng khoá riêng (`suggest`, `ctv-suggest`) cùng queryFn này. */
export const suggestQuery = (http: HttpClient, term: string) => ({
  queryKey: ['search-suggest', term] as const,
  queryFn: () => suggestProducts(http, term),
});
/** Ô gợi ý khi gõ ở trang Danh mục: cùng khoá với hộp gợi ý ở thanh đầu web (cùng dạng `SuggestMeta`), nên gõ ở một nơi thì nơi kia dùng lại được. */
export const suggestMetaQuery = (http: HttpClient, term: string) => ({
  queryKey: ['search-suggest-meta', term] as const,
  queryFn: () => suggestProductsMeta(http, term),
});
export const recentlyViewedQuery = (http: HttpClient, slugs: string[]) => ({
  queryKey: ['recently-viewed-products', slugs.join(',')] as const,
  queryFn: () => fetchProductsBySlugs(http, slugs),
});
/** `countKey` là chuỗi bộ lọc đã debounce; số đếm luôn suy ra từ chính khoá. */
export const catalogCountQuery = (http: HttpClient, countKey: string, query: CatalogQuery) => ({
  queryKey: ['products', 'count', countKey] as const,
  queryFn: () => fetchCatalog(http, query),
});
export const suggestedRailQuery = (http: HttpClient) => ({
  queryKey: ['products', 'suggested-rail'] as const,
  queryFn: () => fetchProducts(http, { limit: SUGGESTED_LIMIT, sort: 'best_seller' }),
});
/** Trang Duyệt: dùng với useInfiniteQuery (initialPageParam 1); `urlKey` là chuỗi bộ lọc trên URL, `query` dựng truy vấn từ số trang. */
export const browseQuery = (http: HttpClient, urlKey: string, query: (page: number) => CatalogQuery) => ({
  queryKey: ['products', 'browse', urlKey] as const,
  queryFn: ({ pageParam }: { pageParam: number }) => fetchCatalog(http, query(pageParam)),
});
