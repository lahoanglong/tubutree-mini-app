import type { HttpClient } from '../http';
import { getBrandFollowState, getBrandReviews, getBrandShareToEarn, getPublicBrand } from '../api/brand';

export const publicBrandQuery = (http: HttpClient, slug: string) => ({
  queryKey: ['public-brand', slug] as const,
  queryFn: () => getPublicBrand(http, slug),
});
export const brandFollowQuery = (http: HttpClient, slug: string) => ({
  queryKey: ['brand-follow', slug] as const,
  queryFn: () => getBrandFollowState(http, slug),
});
export const brandShareToEarnQuery = (http: HttpClient, slug: string) => ({
  queryKey: ['brand-ste', slug] as const,
  queryFn: () => getBrandShareToEarn(http, slug),
});

/** Đánh giá của nhãn: tải sau khi trang vẽ; lỗi/404 thì khối ẩn (không thử lại). */
export const brandReviewsQuery = (http: HttpClient, slug: string) => ({
  queryKey: ['brand-reviews', slug] as const,
  queryFn: () => getBrandReviews(http, slug),
});
