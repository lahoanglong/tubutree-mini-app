import { LOW_STOCK_NOTICE } from './stock';

/** Cờ nút "Gửi giỏ này" và trang nhận `/gio/<mã>`; mặc định TẮT, chỉ boolean true thật mới bật. */
export const CART_SHARE_ENABLED_KEY = 'cart.share_enabled';
/** Link "Gửi giỏ này" sống chừng này ngày kể từ lúc tạo, rồi bị xoá hẳn. */
export const CART_SHARE_KEEP_DAYS = 14;
/** Bằng trần giỏ của khách chưa đăng nhập trên web, để người nhận nào cũng nhận đủ. */
export const CART_SHARE_MAX_LINES = 30;
export const CART_SHARE_MAX_QTY = 99;

export interface CartShareLineInput {
  variationId: string;
  quantity: number;
}

export interface CartShareCreatedDTO {
  code: string;
  expiresAt: string;
}

/** `OK` đủ số lượng, `LOW` còn ít hơn số được gửi, `OUT_OF_STOCK` hết hàng, `UNAVAILABLE` ngừng bán hoặc gian hàng tạm nghỉ. */
export type CartShareLineStatus = 'OK' | 'LOW' | 'OUT_OF_STOCK' | 'UNAVAILABLE';

/** Một món trong link. Giá là giá công khai lúc mở link, không phải giá người gửi thấy (hạng, Giờ vàng, mã giảm). */
export interface CartShareLineDTO {
  variationId: string;
  slug: string;
  productName: string;
  variationName: string;
  thumbnail: string | null;
  quantity: number;
  /** Số lượng thêm được vào giỏ lúc này; 0 khi hết hàng hoặc ngừng bán. */
  available: number;
  price: number;
  listPrice: number;
  status: CartShareLineStatus;
}

export interface CartShareDTO {
  code: string;
  expiresAt: string;
  items: CartShareLineDTO[];
}

/** Kết quả đưa giỏ được gửi vào giỏ tài khoản: số món đã có đủ trong giỏ và số món không thêm được. */
export interface CartShareAddedDTO {
  inCart: number;
  skipped: number;
}

/** Số lượng thêm được. Tồn trên LOW_STOCK_NOTICE mà vẫn thiếu thì chỉ nhận LOW_STOCK_NOTICE, để con số tồn thật không lộ ra. */
export function cartShareAvailable(stock: number, quantity: number): number {
  if (!(stock > 0)) return 0;
  return stock >= quantity ? quantity : Math.min(stock, LOW_STOCK_NOTICE);
}
