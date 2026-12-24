/** Cờ tự mở Zalo Mini App trên web điện thoại (W42). Dòng DB tạo ở migration 20261127100000_w42_01_marketplace_lot_phone_mask, mặc định tắt. */
export const MOBILE_MINIAPP_REDIRECT_KEY = 'app.mobile_miniapp_redirect_enabled';

/** Mức ở giữa: web điện thoại chỉ hiện một nút "Mở trong Zalo", không tự chuyển. Cờ tự mở bật thì cờ này không có tác dụng. Mặc định tắt, chưa có dòng DB. */
export const MOBILE_MINIAPP_OPEN_BUTTON_KEY = 'app.mobile_miniapp_open_button_enabled';
