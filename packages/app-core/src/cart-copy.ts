/**
 * Chữ giỏ hàng và thanh toán dùng chung cho Mini App và web: dòng hết hàng, lời chặn nút Thanh toán, giỏ trống, điểm Xanh bị giữ.
 * Giọng chữ: không "Vui lòng", không "chúng tôi".
 */
import { formatVnNumber } from './number-format';

export const CART_OUT_OF_STOCK = 'Sản phẩm đã hết hàng';

export const CART_OVER_STOCK_BLOCKED = 'Có sản phẩm vượt số hàng còn. Bạn giảm số lượng để thanh toán nhé.';

export function cartOutOfStockBlocked(names: string[]): string {
  return `${names.map((n) => `"${n}"`).join(', ')} đã hết hàng. Bỏ chọn hoặc xoá ${names.length > 1 ? 'các sản phẩm' : 'sản phẩm'} này để thanh toán.`;
}

export function cartSoldOutCount(n: number, kept: boolean): string {
  return kept ? `${n} sản phẩm đã hết hàng, được giữ lại trong giỏ.` : `${n} sản phẩm đã hết hàng. Bỏ chọn hoặc xoá để thanh toán.`;
}

export const CART_EMPTY = {
  heading: 'Giỏ hàng đang trống',
  body: 'Khám phá sản phẩm Tubu chọn riêng cho bạn',
  cta: 'Khám phá ngay',
} as const;

/** "1.250 điểm chưa dùng được: đơn còn trong hạn hoặc đang xử lý đổi/trả" — phần điểm Xanh bị giữ ở ô thanh toán. */
export function heldPointsNote(held: number): string {
  return `${formatVnNumber(held)} điểm chưa dùng được: đơn còn trong hạn hoặc đang xử lý đổi/trả`;
}
