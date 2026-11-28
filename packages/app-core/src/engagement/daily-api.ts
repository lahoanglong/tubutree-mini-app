import { isDailyMissionId, type DailyMissionItem, type DailyMissionsResponse } from '@tubutree/shared-types';
import type { HttpClient } from '../http';

// Query nhiệm vụ hằng ngày chạy lúc mở app (chấm tab Vườn Xanh), tách khỏi `api.ts` (huy hiệu, nhận thưởng) để Mini giữ phần sau ở gói lười.

/**
 * Nhiệm vụ hằng ngày (`/game/daily`) nằm dưới ['game'] có chủ đích: Vườn Xanh làm mới ['game'] sau mỗi lần tưới, điểm danh, chơi, nên
 * dấu "đã làm" của phần Hôm nay tự cập nhật mà không phải sửa từng nút.
 */
export const DAILY_MISSIONS_KEY = ['game', 'daily'] as const;

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

export const DAILY_OFF: DailyMissionsResponse = {
  enabled: false,
  dayKey: null,
  missions: [],
  water: 0,
  bonusPoints: 0,
  bonusClaimed: false,
  pointsBlocked: false,
  waterLeft: 0,
  pointsLeft: 0,
  quizPending: false,
};

/** Body lạ thì ném lỗi (query lỗi, thẻ vẽ như cờ tắt), không đoán. `enabled: false` thì bỏ qua phần còn lại. */
export function parseDailyMissions(body: unknown): DailyMissionsResponse {
  const b = body as Partial<DailyMissionsResponse> | null | undefined;
  if (!b || typeof b.enabled !== 'boolean') throw new Error('Phản hồi /game/daily không đúng dạng');
  if (!b.enabled) return DAILY_OFF;
  const missions = Array.isArray(b.missions) ? b.missions : null;
  if (
    !missions ||
    typeof b.dayKey !== 'string' ||
    !isCount(b.water) ||
    !isCount(b.bonusPoints) ||
    !isCount(b.waterLeft) ||
    !isCount(b.pointsLeft) ||
    !missions.every((m: Partial<DailyMissionItem>) => isDailyMissionId(m?.id) && typeof m.done === 'boolean' && typeof m.claimed === 'boolean')
  ) {
    throw new Error('Phản hồi /game/daily không đúng dạng');
  }
  return {
    enabled: true,
    dayKey: b.dayKey,
    missions: missions.map((m) => ({ id: m.id, done: m.done, claimed: m.claimed })),
    water: b.water,
    bonusPoints: b.bonusPoints,
    bonusClaimed: b.bonusClaimed === true,
    pointsBlocked: b.pointsBlocked === true,
    waterLeft: b.waterLeft,
    pointsLeft: b.pointsLeft,
    quizPending: b.quizPending === true,
  };
}

export const getDailyMissions = async (http: HttpClient): Promise<DailyMissionsResponse> => parseDailyMissions(await http.get<unknown>('/game/daily'));

/** API cũ chưa có route (404) hay lỗi mạng: query lỗi và màn vẽ như cờ tắt, nên không thử lại dồn dập. */
export const dailyMissionsQuery = (http: HttpClient) => ({
  queryKey: DAILY_MISSIONS_KEY,
  queryFn: () => getDailyMissions(http),
  staleTime: 60_000,
  retry: false,
});
