import { ApiError, NetworkError } from './client-api';
import { returnZaloAttempt, takeZaloAttempt, type ZaloAttempt } from './zalo-oauth-attempt';

/** Tổng 30 giây: API ngừng 11 giây ở lần lên bản 29/12, lâu hơn khi bản có migration. Mã của Zalo sống 10 phút. */
const RETRY_DELAYS_MS = [1000, 2000, 3000, 4000, 5000, 5000, 5000, 5000];

/** Phát trên window khi bắt đầu chờ API: màn "Đang đăng nhập…" không mời "Thử lại" nữa, bấm vào là bỏ mất lần đăng nhập đang chờ. */
export const API_AWAY_EVENT = 'tubu:api-away';

/**
 * API không trả lời: máy chủ web đứng trước trả 502/503/504 không kèm JSON của API, hoặc trình duyệt không đọc được (trang lỗi đó thiếu CORS nên
 * thành NetworkError). Lỗi do chính API trả thì không thử lại, vì mã Zalo chỉ dùng được một lần. Quá hạn chờ cũng không: API có thể đã nhận.
 */
function apiAway(e: unknown): boolean {
  if (e instanceof NetworkError) return !e.timedOut;
  return e instanceof ApiError && e.status >= 502 && e.status <= 504 && (typeof e.body !== 'object' || e.body === null);
}

/**
 * Đổi mã Zalo, chờ API trở lại nếu nó đang được thay bản, để khách không phải đăng nhập lần hai. Trong lúc chờ, lượt được trả lại kho
 * để khách tải lại trang vẫn đổi được mã.
 */
export async function exchangeWhenApiIsBack<T>(attempt: ZaloAttempt, run: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await run();
    } catch (e) {
      if (!apiAway(e)) throw e;
      returnZaloAttempt(attempt);
      const delay = RETRY_DELAYS_MS[i];
      if (delay === undefined) throw e;
      window.dispatchEvent(new Event(API_AWAY_EVENT));
      await new Promise((r) => setTimeout(r, delay));
      takeZaloAttempt(attempt.state);
    }
  }
}
