import type { BrandReviews } from './api/brand';

/** Số đánh giá hiện ở khối (API trả tối đa 6, khối chỉ vẽ ngần này để trang nhãn không dài). */
export const BRAND_REVIEWS_VISIBLE = 3;

/** "4,8" kiểu Việt Nam: một chữ số thập phân, dấu phẩy. */
export function brandRatingText(average: number): string {
  return (Math.round(average * 10) / 10).toFixed(1).replace('.', ',');
}

export const BRAND_REVIEWS_COPY = {
  title: (brandName: string) => `Khách nói gì về ${brandName}`,
  summary: (average: number, count: number) => `${brandRatingText(average)} trên 5 sao · ${count.toLocaleString('vi-VN')} đánh giá`,
  forProduct: (name: string) => `Về: ${name}`,
  stars: (n: number) => `${n} trên 5 sao`,
} as const;

/**
 * Khối có hiện không: phải có đánh giá thật (đếm > 0) VÀ ít nhất một nhận xét để đọc. Không đủ thì ẩn hẳn, không giữ chỗ, không "chưa có đánh giá"
 * (không bịa và không phô khoảng trống). Trả danh sách đã cắt.
 */
export function brandReviewsView(data: BrandReviews | null | undefined): { reviews: BrandReviews['items']; average: number; count: number } | null {
  if (!data || !(data.count > 0) || !Array.isArray(data.items) || data.items.length === 0) return null;
  return { reviews: data.items.slice(0, BRAND_REVIEWS_VISIBLE), average: data.average, count: data.count };
}
