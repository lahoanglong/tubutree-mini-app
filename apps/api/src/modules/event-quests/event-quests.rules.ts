import { createHash } from 'node:crypto';
import { startOfVnDay, VN_OFFSET_MS } from '../../common/vn-time';

export const EVENT_QUESTS_ENABLED_KEY = 'event_quests.enabled';

export const QUEST_KINDS = ['ZALO_OA', 'SOCIAL', 'SHARE_WIN', 'INVITE'] as const;
export type QuestKind = (typeof QUEST_KINDS)[number];
export const QUEST_PLATFORMS = ['zalo', 'facebook', 'tiktok', 'youtube', 'instagram', 'shopee', 'lazada', 'other'] as const;
export const QUEST_PERIODS = ['ONCE', 'DAILY'] as const;

/** Mạng xã hội không có API kiểm tra theo dõi: máy chủ chỉ đòi khách mở link trước và chờ đủ chừng này (như nhiệm vụ kênh của vòng quay). */
export const OPEN_MIN_WAIT_MS = 5_000;

/** Mọi dòng sổ lượt của module này bắt đầu bằng tiền tố này; trần ngày chỉ cộng các dòng đó. */
export const BONUS_REASON_PREFIX = 'X:';
/** Đuôi lý do của lượt cấp mà máy chủ không xác minh được: tính thêm vào trần riêng `unverifiedDailyCap`. */
export const UNVERIFIED_SUFFIX = ':u';

export const questReason = (questId: string, verified: boolean) =>
  `${BONUS_REASON_PREFIX}Q:${questId}${verified ? ':v' : UNVERIFIED_SUFFIX}`;
export const QUIZ_REASON = `${BONUS_REASON_PREFIX}QUIZ`;
export const GAME_REASON = `${BONUS_REASON_PREFIX}GAME`;

/** Ngày theo giờ Việt Nam, dạng YYYY-MM-DD. */
export function vnDayKey(at: Date): string {
  return new Date(at.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** [00:00, 00:00 hôm sau) giờ Việt Nam của ngày chứa `at`. */
export function vnDayRange(at: Date): { start: Date; end: Date } {
  const start = startOfVnDay(at);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

export function periodKeyOf(period: string, at: Date): string {
  return period === 'DAILY' ? vnDayKey(at) : 'ONCE';
}

/**
 * Phần đã nhận, đọc từ khoá idempotency của các dòng sổ lượt ĐANG thuộc về một khách trong một sự kiện:
 * `xq:<sự kiện>:<khách lúc nhận>:<nhiệm vụ>:<kỳ>:<lần>`, `xquiz:` và `xgame:<sự kiện>:<khách lúc nhận>:<ngày>`.
 * Khách trong khoá có thể là tài khoản đã gộp vào khách này (gộp chỉ đổi `userId` của dòng), nên không so id đó.
 */
export function claimsOf(rows: readonly { idempotencyKey: string }[]) {
  const keys = rows.map((r) => r.idempotencyKey.split(':'));
  return {
    questTimes: (questId: string, periodKey: string): number =>
      keys.filter((k) => k[0] === 'xq' && k[3] === questId && k[4] === periodKey).length,
    /** Tài khoản đã làm bài đố được cấp lượt trong ngày; bài làm vẫn nằm ở tài khoản đó sau khi gộp. */
    quizOwner: (day: string): string | undefined => keys.find((k) => k[0] === 'xquiz' && k[3] === day)?.[2],
    gameWon: (day: string): boolean => keys.some((k) => k[0] === 'xgame' && k[3] === day),
  };
}

export interface BonusUsage {
  /** Tổng lượt thêm đã cấp hôm nay (mọi nguồn của module này). */
  usedToday: number;
  /** Phần trong đó chưa xác minh. */
  unverifiedToday: number;
}

export interface BonusCaps {
  dailyBonusCap: number;
  unverifiedDailyCap: number;
}

/** Số lượt còn cấp được hôm nay cho một lần nhận; không âm. */
export function bonusRoom(usage: BonusUsage, caps: BonusCaps, verified: boolean): number {
  const room = caps.dailyBonusCap - usage.usedToday;
  const capped = verified ? room : Math.min(room, caps.unverifiedDailyCap - usage.unverifiedToday);
  return Math.max(0, capped);
}

/** Cộng các dòng sổ lượt của hôm nay; chỉ dòng dương mang tiền tố của module này. */
export function usageOf(rows: readonly { delta: number; reason: string }[]): BonusUsage {
  let usedToday = 0;
  let unverifiedToday = 0;
  for (const r of rows) {
    if (!r.reason.startsWith(BONUS_REASON_PREFIX) || r.delta <= 0) continue;
    usedToday += r.delta;
    if (r.reason.endsWith(UNVERIFIED_SUFFIX)) unverifiedToday += r.delta;
  }
  return { usedToday, unverifiedToday };
}

/** PRNG có seed (mulberry32): cùng seed cho cùng dãy, để chọn câu hỏi và sinh món rác mà không phải lưu danh sách. */
export function seededRandom(seed: string): () => number {
  let a = createHash('sha256').update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export interface QuestSettingsView {
  dailyBonusCap: number;
  unverifiedDailyCap: number;
  quizEnabled: boolean;
  quizPerDay: number;
  quizPassScore: number;
  quizTickets: number;
  gameEnabled: boolean;
  gameTickets: number;
  gamePassScore: number;
  gameSeconds: number;
}

/** Sự kiện chưa lưu cài đặt thì dùng mặc định của bảng (chủ yêu cầu: đố 5 câu đúng ≥ 4, trò 30–45 giây). */
export const DEFAULT_QUEST_SETTINGS: QuestSettingsView = {
  dailyBonusCap: 3,
  unverifiedDailyCap: 2,
  quizEnabled: true,
  quizPerDay: 5,
  quizPassScore: 4,
  quizTickets: 1,
  gameEnabled: true,
  gameTickets: 1,
  gamePassScore: 12,
  gameSeconds: 40,
};
