import type { QueryClient } from '@tanstack/react-query';
import { WEEKLY_RUN_REFRESH_KEY, countsForWeeklyRun, recordWeeklyRun } from '@tubutree/app-core/game-weekly-eco';
import { meQuery } from '@tubutree/app-core/queries/account';
import { coreHttp } from '@/lib/core-http';
import { needsPhoneForPlay } from '@/lib/play-account';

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

/**
 * Ván máy chủ đã nhận (game mini, arcade) có tính cho "Chơi game xanh" không, rồi ghi và làm mới truy vấn mà khối Nhiệm vụ tuần đọc lại bộ đếm theo.
 * Không tính: ván của khách hay tài khoản chưa thật (`countsForWeeklyRun`), và tài khoản không có SĐT hay Zalo thật (`needsPhoneForPlay`: tài khoản Email,
 * máy chủ vẫn thưởng nhưng nhiệm vụ tuần thì không). Hồ sơ lấy từ bộ đệm ['me'] còn mới, không thì tải; tải lỗi thì không đoán, vẫn ghi.
 * Nơi gọi không cần chờ: màn kết quả không đợi hồ sơ. Gọi TRƯỚC khi làm mới ['me'] để dùng được bộ đệm còn mới.
 */
export async function recordPlayForWeek(qc: QueryClient, noRewardReason: string | null | undefined): Promise<void> {
  if (!countsForWeeklyRun(noRewardReason)) return;
  const me = await qc.fetchQuery({ ...meQuery(coreHttp), staleTime: 60_000 }).catch(() => undefined);
  if (needsPhoneForPlay(me)) return;
  recordRunOnDevice();
  // Đang có lượt tải trạng thái mini game (nơi gọi vừa làm mới) thì dùng luôn lượt đó: nó về sau lần ghi này.
  await qc.invalidateQueries({ queryKey: WEEKLY_RUN_REFRESH_KEY }, { cancelRefetch: false });
}
