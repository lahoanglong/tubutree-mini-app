import {
  BADGE_IDS,
  DAILY_ERROR_CODES,
  isBadgeId,
  type BadgeItem,
  type BadgesResponse,
  type DailyMissionClaimResponse,
  type DailyMissionId,
} from '@tubutree/shared-types';
import type { HttpClient } from '../http';
import { errorCode, errorStatus } from '../api/error-status';

export { DAILY_MISSIONS_KEY, DAILY_OFF, dailyMissionsQuery, getDailyMissions, parseDailyMissions } from './daily-api';

/** Huy hiệu (`/game/badges`) ở khoá riêng vì chỉ màn Cá nhân đọc. */
export const BADGES_KEY = ['game-badges'] as const;

export function parseBadges(body: unknown): BadgesResponse {
  const b = body as Partial<BadgesResponse> | null | undefined;
  if (!b || typeof b.enabled !== 'boolean') throw new Error('Phản hồi /game/badges không đúng dạng');
  if (!b.enabled) return { enabled: false, badges: [] };
  const rows = Array.isArray(b.badges) ? b.badges : [];
  const byId = new Map<string, BadgeItem>();
  for (const r of rows as Partial<BadgeItem>[]) {
    if (isBadgeId(r?.id) && typeof r.earned === 'boolean') byId.set(r.id, { id: r.id, earned: r.earned, earnedAt: typeof r.earnedAt === 'string' ? r.earnedAt : null });
  }
  return { enabled: true, badges: BADGE_IDS.map((id) => byId.get(id) ?? { id, earned: false, earnedAt: null }) };
}

export const getBadges = async (http: HttpClient): Promise<BadgesResponse> => parseBadges(await http.get<unknown>('/game/badges'));

export const badgesQuery = (http: HttpClient) => ({
  queryKey: BADGES_KEY,
  queryFn: () => getBadges(http),
  staleTime: 5 * 60_000,
  retry: false,
});

export const claimDailyMission = (http: HttpClient, id: DailyMissionId, deviceId: string) =>
  http.post<DailyMissionClaimResponse>(`/game/daily/${id}/claim`, { deviceId });

/** Việc giao diện cần làm khi nhận thưởng hỏng. `stale`: thẻ đang hiện trạng thái cũ, tải lại là đủ. */
export const dailyClaimErrorCopy = (kind: DailyClaimFailure): 'daily.toastStale' | 'daily.toastTooNew' | 'daily.toastError' =>
  kind === 'stale' ? 'daily.toastStale' : kind === 'tooNew' ? 'daily.toastTooNew' : 'daily.toastError';
export type DailyClaimFailure = 'stale' | 'guest' | 'tooNew' | 'disabled' | 'network';

export function classifyDailyClaimError(err: unknown): DailyClaimFailure {
  const code = errorCode(err);
  if (code === DAILY_ERROR_CODES.claimed || code === DAILY_ERROR_CODES.notDone || code === DAILY_ERROR_CODES.notToday) return 'stale';
  if (code === DAILY_ERROR_CODES.guest) return 'guest';
  if (code === DAILY_ERROR_CODES.tooNew) return 'tooNew';
  if (code === DAILY_ERROR_CODES.disabled) return 'disabled';
  const status = errorStatus(err);
  if (status === 404) return 'disabled';
  if (status === 403) return 'guest';
  return 'network';
}
