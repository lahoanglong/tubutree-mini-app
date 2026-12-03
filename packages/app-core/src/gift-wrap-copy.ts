import { GIFT_WRAP_MESSAGE_MAX } from '@tubutree/shared-types';

/**
 * Chữ của ô "Gói quà + thiệp" ở thanh toán (cờ `checkout.gift_wrap_enabled`), dùng chung web và Mini App. Miễn phí nên không có số tiền nào ở đây:
 * khi chủ đặt phí gói quà, phí đi qua báo giá của máy chủ chứ không nằm trong chữ này.
 */
export const GIFT_WRAP_COPY = {
  toggle: 'Gói quà + thiệp lời chúc',
  hint: 'Miễn phí. Tubu gói quà và kèm thiệp ghi lời chúc, cho hàng Tubu giao.',
  messageLabel: 'Lời chúc trên thiệp (không bắt buộc)',
  messagePlaceholder: 'Ví dụ: Chúc cả nhà năm mới an khang.',
  max: GIFT_WRAP_MESSAGE_MAX,
} as const;

/** `giftWrap` gửi kèm đơn: tắt thì không gửi; bật mà lời chúc trống là gói quà không thiệp. */
export function giftWrapBody(on: boolean, message: string): { giftWrap?: { message?: string } } {
  if (!on) return {};
  const m = message.trim();
  return { giftWrap: m ? { message: m } : {} };
}
