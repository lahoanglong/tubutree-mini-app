let offsetMs = 0;
let syncedAtMs: number | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Đo lại sau khoảng này: đồng hồ điện thoại trôi rất chậm, đo dày chỉ tốn request. */
const RESYNC_AFTER_MS = 10 * 60_000;
/** Trả lời chậm hơn mức này thì mốc máy chủ có thể sai tới nửa khoảng đó: bỏ mẫu, giữ độ lệch đang có. */
const MAX_RTT_MS = 10_000;
/** Lệch dưới 1 giây không đổi được phút đang hiện: khỏi bắt các màn đếm ngược vẽ lại mỗi lần API Giờ vàng trả mốc. */
const NOTIFY_MIN_CHANGE_MS = 1_000;

/**
 * Độ lệch giữa đồng hồ máy chủ và đồng hồ điện thoại. Điện thoại khách hay lệch vài phút (tắt giờ tự động, múi giờ sai), nên
 * mọi đếm ngược tới một mốc do máy chủ đặt (giờ vàng, hạn chuyển khoản, giờ chốt khu) phải tính theo giờ máy chủ; máy chủ vẫn là
 * bên quyết định lúc đặt hàng. Chỉ cập nhật khi API trả mốc hợp lệ, API cũ không trả thì giữ độ lệch đang có.
 * `rtt`: lúc gửi và lúc nhận (giờ máy) của request mang mốc; có thì mốc máy chủ được tính là giữa lượt đi về.
 */
export function syncServerClock(serverIso: unknown, rtt?: { sentAt: number; receivedAt: number }): void {
  if (typeof serverIso !== 'string') return;
  const serverMs = Date.parse(serverIso);
  if (Number.isNaN(serverMs)) return;
  const deviceMs = rtt ? (rtt.sentAt + rtt.receivedAt) / 2 : Date.now();
  const next = serverMs - deviceMs;
  const changed = Math.abs(next - offsetMs) >= NOTIFY_MIN_CHANGE_MS;
  offsetMs = next;
  // Chỉ mốc đo kèm lượt đi về (endpoint không cache) mới tính là đã đo: mốc kèm API có cache (Giờ vàng, max-age 5 s, CDN 10 s) có thể cũ vài giây.
  if (rtt) syncedAtMs = Date.now();
  if (changed) for (const fn of listeners) fn();
}

/** Giờ máy chủ (ms epoch) theo độ lệch đã đo gần nhất; chưa đo thì bằng đồng hồ điện thoại. */
export function serverNow(): number {
  return Date.now() + offsetMs;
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
  offsetMs = 0;
  syncedAtMs = null;
  inflight = null;
  listeners.clear();
}
