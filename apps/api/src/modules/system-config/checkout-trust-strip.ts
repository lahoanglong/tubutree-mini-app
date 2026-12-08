/**
 * Cờ dải cam kết ở trang thanh toán (TB-38): đổi trả (số ngày lấy từ `returns.window_days`), kiểm hàng, hotline. Tắt/thiếu/không phải boolean `true`: trang thanh toán
 * không thêm gì vào DOM. Không đổi cách tính tiền (`quote.total` giữ nguyên).
 */
export const CHECKOUT_TRUST_STRIP_KEY = 'checkout.trust_strip_enabled';
