import type { HttpClient } from '../http';
import type { CatalogSort, PageResponse, ProductCard } from './catalog';

export interface BrandCert {
  code: string;
  label: string;
  proofUrl: string | null;
}
export interface BrandPromotionView {
  id: string;
  title: string;
  subtitle: string | null;
  themeColor: string | null;
  couponCode: string | null;
  startAt: string;
  endAt: string;
}
export interface BrandProductView {
  id: string;
  name: string;
  slug: string;
  thumbnail: string | null;
  basePrice: number;
  salePrice: number | null;
  ratingAvg: number;
  reviewCount: number;
  sold?: number;
  soldRank?: number;
  inStock: boolean;
}
export interface DealerRewardView {
  id: string;
  type: 'TOUR' | 'GIFT' | 'OTHER';
  title: string;
  description: string | null;
  threshold: number;
  period: string;
}
export interface BrandView {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  coverUrl: string | null;
  tagline: string | null;
  story: string | null;
  storyImages: string[];
  origin: string | null;
  isVerified: boolean;
  followerCount: number;
  certifications: BrandCert[];
  promotions: BrandPromotionView[];
  /** Tổng sản phẩm công khai của nhãn (hiện "Tất cả (n)"); API cũ hoặc bản cache cũ không trả: nơi đọc phải xử lý `undefined`. */
  productCount?: number;
  /** Tối đa 30 món đầu, chỉ để client cũ chạy được: danh sách đầy đủ lấy bằng `fetchBrandProducts`. */
  products: BrandProductView[];
  dealerRewards: DealerRewardView[];
}
export type ShareToEarn =
  | { eligible: false }
  | { eligible: true; maxAffiliateRate: number; referralCode: string; brandSlug: string };

export const getPublicBrand = (http: HttpClient, slug: string) => http.get<BrandView>(`/brand/public/${slug}`);

export interface BrandProductsQuery {
  page?: number;
  limit?: number;
  sort?: CatalogSort;
}

/** Sản phẩm của nhãn, phân trang thật (cùng dạng thẻ với `GET /products`). */
export const fetchBrandProducts = (http: HttpClient, slug: string, query: BrandProductsQuery = {}) => {
  const params: Record<string, string | number> = {};
  if (query.page != null) params.page = query.page;
  if (query.limit != null) params.limit = query.limit;
  if (query.sort) params.sort = query.sort;
  return http.get<PageResponse<ProductCard>>(`/brand/public/${encodeURIComponent(slug)}/products`, { query: params });
};

export const getBrandShareToEarn = (http: HttpClient, slug: string) => http.get<ShareToEarn>(`/brand/${slug}/share-to-earn`);

export interface FollowState {
  following: boolean;
  followerCount: number;
}
export const getBrandFollowState = (http: HttpClient, slug: string) => http.get<FollowState>(`/brand/${slug}/follow-state`);
export const followBrand = (http: HttpClient, slug: string) => http.post<FollowState>(`/brand/${slug}/follow`);
export const unfollowBrand = (http: HttpClient, slug: string) => http.delete<FollowState>(`/brand/${slug}/follow`);

/** Đánh giá của nhãn (`GET /brand/public/:slug/reviews`, tubu-w141): chỉ dữ liệu thật của sản phẩm công khai của nhãn. API cũ chưa có thì 404 và khối ẩn. */
export interface BrandReviews {
  average: number;
  count: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
  items: {
    id: string;
    rating: number;
    comment: string;
    author: string;
    images: string[];
    createdAt: string;
    product: { name: string; slug: string };
    /** Thiếu với API cũ. */
    source?: string;
    sourceShopName?: string | null;
  }[];
}
// wave-preflight-ignore mock-api-fallback: khối đánh giá của nhãn tự ẩn khi lỗi hay 404 (API cũ), nên spec Playwright không mock vẫn xanh
export const getBrandReviews = (http: HttpClient, slug: string) => http.get<BrandReviews>(`/brand/public/${slug}/reviews`, { anonymous: true });
