/**
 * Giá lúc lưu yêu thích (cờ `wishlist.saved_price_enabled`, mặc định tắt). Máy chủ ghi `Wishlist.priceAtSave` khi khách lưu lần đầu;
 * cờ chỉ quyết định có trả `savedPrice` ở `GET /me/wishlist` hay không.
 */
export const WISHLIST_SAVED_PRICE_ENABLED_KEY = 'wishlist.saved_price_enabled';
