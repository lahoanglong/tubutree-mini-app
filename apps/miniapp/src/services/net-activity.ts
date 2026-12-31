/**
 * Việc đang chờ mạng do khách gây ra. `NetStatus` (gắn một lần ở app.tsx) đọc để vẽ thanh tiến độ và nói "mạng chậm", nên nút nào quên tự báo
 * chờ thì khách vẫn thấy phản hồi. Request không theo sau cú chạm nào (hỏi tin mới, tải lại nền) không tính.
 */
export const NET_BAR_DELAY_MS = 150;
export const NET_SLOW_MS = 5_000;
/** Request bắt đầu trong khoảng này sau cú chạm là của cú chạm đó. */
const TAP_WINDOW_MS = 1_000;
/** Một việc của cú chạm vừa xong thì lệnh nối tiếp trong khoảng này vẫn là của cú chạm đó. */
const CHAIN_WINDOW_MS = 300;
/** Request lỗi: react-query tự thử lại sau 1 giây (`retryDelay` mặc định), lần đó khách vẫn đang chờ. */
const RETRY_WINDOW_MS = 1_500;

/** Ghi số liệu: khách không chờ gì. */
const SILENT_URL = /^\/?(events|content-events|affiliate\/(click|touch))\b/;
/** Vốn trả lời lâu dù mạng tốt: không đổ cho mạng. */
const LONG_URL = /^\/?ai-advisor\//;

export interface NetActivity {
  busy: boolean;
  slow: boolean;
}

const IDLE: NetActivity = { busy: false, slow: false };
const works = new Set<NetActivity>();
const listeners = new Set<() => void>();
let snapshot = IDLE;
// Mở app cũng là một lần chờ của khách.
let tapUntil = Date.now() + TAP_WINDOW_MS;

function publish(): void {
  let busy = false;
  let slow = false;
  works.forEach((w) => {
    busy ||= w.busy;
    slow ||= w.slow;
  });
  if (busy === snapshot.busy && slow === snapshot.slow) return;
  snapshot = { busy, slow };
  listeners.forEach((l) => l());
}

export const getNetActivity = (): NetActivity => snapshot;

export function subscribeNetActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function markTap(): void {
  tapUntil = Date.now() + TAP_WINDOW_MS;
}

/** Bắt đầu một việc khách đang chờ; gọi hàm trả về khi xong. `canBeSlow` = false cho việc chờ chính khách (hộp thoại Zalo) hay vốn lâu. */
export function beginWork(canBeSlow = true): () => void {
  const work = { ...IDLE };
  works.add(work);
  const mark = (key: keyof NetActivity) => () => {
    work[key] = true;
    publish();
  };
  const bar = setTimeout(mark('busy'), NET_BAR_DELAY_MS);
  const slow = canBeSlow ? setTimeout(mark('slow'), NET_SLOW_MS) : undefined;
  return () => {
    if (!works.delete(work)) return;
    clearTimeout(bar);
    clearTimeout(slow);
    tapUntil = Math.max(tapUntil, Date.now() + CHAIN_WINDOW_MS);
    publish();
  };
}

/** `timeout` riêng (gửi ảnh) nghĩa là việc vốn lâu. */
export async function trackRequest<T>(url: string, timeout: number | undefined, send: () => Promise<T>): Promise<T> {
  if (SILENT_URL.test(url) || Date.now() > tapUntil) return send();
  const end = beginWork(!timeout && !LONG_URL.test(url));
  try {
    return await send();
  } catch (e) {
    tapUntil = Math.max(tapUntil, Date.now() + RETRY_WINDOW_MS);
    throw e;
  } finally {
    end();
  }
}

export const isOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

/** Nạp lại app để lấy lại mã màn. Đang mất mạng mà nạp lại thì webview ra màn trắng, nên chỉ nói mất mạng (`NetStatus` nghe sự kiện này). */
export function reloadApp(): void {
  if (isOffline()) window.dispatchEvent(new Event('offline'));
  else window.location.reload();
}

/** Chỉ cho test. */
export function resetNetActivity(): void {
  works.clear();
  snapshot = IDLE;
  tapUntil = 0;
}
