/**
 * Thẻ "Đánh giá món đã mua" ở hộp thông báo trong app (cờ `reviews.reminder_card_enabled`, mặc định tắt). Không lưu gì và không gửi tin ra ngoài
 * (khác `ReviewInviteService` gửi REVIEW_REQUEST): máy chủ tính ngay lúc khách mở hộp thông báo từ đơn đã giao đủ `REVIEW_REMINDER_AFTER_DAYS` ngày
 * mà khách còn món chưa đánh giá. Cùng luật "còn viết được" với chi tiết đơn (`orderLineReviews`), nên bấm vào là vào đúng form đánh giá của món.
 */
export const REVIEW_REMINDER_ENABLED_KEY = 'reviews.reminder_card_enabled';
/** Đơn giao đủ ngần ấy ngày mới nhắc (khách kịp dùng thử). */
export const REVIEW_REMINDER_AFTER_DAYS = 3;
/** Quá ngần ấy ngày kể từ lúc giao thì thôi nhắc. */
export const REVIEW_REMINDER_MAX_AGE_DAYS = 14;
/** Số món nêu tên trên thẻ; món còn lại gộp vào `more`. */
export const REVIEW_REMINDER_MAX_ITEMS = 3;

export interface ReviewReminderItem {
  productId: string;
  slug: string;
  name: string;
  variationName: string;
  thumbnail: string | null;
}

export interface ReviewReminderCard {
  orderId: string;
  orderCode: string;
  deliveredAt: string;
  items: ReviewReminderItem[];
  /** Số món chưa đánh giá của đơn mà thẻ không nêu tên. */
  more: number;
}

/** `GET /me/review-reminder`: `card` null khi cờ tắt hoặc không có đơn nào cần nhắc. */
export interface ReviewReminderResponse {
  card: ReviewReminderCard | null;
}
