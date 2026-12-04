import { returnsPromise } from '../returns-copy';
import { fillCopy } from '../shop-copy';

/**
 * Dải cam kết ở trang thanh toán (tubu-w384, TB-38) và dòng VAT. Mini App và web cùng gọi: chữ, thứ tự và điều kiện ẩn không lệch nhau. Không đụng cách tính tiền.
 * Cờ tắt (mặc định) → `null` và trang thanh toán không thêm gì vào DOM.
 */
export interface CheckoutTrustView {
  groupAria: string;
  items: { key: 'returns' | 'inspect' | 'hotline'; text: string }[];
}

export interface CheckoutTrustInput {
  /** `checkoutTrustStrip` của cấu hình công khai; chỉ `true` mới hiện. */
  enabled: unknown;
  /** `returns.window_days` của cấu hình công khai (cùng nguồn với chính sách đổi trả); 0 thì bỏ dòng đổi trả. */
  returnWindowDays: unknown;
  /** `support.hotline` của cấu hình công khai; trống thì bỏ dòng hotline. */
  hotline: unknown;
}

export function checkoutTrustStrip({ enabled, returnWindowDays, hotline }: CheckoutTrustInput): CheckoutTrustView | null {
  if (enabled !== true) return null;
  const items: CheckoutTrustView['items'] = [];
  const returns = returnsPromise(returnWindowDays);
  if (returns) items.push({ key: 'returns', text: returns });
  items.push({ key: 'inspect', text: fillCopy('checkout.trust.inspect') });
  const phone = typeof hotline === 'string' ? hotline.trim() : '';
  if (phone) items.push({ key: 'hotline', text: fillCopy('checkout.trust.hotline', { phone }) });
  return { groupAria: fillCopy('checkout.trust.groupAria'), items };
}

/**
 * Khoá `checkout.priceVatNote`: chữ dòng VAT/giá dưới tổng tiền. TRỐNG (mặc định) thì ẩn. Chủ chỉ điền sau khi kế toán xác nhận giá đã gồm VAT hay chưa; không đoán.
 * Nằm ngoài SHOP_COPY vì spec ở đó cấm chữ rỗng.
 */
export const CHECKOUT_PRICE_VAT_NOTE = '';

export function checkoutPriceVatNote(text: string = CHECKOUT_PRICE_VAT_NOTE): string | null {
  const t = text.trim();
  return t === '' ? null : t;
}
