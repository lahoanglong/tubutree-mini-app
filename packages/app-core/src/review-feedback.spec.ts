import { describe, expect, it } from 'vitest';
import { REVIEW_SORT_OPTIONS, asReviewSort, reviewSortOptions } from './commerce/review-filter';
import { reviewFilterQuery } from './commerce/review-query';
import { helpfulCountLabel, helpfulErrorKey, helpfulProbeIds, helpfulState, toggledHelpful } from './review-feedback';
import { fillCopy } from './shop-copy';

describe('ô Sắp xếp có mục "Hữu ích nhất" chỉ khi máy chủ bật cờ', () => {
  it('cờ tắt hoặc API cũ (undefined): không có mục "Hữu ích nhất"', () => {
    for (const v of [undefined, false]) expect(reviewSortOptions(v)).toBe(REVIEW_SORT_OPTIONS);
    expect(REVIEW_SORT_OPTIONS.map((o) => o.key)).toEqual(['top', 'newest', 'rating_desc', 'rating_asc']);
  });
  it('cờ bật: "Hữu ích nhất" đứng ngay sau "Mới nhất"', () => {
    expect(reviewSortOptions(true).map((o) => o.key)).toEqual(['top', 'newest', 'helpful', 'rating_desc', 'rating_asc']);
    expect(reviewSortOptions(true)[2]!.label).toBe('Hữu ích nhất');
  });
  it('asReviewSort nhận helpful; gửi sort=helpful chỉ khi khác mặc định', () => {
    expect(asReviewSort('helpful')).toBe('helpful');
    expect(asReviewSort('lạ')).toBe('top');
    expect(asReviewSort('newest')).toBe('newest');
    expect(reviewFilterQuery('all', null, 'helpful')).toBe('?sort=helpful');
    expect(reviewFilterQuery('all')).toBe('');
  });
});

describe('trạng thái nút Hữu ích', () => {
  const r = { id: 'a', helpfulCount: 4 };
  it('lấy trạng thái máy chủ; thay đổi lạc quan ghi đè', () => {
    expect(helpfulState(r, new Set(), {})).toEqual({ on: false, count: 4 });
    expect(helpfulState(r, new Set(['a']), {})).toEqual({ on: true, count: 4 });
    expect(helpfulState(r, new Set(['a']), { a: { on: false, count: 3 } })).toEqual({ on: false, count: 3 });
    expect(helpfulState({ id: 'x' }, new Set(), {})).toEqual({ on: false, count: 0 });
  });
  it('bật +1, tắt -1 không xuống dưới 0', () => {
    expect(toggledHelpful({ on: false, count: 4 })).toEqual({ on: true, count: 5 });
    expect(toggledHelpful({ on: true, count: 5 })).toEqual({ on: false, count: 4 });
    expect(toggledHelpful({ on: true, count: 0 })).toEqual({ on: false, count: 0 });
  });
  it('số lượt ẩn khi 0; lỗi 429 có câu riêng', () => {
    expect(helpfulCountLabel(0)).toBe('');
    expect(helpfulCountLabel(12)).toBe('12');
    expect(helpfulErrorKey(429)).toBe('review.helpfulRate');
    expect(helpfulErrorKey(500)).toBe('review.helpfulError');
    expect(helpfulErrorKey(undefined)).toBe('review.helpfulError');
    expect(fillCopy('review.helpfulRate')).toBe('Bạn bấm nhanh quá, đợi một chút nhé.');
    expect(fillCopy('review.helpfulOthers', { n: 3 })).toBe('3 người thấy hữu ích');
    expect(fillCopy('review.replyTitle', { author: 'Tubu Tree' })).toBe('Phản hồi từ Tubu Tree');
  });
  it('id hỏi "tôi đã bấm" loại trùng (đánh giá nhanh và danh sách chung một dòng)', () => {
    const dup = [{ id: 'a', helpfulCount: 1 }, { id: 'a', helpfulCount: 1 }, { id: 'b', helpfulCount: 2 }];
    expect(helpfulProbeIds(dup, new Set())).toEqual(['a', 'b']);
    const many = [...Array.from({ length: 3 }, (_, i) => ({ id: `r${i}`, helpfulCount: 1 })), ...Array.from({ length: 150 }, (_, i) => ({ id: `r${i}`, helpfulCount: 1 }))];
    expect(helpfulProbeIds(many, new Set())).toHaveLength(100);
  });
  it('id hỏi "tôi đã bấm": chỉ dòng có số lượt (cờ bật), bỏ đánh giá của chính khách, tối đa 100', () => {
    const items = [{ id: 'a', helpfulCount: 1 }, { id: 'b' }, { id: 'c', helpfulCount: 0 }, { id: 'own', helpfulCount: 2 }];
    expect(helpfulProbeIds(items, new Set(['own']))).toEqual(['a', 'c']);
    expect(helpfulProbeIds(Array.from({ length: 150 }, (_, i) => ({ id: `r${i}`, helpfulCount: 1 })), new Set())).toHaveLength(100);
    expect(helpfulProbeIds(items.map(({ id }) => ({ id })), new Set())).toEqual([]);
  });
});
