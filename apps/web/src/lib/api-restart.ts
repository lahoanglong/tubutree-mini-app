/** Trần chờ API khởi động lại của trang món. Dài hơn một lần thay API không có migration (dưới 10 giây), ngắn hơn hạn chờ của Googlebot và Apache. */
export const API_RESTART_WAIT_MS = 12_000;
/** Trang ném lỗi thì Next dựng thêm một lượt cho trang lỗi và gọi lại API: lượt đó chỉ được chừng này, không chờ thêm một trần nữa. */
const AFTER_GIVING_UP_MS = 1_000;
const RETRY_EVERY_MS = 500;
/** Trang vừa hỏng vì API thì Next trả 500 gần như ngay; quá mốc này lỗi 500 là chuyện khác. */
const DOWN_MARK_MS = 5_000;
/** Dấu "dựng trong lúc API vắng" chỉ sót lại khi lượt dựng đó hỏng giữa chừng. */
const RENDERED_MARK_MS = 60_000;

/** API chưa nhận kết nối (`null`) hoặc proxy báo nó vắng mặt. 429 và 500 là API đang chạy. */
export const isApiRestarting = (status: number | null): boolean => status === null || (status >= 502 && status <= 504);

// Trang, instrumentation và isr-cache-handler.mjs nằm ở các gói máy chủ khác nhau, mỗi gói có bản mô-đun riêng: chỉ globalThis là chung.
const shared = globalThis as { __tubuApiDownAt?: Map<string, number>; __tubuRenderedDuringRestart?: Map<string, number> };

/** Mỗi lần ghi dọn các dấu quá hạn nên bảng chỉ dài bằng số món vừa gặp. */
function mark(marks: Map<string, number>, slug: string, keepMs: number): Map<string, number> {
  const now = Date.now();
  for (const [key, at] of marks) if (now - at >= keepMs) marks.delete(key);
  return marks.set(slug, now);
}

/** Món vừa hết trần chờ. */
export const markApiDown = (slug: string): void => void (shared.__tubuApiDownAt = mark(shared.__tubuApiDownAt ?? new Map(), slug, DOWN_MARK_MS));
export const clearApiDown = (): void => void shared.__tubuApiDownAt?.clear();
export const apiJustWentDown = (slug: string): boolean => Date.now() - (shared.__tubuApiDownAt?.get(slug) ?? -Infinity) < DOWN_MARK_MS;

/** Món lấy được sau khi phải chờ: isr-cache-handler.mjs đọc dấu này và không lưu trang. */
export const markRenderedDuringRestart = (slug: string): void =>
  void (shared.__tubuRenderedDuringRestart = mark(shared.__tubuRenderedDuringRestart ?? new Map(), slug, RENDERED_MARK_MS));

/**
 * Gọi API cho trang của món `slug`, gọi lại tới khi API trả lời hoặc hết trần. Các lượt thử lại kèm `signal` hết hạn đúng lúc chạm trần; `signal` cũng
 * là thứ duy nhất làm React và Next thôi trả lại kết quả hỏng đã gộp của lượt gọi đầu trong cùng một lượt dựng trang.
 */
export async function waitOutApiRestart<T>(
  slug: string,
  attempt: (signal?: AbortSignal) => Promise<T>,
  restarting: (err: unknown) => boolean,
  timedOut: () => Error,
): Promise<T> {
  if (process.env.NEXT_PHASE === 'phase-production-build') return attempt();
  const gaveUp = apiJustWentDown(slug);
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<'expired'>((resolve) => {
    timer = setTimeout(() => {
      resolve('expired');
      abort.abort();
    }, gaveUp ? AFTER_GIVING_UP_MS : API_RESTART_WAIT_MS);
  });
  let failure: unknown;
  try {
    for (let first = true; !abort.signal.aborted; first = false) {
      try {
        const result = await Promise.race([(first ? attempt() : attempt(abort.signal)).then((value) => ({ value })), expired]);
        if (result === 'expired') break;
        if (!first) markRenderedDuringRestart(slug);
        return result.value;
      } catch (err) {
        if (!restarting(err)) throw err;
        failure = err;
      }
      await Promise.race([new Promise((r) => setTimeout(r, RETRY_EVERY_MS)), expired]);
    }
  } finally {
    clearTimeout(timer);
  }
  // Lượt hỏng nhanh không gia hạn dấu: món có khách vào liên tục thì vài giây sau khách mới lại được chờ.
  if (!gaveUp) markApiDown(slug);
  throw failure ?? timedOut();
}
