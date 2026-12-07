import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Bộ đếm lượt gọi model trong ngày, lưu ở một tệp JSON `{ day, used }`. Dùng cho CLI chấm thử ảnh đánh giá (chạy khô, tốn tiền theo lượt). */
export interface DailyCounter {
  /** true = còn lượt và đã ghi nhận một lượt; false = đã chạm trần. Ném `ledger_*` khi tệp đếm không đáng tin (không bao giờ mở lại trần ngày vì tệp hỏng). */
  tryTake: () => boolean;
}

const LOCK_STALE_MS = 30_000;
const LOCK_WAIT_MS = 2_000;
const LOCK_POLL_MS = 25;

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Đọc và kiểm tệp đếm. ENOENT = chưa có tệp, bắt đầu từ 0; lỗi đọc khác = `ledger_unreadable`. JSON hỏng, không phải object, hay `used` không phải số nguyên hữu hạn ≥ 0
 * (kể cả ngày cũ) = `ledger_corrupt`: dừng thay vì coi như 0 (nếu không, `used: "5"` hay `1e999` làm trần ngày bị mở lại hoặc không bao giờ chạm).
 */
export function readLedgerUsed(path: string, today: string): number {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw new Error('ledger_unreadable');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('ledger_corrupt');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('ledger_corrupt');
  const { day, used } = parsed as { day?: unknown; used?: unknown };
  if (typeof used !== 'number' || !Number.isFinite(used) || !Number.isInteger(used) || used < 0) throw new Error('ledger_corrupt');
  return day === today ? used : 0;
}

/** Khoá tệp bằng O_EXCL (`wx`): hai tiến trình không cùng đọc-ghi tệp đếm (không thì cùng thấy 199 rồi cùng ghi 200, vượt trần). Khoá cũ quá LOCK_STALE_MS (tiến trình chết) bị gỡ. */
function withLock<T>(lockPath: string, fn: () => T): T {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(lockPath, 'wx'));
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw new Error('ledger_unreadable');
      try {
        if (Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS) {
          unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue; // khoá vừa được gỡ giữa chừng: thử lại ngay
      }
      if (Date.now() >= deadline) throw new Error('ledger_locked');
      sleep(LOCK_POLL_MS);
    }
  }
  try {
    return fn();
  } finally {
    try {
      unlinkSync(lockPath);
    } catch {
      /* đã gỡ */
    }
  }
}

export function fileDailyCounter(path: string, cap: number, now: () => Date = () => new Date()): DailyCounter {
  return {
    tryTake: () => {
      mkdirSync(dirname(path), { recursive: true });
      return withLock(`${path}.lock`, () => {
        const today = now().toISOString().slice(0, 10);
        const used = readLedgerUsed(path, today);
        if (used >= cap) return false;
        const tmp = `${path}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify({ day: today, used: used + 1 }));
        renameSync(tmp, path);
        return true;
      });
    },
  };
}
