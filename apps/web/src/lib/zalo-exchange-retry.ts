import { ApiError, NetworkError } from './client-api';

/** Tổng 30 giây: API ngừng 11 giây ở lần lên bản 29/12, lâu hơn khi bản có migration. Mã của Zalo sống 10 phút. */
const RETRY_DELAYS_MS = [1000, 2000, 3000, 4000, 5000, 5000, 5000, 5000];

/**
 * Yêu cầu chưa tới API: máy chủ web đứng trước trả 502/503/504 không kèm JSON của API, hoặc trình duyệt không đọc được (trang lỗi đó thiếu CORS nên
 * thành NetworkError). Lỗi do chính API trả thì không thử lại, vì mã Zalo chỉ dùng được một lần. Quá hạn chờ cũng không: API có thể đã nhận.
 */
function apiNotReached(e: unknown): boolean {
  if (e instanceof NetworkError) return !e.timedOut;
  return e instanceof ApiError && e.status >= 502 && e.status <= 504 && (typeof e.body !== 'object' || e.body === null);
}

/** Đổi mã Zalo, chờ API trở lại nếu nó đang được thay bản, để khách không phải đăng nhập lần hai. */
export async function exchangeWhenApiIsBack<T>(run: () => Promise<T>): Promise<T> {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await run();
    } catch (e) {
      if (!apiNotReached(e)) throw e;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  return run();
}
