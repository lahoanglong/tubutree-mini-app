let offsetMs = 0;
let observer: ((measured: boolean, deltaMs: number) => void) | null = null;

/**
 * Độ lệch giữa đồng hồ máy chủ và đồng hồ điện thoại. Điện thoại khách hay lệch vài phút (tắt giờ tự động, múi giờ sai), nên
 * mọi đếm ngược tới một mốc do máy chủ đặt (giờ vàng, hạn chuyển khoản, giờ chốt khu) phải tính theo giờ máy chủ; máy chủ vẫn là
 * bên quyết định lúc đặt hàng. Chỉ cập nhật khi API trả mốc hợp lệ, API cũ không trả thì giữ độ lệch đang có.
 * `rtt`: lúc gửi và lúc nhận (giờ máy) của request mang mốc; có thì mốc máy chủ được tính là giữa lượt đi về.
 * Phần đo chủ động (`ensureServerClock`) nằm ở `server-clock-sync.ts` để không vào gói tải đầu của Mini App.
 */
export function syncServerClock(serverIso: unknown, rtt?: { sentAt: number; receivedAt: number }): void {
  if (typeof serverIso !== 'string') return;
  const serverMs = Date.parse(serverIso);
  if (Number.isNaN(serverMs)) return;
  const next = serverMs - (rtt ? (rtt.sentAt + rtt.receivedAt) / 2 : Date.now());
  const deltaMs = Math.abs(next - offsetMs);
  offsetMs = next;
  observer?.(!!rtt, deltaMs);
}

/** Giờ máy chủ (ms epoch) theo độ lệch đã đo gần nhất; chưa đo thì bằng đồng hồ điện thoại. */
export function serverNow(): number {
  return Date.now() + offsetMs;
}

/** Chỉ cho `server-clock-sync.ts`: nghe mỗi lần độ lệch được ghi. */
export function observeServerClock(fn: (measured: boolean, deltaMs: number) => void): void {
  observer = fn;
}

export function resetServerClockOffsetForTests(): void {
  offsetMs = 0;
}
