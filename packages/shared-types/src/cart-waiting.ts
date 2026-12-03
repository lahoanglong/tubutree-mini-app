/**
 * Thẻ "Giỏ hàng đang chờ bạn" ở đầu hộp thông báo trong app (cờ `cart.waiting_card_enabled`, mặc định tắt). Không lưu gì và không gửi tin ra ngoài (khác
 * `RemarketingService` nhắc qua Zalo/email): máy chủ tính ngay lúc khách mở hộp thông báo từ giỏ của chính họ (`carts.updatedAt`). Giỏ lưu theo tài khoản
 * nên món thêm ở web hay Mini App đều hiện ở thẻ của nền tảng kia.
 */
export const CART_WAITING_ENABLED_KEY = 'cart.waiting_card_enabled';
/** Giỏ không đổi ngần ấy giờ mới coi là đang chờ (khách vừa thêm món thì chưa nhắc). */
export const CART_WAITING_AFTER_HOURS = 2;
/** Quá ngần ấy ngày không đụng giỏ thì thôi nhắc (giỏ quá cũ, giá và hàng đã khác). */
export const CART_WAITING_MAX_AGE_DAYS = 14;
/** Số tên món nêu trên thẻ. */
export const CART_WAITING_MAX_NAMES = 2;

export interface CartWaitingCard {
  /** Số dòng trong giỏ. */
  itemCount: number;
  /** Tên vài món đầu (theo thứ tự thêm), tối đa `CART_WAITING_MAX_NAMES`. */
  names: string[];
  /** Lần cuối giỏ đổi (ISO). */
  since: string;
}

/** `GET /cart/waiting`: `card` null khi cờ tắt, giỏ trống, mới đổi hoặc đã quá cũ. */
export interface CartWaitingResponse {
  card: CartWaitingCard | null;
}
