/**
 * Cờ "Xác minh bằng Zalo" mở cho mọi khách (tubu-w80-01). Mặc định trong mã là tắt và không có dòng DB: Zalo chưa duyệt đăng nhập web
 * (-14029) nên chỉ tester gắn được; lúc này Nhiệm vụ tuần không trỏ khách tài khoản Email tới ô xác minh, và ô xác minh ở trang hồ sơ chỉ
 * hiện nút Zalo cho tài khoản trong ZALO_LINK_TESTER_IDS_KEY (tubu-w81-03). Zalo duyệt xong thì admin bật ở thẻ Bật/tắt tính năng.
 */
export const ZALO_LINK_PUBLIC_KEY = 'auth.zalo_link_public';

/**
 * Mã tài khoản (users.id) được thấy nút "Xác minh bằng Zalo" khi cờ trên còn tắt (tubu-w81-03). Mặc định trong mã là [] và không nạp dòng
 * nào; admin ghi bằng PUT /admin/config. Chỉ máy chủ đọc để trả `zaloLinkOpen` trong /me, không đưa danh sách ra /config/public.
 */
export const ZALO_LINK_TESTER_IDS_KEY = 'auth.zalo_link_tester_ids';
export const ZALO_LINK_TESTER_IDS_MAX = 50;
/** Dạng mã tài khoản (cuid) và mã dựng tay trong môi trường thử: chữ, số, gạch dưới, gạch ngang. */
export const ZALO_LINK_TESTER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Tài khoản thấy nút Zalo: cờ công khai đúng boolean true, hoặc mã nằm trong danh sách tester. Danh sách không phải mảng thì như rỗng. */
export function zaloLinkOpenFor(userId: string, publicFlag: unknown, testerIds: unknown): boolean {
  if (publicFlag === true) return true;
  return Array.isArray(testerIds) && testerIds.some((id) => id === userId);
}
