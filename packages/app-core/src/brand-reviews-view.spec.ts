import { describe, expect, it } from 'vitest';
import { BRAND_REVIEWS_COPY, BRAND_REVIEWS_VISIBLE, brandRatingText, brandReviewsView } from './brand-reviews-view';
import type { BrandReviews } from './api/brand';

const item = (i: number) => ({ id: `r${i}`, rating: 5, comment: `Nhận xét ${i}`, author: 'Khách A', images: [], createdAt: '2026-12-01T00:00:00Z', product: { name: 'Nước rửa chén', slug: 'nuoc-rua-chen' } });
const data = (over: Partial<BrandReviews> = {}): BrandReviews => ({ average: 4.76, count: 1234, distribution: { 5: 1000, 4: 200, 3: 20, 2: 10, 1: 4 }, items: [item(1), item(2), item(3), item(4), item(5)], ...over });

describe('brandReviewsView (tubu-w141)', () => {
  it('có đánh giá thật và nhận xét: cắt còn BRAND_REVIEWS_VISIBLE, giữ điểm và số đếm', () => {
    const v = brandReviewsView(data())!;
    expect(v.reviews).toHaveLength(BRAND_REVIEWS_VISIBLE);
    expect(v).toMatchObject({ average: 4.76, count: 1234 });
  });
  it('không có dữ liệu, đếm 0, hay không nhận xét nào: ẩn hẳn (không bịa, không "chưa có đánh giá")', () => {
    for (const d of [null, undefined, data({ count: 0 }), data({ items: [] }), data({ count: Number.NaN })]) expect(brandReviewsView(d)).toBeNull();
  });
});

describe('chữ', () => {
  it('điểm kiểu Việt Nam, số đếm nhóm nghìn', () => {
    expect(brandRatingText(4.76)).toBe('4,8');
    expect(brandRatingText(5)).toBe('5,0');
    expect(BRAND_REVIEWS_COPY.summary(4.76, 1234)).toBe('4,8 trên 5 sao · 1.234 đánh giá');
    expect(BRAND_REVIEWS_COPY.title('Fuwa3e')).toBe('Khách nói gì về Fuwa3e');
  });
});
