// Ý định "gắn Zalo" trong sessionStorage, tách khỏi zalo-link.ts và không nhập gì: auth-context nạp ở mọi trang chỉ cần phần này.
// zalo-link.ts kéo theo login-errors và câu chữ của ô xác minh; để auth-context nhập thẳng thì cả hai vào chunk chung của mọi route.
const INTENT_KEY = 'tubu_oauth_intent';

export const ZALO_LINK_SIGNED_OUT = 'Phiên đăng nhập Email đã hết. Bạn đăng nhập lại rồi bấm "Xác minh bằng Zalo" nhé.';

function store(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Ghi cả id tài khoản bấm nút: lúc Zalo trả về, phiên đang mở phải đúng tài khoản đó mới được gắn (tab khác có thể đã đổi tài khoản). */
export function markZaloLinkIntent(userId: string): void {
  try {
    store()?.setItem(INTENT_KEY, userId);
  } catch {
    /* không có storage thì callback coi như đăng nhập, vẫn an toàn: phiên đăng nhập Zalo không gộp vào tài khoản Email */
  }
}

/** Lượt đăng nhập Zalo thường phải xoá ý định "gắn" còn sót, không thì callback gọi nhầm đường gắn. */
export function clearZaloLinkIntent(): void {
  try {
    store()?.removeItem(INTENT_KEY);
  } catch {
    /* bỏ qua */
  }
}

/** Id tài khoản đã bấm "Xác minh bằng Zalo", null khi lượt OAuth này là đăng nhập thường. */
export function zaloLinkIntentUser(): string | null {
  try {
    return store()?.getItem(INTENT_KEY) || null;
  } catch {
    return null;
  }
}

export function hasZaloLinkIntent(): boolean {
  return zaloLinkIntentUser() !== null;
}
