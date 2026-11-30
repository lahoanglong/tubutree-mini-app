// Tài khoản Email gắn Zalo (W75-01): nút "Xác minh bằng Zalo" đi cùng vòng Zalo OAuth với đăng nhập (Zalo chỉ nhận redirect_uri đã đăng
// ký, là /dang-nhap/callback). sessionStorage ghi ý định "gắn" để trang callback gọi POST /auth/link-zalo thay vì đăng nhập, và mang kết quả
// về trang hồ sơ. Cùng tab, cùng chỗ với PKCE verifier và nơi quay lại (return-to.ts).
import { ApiError, NetworkError } from './client-api';
import { isZaloNotApproved } from './login-errors';

const INTENT_KEY = 'tubu_oauth_intent';
const RESULT_KEY = 'tubu_zalo_link_result';

/** Trang hồ sơ có ô xác minh; ô "Xác minh SĐT để nhận quà" của Nhiệm vụ tuần trỏ thẳng tới ô này. */
export const ZALO_VERIFY_ANCHOR = 'xac-minh-zalo';
export const ZALO_VERIFY_PATH = `/tai-khoan/ho-so#${ZALO_VERIFY_ANCHOR}`;

export const zaloVerifyCopy = {
  title: 'Xác minh SĐT để nhận quà',
  body: 'Đăng nhập Zalo một lần để xác minh tài khoản Email này. Sau đó bạn nhận được quà chào mừng, Điểm Xanh từ game, thưởng giới thiệu và mua chung.',
  button: 'Xác minh bằng Zalo',
  redirecting: 'Đang mở Zalo…',
  working: 'Đang xác minh với Zalo…',
  linked: 'Đã xác minh bằng Zalo. Từ nay quà và Điểm Xanh được tính cho tài khoản này.',
  notApproved: 'Xác minh bằng Zalo đang chờ Zalo duyệt. Bạn thử lại sau nhé.',
  denied: 'Bạn chưa bấm "Cho phép" trên Zalo nên tài khoản chưa được xác minh. Bạn thử lại khi sẵn sàng nhé.',
  unfinished: 'Zalo chưa hoàn tất việc xác minh. Bạn thử lại nhé.',
  noCode: 'Zalo không gửi kèm mã xác minh. Bạn thử lại nhé.',
  signedOut: 'Phiên đăng nhập Email đã hết. Bạn đăng nhập lại rồi bấm "Xác minh bằng Zalo" nhé.',
  accountChanged: 'Tài khoản đang đăng nhập đã đổi trong lúc mở Zalo nên chưa gắn. Bạn kiểm tra đúng tài khoản rồi bấm "Xác minh bằng Zalo" lại nhé.',
  rateLimited: 'Bạn thử quá nhiều lần. Đợi ít phút rồi thử lại nhé.',
  generic: 'Chưa xác minh được lúc này. Bạn thử lại sau ít phút; nếu vẫn lỗi, nhắn CSKH để được hỗ trợ.',
} as const;

export type ZaloLinkResult =
  | { kind: 'linked' }
  | { kind: 'conflict' | 'failed'; message: string };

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

export function saveZaloLinkResult(result: ZaloLinkResult): void {
  try {
    store()?.setItem(RESULT_KEY, JSON.stringify(result));
  } catch {
    /* mất lời báo, kết quả trên máy chủ vẫn đúng */
  }
}

/** Đọc rồi xoá kết quả (trang hồ sơ hiện đúng một lần). */
export function takeZaloLinkResult(): ZaloLinkResult | null {
  const s = store();
  if (!s) return null;
  try {
    const raw = s.getItem(RESULT_KEY);
    s.removeItem(RESULT_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { kind?: unknown; message?: unknown };
    if (v.kind === 'linked') return { kind: 'linked' };
    if ((v.kind === 'conflict' || v.kind === 'failed') && typeof v.message === 'string' && v.message) return { kind: v.kind, message: v.message };
    return null;
  } catch {
    return null;
  }
}

/** Zalo trả ?error=… về trang callback (khách bấm "Từ chối", đóng trang Zalo, Zalo lỗi). */
export function zaloLinkOAuthErrorMessage(code: string | null | undefined): string {
  return (code ?? '').toLowerCase() === 'access_denied' ? zaloVerifyCopy.denied : zaloVerifyCopy.unfinished;
}

const VIETNAMESE_CHARS = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

/** Lỗi của POST /auth/link-zalo thành câu cho khách. Zalo đã thuộc tài khoản khác: dùng nguyên câu máy chủ (có hướng dẫn tiếp). */
export function zaloLinkFailure(e: unknown): ZaloLinkResult {
  if (e instanceof ApiError && e.code === 'ZALO_LINKED_ELSEWHERE') return { kind: 'conflict', message: e.message };
  if (isZaloNotApproved(e)) return { kind: 'failed', message: zaloVerifyCopy.notApproved };
  if (e instanceof NetworkError) return { kind: 'failed', message: e.message };
  if (e instanceof ApiError && e.status === 429) return { kind: 'failed', message: zaloVerifyCopy.rateLimited };
  if (e instanceof ApiError && e.status === 401) return { kind: 'failed', message: zaloVerifyCopy.signedOut };
  const message = e instanceof Error ? e.message.trim() : '';
  return { kind: 'failed', message: message && VIETNAMESE_CHARS.test(message) ? message : zaloVerifyCopy.generic };
}
