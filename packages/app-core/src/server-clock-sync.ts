import { observeServerClock, resetServerClockOffsetForTests, syncServerClock } from './server-clock';

let syncedAtMs: number | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Đo lại sau khoảng này: đồng hồ điện thoại trôi rất chậm, đo dày chỉ tốn request. */
const RESYNC_AFTER_MS = 10 * 60_000;
/** Trả lời chậm hơn mức này thì mốc máy chủ có thể sai tới nửa khoảng đó: bỏ mẫu, giữ độ lệch đang có. */
const MAX_RTT_MS = 10_000;
/** Lệch dưới 1 giây không đổi được phút đang hiện: khỏi bắt các màn đếm ngược vẽ lại mỗi lần API Giờ vàng trả mốc. */
const NOTIFY_MIN_CHANGE_MS = 1_000;

observeServerClock((measured, deltaMs) => {
  // Chỉ mốc đo kèm lượt đi về (endpoint không cache) mới tính là đã đo: mốc kèm API có cache (Giờ vàng, max-age 5 s, CDN 10 s) có thể cũ vài giây.
  if (measured) syncedAtMs = Date.now();
  if (deltaMs >= NOTIFY_MIN_CHANGE_MS) for (const fn of listeners) fn();
});

/** Đã có ít nhất một lượt đo tin được. */
export function serverClockMeasured(): boolean {
  return syncedAtMs !== null;
}

/** Theo dõi lúc độ lệch đổi (màn đếm ngược vẽ lại ngay thay vì chờ nhịp kế). Trả hàm bỏ theo dõi. */
export function onServerClockSync(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * Đo giờ máy chủ nếu 10 phút gần đây chưa đo (mốc kèm API có cache không tính). Nhiều màn gọi cùng lúc dùng chung một request.
 * Lỗi mạng hay API cũ không trả mốc: im lặng giữ độ lệch đang có (chữ đếm ngược chỉ để báo, máy chủ vẫn chặn đúng).
 * `fetchServerNow` phải gọi endpoint không cache (`GET /config/time`): mốc lấy từ bản cache cũ lệch đúng bằng tuổi bản cache.
 */
export function ensureServerClock(fetchServerNow: () => Promise<{ serverNow?: unknown } | null | undefined>): Promise<void> {
  if (inflight) return inflight;
  if (syncedAtMs !== null && Math.abs(Date.now() - syncedAtMs) < RESYNC_AFTER_MS) return Promise.resolve();
  const sentAt = Date.now();
  inflight = Promise.resolve()
    .then(fetchServerNow)
    .then((body) => {
      const receivedAt = Date.now();
      if (receivedAt - sentAt > MAX_RTT_MS) return;
      syncServerClock(body?.serverNow, { sentAt, receivedAt });
    })
    .catch(() => undefined)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function resetServerClockForTests(): void {
  resetServerClockOffsetForTests();
  syncedAtMs = null;
  inflight = null;
  listeners.clear();
}
