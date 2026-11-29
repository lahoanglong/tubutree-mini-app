import { recordWeeklyRun } from '@tubutree/app-core/game-weekly-eco';

/** localStorage của trình duyệt, hoặc null khi bị chặn (chế độ riêng tư, chính sách trình duyệt) hay đang dựng ở máy chủ: chỉ đọc `window.localStorage` cũng có thể ném. */
export function weeklyEcoStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Ghi một ván vừa được máy chủ nhận cho khối Nhiệm vụ tuần (xem `recordWeeklyRun`). Không bao giờ ném. */
export function recordRunOnDevice(): void {
  recordWeeklyRun(weeklyEcoStorage());
}
