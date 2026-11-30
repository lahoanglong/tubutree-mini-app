/** Hồ sơ từ GET /me (`MeProfile`): chỉ các trường cần để xét. */
type AccountIds = { phone?: string | null; phoneVerified?: boolean; zaloId?: string | null };

const GUEST_PREFIX = 'guest_';
/** Tài khoản đăng nhập web bằng Email (`email_<băm>`, `EMAIL_LOGIN_ZALO_PREFIX` ở api). */
const EMAIL_PREFIX = 'email_';

/**
 * "Chơi game xanh" của Nhiệm vụ tuần chỉ tính ván máy chủ nhận cho user thật (`isRealUser` ở apps/api/src/common/real-user.ts): có SĐT hoặc Zalo thật;
 * riêng tài khoản Email phải có SĐT đã xác minh qua Zalo (W71), SĐT tự gõ ở trang hồ sơ không đủ. `phoneVerified` vắng (API cũ) thì không đoán, coi như đủ.
 */
export function hasPhoneOrZalo(u: AccountIds | null | undefined): boolean {
  if (!u) return false;
  const zaloId = u.zaloId;
  if (zaloId?.startsWith(EMAIL_PREFIX)) return !!u.phone && u.phoneVerified !== false;
  if (u.phone) return true;
  return !!zaloId && !zaloId.startsWith(GUEST_PREFIX);
}

/**
 * Chắc chắn ván không tính: hồ sơ đã về (có trường `zaloId`, kể cả null) mà không phải user thật theo `hasPhoneOrZalo`. Hồ sơ chưa về, tải lỗi
 * hay API cũ chưa trả `zaloId` thì false: không đoán, vẫn tính như trước.
 */
export function needsPhoneForPlay(me: AccountIds | null | undefined): boolean {
  return !!me && me.zaloId !== undefined && !hasPhoneOrZalo(me);
}
