/**
 * Phần của GET /config/public mà thanh toán không đăng nhập đọc. `/thanh-toan` và giỏ khách mỗi nơi giữ một kiểu PublicConfig riêng
 * (lib/shop-client, app-core) nên ở đây chỉ khai đúng các trường cần.
 */
export interface GuestCheckoutConfig {
  webGuestCheckoutEnabled?: unknown;
  /** Cờ máy chủ: Zalo là cách đăng nhập được mời (tắt có chủ ý khi Zalo web chưa duyệt). */
  loginZaloFirst?: unknown;
  newCustomer?: { welcomeVoucher?: { amount?: unknown } | null } | null;
}

/** Chỉ đúng boolean `true` từ máy chủ mới bật; API cũ không trả trường thì tắt. */
export function guestCheckoutOn(cfg: unknown): boolean {
  return (cfg as GuestCheckoutConfig | null | undefined)?.webGuestCheckoutEnabled === true;
}

/**
 * Số tiền quà đơn đầu cho dòng "Đăng nhập Zalo để dùng mã…"; thiếu hay sai kiểu thì null (ẩn dòng). Dòng này mời đăng nhập bằng Zalo nên chỉ hiện khi cờ
 * `loginZaloFirst` bật đúng boolean true (cùng cổng với /dang-nhap và Trang chủ); cờ tắt thì không hứa mã.
 */
export function welcomeAmountOf(cfg: unknown): number | null {
  const c = cfg as GuestCheckoutConfig | null | undefined;
  if (c?.loginZaloFirst !== true) return null;
  const amount = c.newCustomer?.welcomeVoucher?.amount;
  return typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? amount : null;
}
