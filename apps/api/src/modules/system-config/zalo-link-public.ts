/**
 * Cờ "Xác minh bằng Zalo" mở cho mọi khách (tubu-w80-01). Mặc định trong mã là tắt và không có dòng DB: Zalo chưa duyệt đăng nhập web
 * (-14029) nên chỉ tester gắn được; lúc này Nhiệm vụ tuần không trỏ khách tài khoản Email tới ô xác minh (đường cụt "chờ Zalo duyệt").
 * Ô "Xác minh SĐT để nhận quà" ở trang hồ sơ không đổi, nên tester vẫn gắn được ở đó. Zalo duyệt xong thì admin bật ở thẻ Bật/tắt tính năng.
 */
export const ZALO_LINK_PUBLIC_KEY = 'auth.zalo_link_public';
