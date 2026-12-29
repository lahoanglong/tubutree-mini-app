import { describe, expect, it } from 'vitest';
import type { ReviewReminderCard } from '@tubutree/shared-types';
import { fakeHttp } from './api/fake-http';
import { REVIEW_REMINDER_COPY, REVIEW_REMINDER_KEY, fetchReviewReminder, reviewReminderQuery, reviewReminderTotal } from './review-reminder';

const CARD: ReviewReminderCard = {
  orderId: 'o1',
  orderCode: 'TB2345',
  deliveredAt: '2026-12-01T03:00:00.000Z',
  items: [{ productId: 'p1', slug: 'nuoc-rua-chen', name: 'Nước rửa chén', variationName: '500ml', thumbnail: null }],
  more: 2,
};

describe('nhắc đánh giá: phân loại đặt bằng tên món', () => {
  it('tên đọc không lặp', () => {
    expect(REVIEW_REMINDER_COPY.cta('Hoa ly trắng', 'Hoa ly trắng')).toBe('Hoa ly trắng, viết đánh giá');
  });
});

describe('review-reminder (thẻ nhắc đánh giá trong hộp thông báo)', () => {
  it('đọc GET /me/review-reminder và trả thẻ', async () => {
    const { http, calls } = fakeHttp(() => ({ card: CARD }));
    expect(await fetchReviewReminder(http)).toEqual(CARD);
    expect(calls.map((c) => [c.method, c.path])).toEqual([['get', '/me/review-reminder']]);
  });

  it('cờ tắt (card null), thân rỗng hoặc lạ, thẻ không có món: không có thẻ', async () => {
    expect(await fetchReviewReminder(fakeHttp(() => ({ card: null })).http)).toBeNull();
    expect(await fetchReviewReminder(fakeHttp(() => null).http)).toBeNull();
    expect(await fetchReviewReminder(fakeHttp(() => ({})).http)).toBeNull();
    expect(await fetchReviewReminder(fakeHttp(() => ({ card: { ...CARD, items: [] } })).http)).toBeNull();
    expect(await fetchReviewReminder(fakeHttp(() => ({ card: { ...CARD, items: 'x' } })).http)).toBeNull();
  });

  it('API cũ (404) hay lỗi mạng: không có thẻ, không ném lỗi ra trang thông báo', async () => {
    const boom = fakeHttp(() => {
      throw new Error('404');
    }).http;
    expect(await fetchReviewReminder(boom)).toBeNull();
  });

  it('khoá query riêng, không đụng ["notifications"]; tổng món gồm cả phần gộp; chữ dòng phụ nêu mã đơn', () => {
    expect(REVIEW_REMINDER_KEY).toEqual(['review-reminder']);
    expect(reviewReminderQuery(fakeHttp().http).queryKey).toEqual(['review-reminder']);
    expect(reviewReminderTotal(CARD)).toBe(3);
    expect(REVIEW_REMINDER_COPY.sub(3, 'TB2345')).toBe('3 món của đơn TB2345 chưa có đánh giá. Chọn một món để viết đánh giá nhé.');
    expect(REVIEW_REMINDER_COPY.more(2)).toBe('và 2 món khác trong đơn');
  });

  it('tên đọc của dòng một món bắt đầu bằng chữ nhìn thấy `Tên món · Biến thể` (WCAG 2.5.3), biến thể rỗng thì chỉ tên món', () => {
    expect(REVIEW_REMINDER_COPY.cta('Nước rửa chén', '500ml')).toBe('Nước rửa chén · 500ml, viết đánh giá');
    expect(REVIEW_REMINDER_COPY.cta('Dầu gội', '')).toBe('Dầu gội, viết đánh giá');
    expect(REVIEW_REMINDER_COPY.cta('Dầu gội', null)).toBe('Dầu gội, viết đánh giá');
    expect(REVIEW_REMINDER_COPY.cta('Dầu gội')).toBe('Dầu gội, viết đánh giá');
  });
});
