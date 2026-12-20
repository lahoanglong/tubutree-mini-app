/**
 * Tìm theo nhu cầu liên khu (`GET /search/discover?q=`): khách gõ nhu cầu ("quà sinh nhật", "bữa tối nhanh") hay tên món ở ô tìm chung thì thấy
 * kệ ngang của từng khu (Hoa La Vie Est Belle, Thực phẩm Chợ Deli, Hộp quà xanh của Tubu) trên lưới kết quả. Cờ tắt thì `rails` rỗng.
 */
export const DISCOVER_SEARCH_FLAG = 'catalog.discover_search_enabled';

/** Thứ tự cố định để client vẽ chữ; "gift" là hàng quà của Tubu (không phải gian hàng khu). */
export const DISCOVER_ZONES = ['flower', 'food', 'gift'] as const;
export type DiscoverZone = (typeof DISCOVER_ZONES)[number];

export type DiscoverIntentKey = 'birthday' | 'love' | 'celebrate' | 'sympathy' | 'gift' | 'quick_dinner' | 'breakfast' | 'party' | 'healthy';

/**
 * Một kệ, `items` đã xếp còn hàng trước. `storefrontSlug`: gian hàng của khu Hoa/Thực phẩm cho "Xem tất cả" ở Mini App (`/s/<slug>`); null ở kệ
 * Hộp quà xanh và khi gian hàng khu chưa có slug công khai. Web dẫn về trang khu cố định (/hoa-tuoi, /thuc-pham, /bo-qua-tang).
 */
export interface DiscoverRail<Card> {
  zone: DiscoverZone;
  storefrontSlug: string | null;
  items: Card[];
}

export interface DiscoverResult<Card> {
  intent: DiscoverIntentKey | null;
  rails: DiscoverRail<Card>[];
}
