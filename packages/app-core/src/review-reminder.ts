import type { ReviewReminderCard, ReviewReminderResponse } from '@tubutree/shared-types';
import type { HttpClient } from './http';
import { joinVariationLine, variationLabel } from './variation-label';

/**
 * Thẻ "Đánh giá món đã mua" ở đầu hộp thông báo (web `/tai-khoan/thong-bao`, Mini `pages/notifications.tsx`). Máy chủ tính tại chỗ từ đơn đã giao
 * đủ 3 ngày (cờ `reviews.reminder_card_enabled`); không gửi tin ra ngoài app. Cờ tắt, API cũ chưa có đường này, hay lỗi mạng: không có thẻ.
 */
export const REVIEW_REMINDER_KEY = ['review-reminder'] as const;

export const REVIEW_REMINDER_COPY = {
  title: 'Đánh giá món đã mua',
  /** Dòng phụ: số món chưa đánh giá của đơn (cả món không nêu tên). */
  sub: (total: number, code: string): string => `${total} món của đơn ${code} chưa có đánh giá. Chọn một món để viết đánh giá nhé.`,
  more: (n: number): string => `và ${n} món khác trong đơn`,
  /** Tên đọc của dòng một món: bắt đầu bằng đúng chữ nhìn thấy `Tên món · Biến thể` (WCAG 2.5.3), rồi nói việc chạm làm. */
  cta: (name: string, variation?: string | null): string => `${joinVariationLine(name, variationLabel(variation, 1, name))}, viết đánh giá`,
} as const;

/** Số món chưa đánh giá của đơn trên thẻ (món nêu tên cộng phần gộp). */
export const reviewReminderTotal = (card: ReviewReminderCard): number => card.items.length + card.more;

/** `GET /me/review-reminder`; API cũ (404), lỗi mạng hay thân lạ thì coi như không có thẻ. */
export async function fetchReviewReminder(http: HttpClient): Promise<ReviewReminderCard | null> {
  try {
    const r = await http.get<ReviewReminderResponse | null>('/me/review-reminder');
    const card = r?.card;
    return card && Array.isArray(card.items) && card.items.length > 0 ? card : null;
  } catch {
    return null;
  }
}

export const reviewReminderQuery = (http: HttpClient) => ({
  queryKey: REVIEW_REMINDER_KEY,
  queryFn: () => fetchReviewReminder(http),
  staleTime: 60_000,
});
