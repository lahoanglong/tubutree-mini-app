/** Trần chờ API khởi động lại của trang món. Dài hơn một lần thay API không có migration (dưới 10 giây), ngắn hơn hạn chờ của Googlebot và Apache. */
export const API_RESTART_WAIT_MS = 12_000;
const RETRY_EVERY_MS = 500;
/** Trang vừa hỏng vì API thì Next trả 500 gần như ngay; quá mốc này lỗi 500 là chuyện khác. */
const DOWN_MARK_MS = 5_000;

/** API chưa nhận kết nối (`null`) hoặc proxy báo nó vắng mặt. 429 và 500 là API đang chạy. */
export const isApiRestarting = (status: number | null): boolean => status === null || (status >= 502 && status <= 504);

/**
 * Gọi lại `attempt` tới khi API trả lời hoặc hết trần. Mỗi lượt nhận một `signal` hết hạn đúng lúc chạm trần; `signal` cũng là thứ duy nhất
 * làm React và Next thôi trả lại kết quả hỏng đã gộp của lượt gọi đầu trong cùng một lượt dựng trang.
 */
export async function retryWhileRestarting<T>(
  attempt: (signal?: AbortSignal) => Promise<T>,
  restarting: (err: unknown) => boolean,
): Promise<T> {
  const deadline = Date.now() + API_RESTART_WAIT_MS;
  let failure: unknown;
  try {
    return await attempt();
  } catch (err) {
    if (!restarting(err) || process.env.NEXT_PHASE === 'phase-production-build') throw err;
    failure = err;
  }
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<'expired'>((resolve) => {
    timer = setTimeout(() => {
      resolve('expired');
      abort.abort();
    }, Math.max(0, deadline - Date.now()));
  });
  try {
    while (!abort.signal.aborted) {
      await Promise.race([new Promise((r) => setTimeout(r, RETRY_EVERY_MS)), expired]);
      if (abort.signal.aborted) break;
      try {
        const result = await Promise.race([attempt(abort.signal).then((value) => ({ value })), expired]);
        if (result === 'expired') break;
        return result.value;
      } catch (err) {
        if (!restarting(err)) throw err;
        failure = err;
      }
    }
  } finally {
    clearTimeout(timer);
  }
  throw failure;
}

// Trang và instrumentation nằm ở hai gói máy chủ khác nhau của Next, mỗi gói có bản mô-đun riêng: chỉ globalThis là chung.
const shared = globalThis as { __tubuApiDownAt?: Map<string, number> };

/** Ghi món (theo slug) vừa hết trần chờ. Mỗi lần ghi dọn các dấu quá hạn nên bảng chỉ dài bằng số món hỏng trong vài giây. */
export function markApiDown(slug: string): void {
  const marks = (shared.__tubuApiDownAt ??= new Map());
  const now = Date.now();
  for (const [key, at] of marks) if (now - at >= DOWN_MARK_MS) marks.delete(key);
  marks.set(slug, now);
}
export const clearApiDown = (): void => void shared.__tubuApiDownAt?.clear();
export const apiJustWentDown = (slug: string): boolean => Date.now() - (shared.__tubuApiDownAt?.get(slug) ?? -Infinity) < DOWN_MARK_MS;
