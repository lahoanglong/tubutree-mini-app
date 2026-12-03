import type { CartWaitingCard, CartWaitingResponse } from '@tubutree/shared-types';
import type { HttpClient } from './http';

/**
 * Thẻ "Giỏ hàng đang chờ bạn" ở đầu hộp thông báo (web `/tai-khoan/thong-bao`, Mini `pages/notifications.tsx`). Máy chủ tính tại chỗ từ giỏ của chính khách
 * (cờ `cart.waiting_card_enabled`); không gửi tin ra ngoài app. Cờ tắt, API cũ chưa có đường này, hay lỗi mạng: không có thẻ.
 */
export const CART_WAITING_KEY = ['cart-waiting'] as const;

export const CART_WAITING_COPY = {
  title: 'Giỏ hàng đang chờ bạn',
  /** Dòng phụ: số món, kèm tên vài món đầu khi có. */
  sub: (card: Pick<CartWaitingCard, 'itemCount' | 'names'>): string => {
    const rest = card.itemCount - card.names.length;
    const named = card.names.length > 0 ? `${card.names.join(', ')}${rest > 0 ? ` và ${rest} món khác` : ''}` : '';
    return named ? `Giỏ còn ${card.itemCount} món: ${named}.` : `Giỏ còn ${card.itemCount} món.`;
  },
  cta: 'Xem giỏ hàng',
} as const;

/** `GET /cart/waiting`; API cũ (404), lỗi mạng hay thân lạ thì coi như không có thẻ. */
export async function fetchCartWaiting(http: HttpClient): Promise<CartWaitingCard | null> {
  try {
    const r = await http.get<CartWaitingResponse | null>('/cart/waiting');
    const card = r?.card;
    return card && Number.isInteger(card.itemCount) && card.itemCount > 0 && Array.isArray(card.names) ? card : null;
  } catch {
    return null;
  }
}

export const cartWaitingQuery = (http: HttpClient) => ({
  queryKey: CART_WAITING_KEY,
  queryFn: () => fetchCartWaiting(http),
  staleTime: 60_000,
});
