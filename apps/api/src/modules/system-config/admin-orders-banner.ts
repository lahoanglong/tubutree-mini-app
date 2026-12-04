/**
 * Biển báo "Đơn hàng chuyển dần sang MSS" ở tab Đơn của admin web (W323). Hai khoá, đều tắt/trống mặc định, không seed (công tắc ở trang cờ tính năng tạo dòng ở lần lưu đầu):
 *  - `admin.orders_moved_banner_enabled`: bật hiện biển báo (chỉ `=== true`);
 *  - `admin.mss_orders_url`: đường dẫn mở màn đơn ở MSS, chỉ nhận https hợp lệ.
 * Máy chủ chỉ trả đường dẫn trong cấu hình công khai khi CẢ HAI hợp lệ (`adminOrdersMssUrl`), nên web không phải tự xét cờ và không có thêm lời gọi API nào.
 */
export const ADMIN_ORDERS_MOVED_BANNER_KEY = 'admin.orders_moved_banner_enabled';
export const ADMIN_MSS_ORDERS_URL_KEY = 'admin.mss_orders_url';
export const ADMIN_MSS_ORDERS_URL_MAX = 300;

/** https hợp lệ (có tên máy, không tài khoản/mật khẩu, không khoảng trắng, ≤ 300 ký tự) thì trả chuỗi đã chuẩn hoá; còn lại null. */
export function httpsUrlOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > ADMIN_MSS_ORDERS_URL_MAX || /\s/.test(text)) return null;
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) return null;
  return u.toString();
}

/**
 * Luật ghi của hai khoá, trải vào SystemConfigService.JSON_RULES (chặn ngay lúc lưu: phía đọc chỉ coi `=== true` là bật và lặng lẽ bỏ đường dẫn sai nên admin sẽ thấy
 * "đã lưu" mà dòng báo không hiện). Đường dẫn: để trống (tắt) hoặc https hợp lệ.
 */
export const ADMIN_ORDERS_BANNER_JSON_RULES: Record<string, (value: unknown) => string | null> = {
  [ADMIN_ORDERS_MOVED_BANNER_KEY]: (v) => (typeof v === 'boolean' ? null : 'phải là true hoặc false'),
  [ADMIN_MSS_ORDERS_URL_KEY]: (v) => {
    if (typeof v !== 'string') return 'phải là chuỗi';
    if (v.trim() === '') return null;
    if (v.trim().length > ADMIN_MSS_ORDERS_URL_MAX) return `tối đa ${ADMIN_MSS_ORDERS_URL_MAX} ký tự`;
    return httpsUrlOrNull(v) === null ? 'phải là đường dẫn https hợp lệ (https://…), không kèm tài khoản hay khoảng trắng' : null;
  },
};
