import type { Logger } from '@nestjs/common';

/**
 * Log warn có giới hạn cho chỗ có giá trị dự phòng: lỗi đọc cấu hình có thể lặp trên mọi request, nên mỗi `key` chỉ ghi một dòng mỗi
 * `WARN_THROTTLE_WINDOW_MS`, dòng sau kèm số lần bị gộp trong khoảng đó. Không ném, không đổi giá trị dự phòng của caller.
 */
export const WARN_THROTTLE_WINDOW_MS = 60_000;
const MAX_KEYS = 200;

const state = new Map<string, { at: number; suppressed: number }>();

export function warnThrottled(logger: Pick<Logger, 'warn'>, key: string, message: string): void {
  const now = Date.now();
  const entry = state.get(key);
  if (entry && now - entry.at < WARN_THROTTLE_WINDOW_MS) {
    entry.suppressed += 1;
    return;
  }
  if (state.size >= MAX_KEYS) state.clear();
  const merged = entry?.suppressed ?? 0;
  state.set(key, { at: now, suppressed: 0 });
  logger.warn(merged > 0 ? `${message} (+${merged} lần cùng lỗi trong phút trước)` : message);
}

export function resetWarnThrottleForTest(): void {
  state.clear();
}
