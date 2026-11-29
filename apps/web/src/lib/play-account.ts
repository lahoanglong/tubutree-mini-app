/** Hồ sơ từ GET /me (`MeProfile`): chỉ hai trường cần để xét. */
type AccountIds = { phone?: string | null; zaloId?: string | null };

/** zaloId không phải Zalo thật: khách Mini chưa cấp quyền (`guest_`) và tài khoản đăng nhập web bằng Email (`email_<băm>`, `EMAIL_LOGIN_ZALO_PREFIX` ở api). */
const NOT_ZALO_PREFIXES = ['guest_', 'email_'] as const;

/**
 * "Chơi game xanh" của Nhiệm vụ tuần chỉ tính tài khoản có SĐT hoặc Zalo thật. Khác `isRealUser` của máy chủ: máy chủ coi tài khoản Email là user thật
 * (vẫn thưởng ván), còn nhiệm vụ tuần thì chờ tới khi khách thêm SĐT ở trang hồ sơ.
 */
export function hasPhoneOrZalo(u: AccountIds | null | undefined): boolean {
  if (!u) return false;
  if (u.phone) return true;
  const zaloId = u.zaloId;
  return !!zaloId && !NOT_ZALO_PREFIXES.some((p) => zaloId.startsWith(p));
}

/**
 * Chắc chắn ván không tính, phải thêm SĐT: hồ sơ đã về (có trường `zaloId`, kể cả null) mà không có SĐT hay Zalo thật. Hồ sơ chưa về, tải lỗi
 * hay API cũ chưa trả `zaloId` thì false: không đoán, vẫn tính như trước.
 */
export function needsPhoneForPlay(me: AccountIds | null | undefined): boolean {
  return !!me && me.zaloId !== undefined && !hasPhoneOrZalo(me);
}
