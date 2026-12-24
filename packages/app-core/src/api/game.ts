import type { GameWeekRuns } from '@tubutree/shared-types';
import type { HttpClient } from '../http';
import { errorCode, errorStatus } from './error-status';
import type { ArcadeGameId, ArcadeWindowId } from '../arcade/arcade-config';
import type { CheckInResult, PointsBlocked } from './loyalty';

export interface GameProfile {
  totalSeeds: number;
  streakDays: number;
  treeStage: number;
  treeHealth?: 'HEALTHY' | 'WILTED' | 'DEAD';
  streakFreezes: number;
  lastDewAt: string | null;
  lastCheckInAt: string | null;
  /** Target đã chuẩn hoá như lúc tưới: hồ sơ cũ chưa tưới giọt nào hiện bậc đầu của thang, không phải 600. */
  ecoImpact: { progress: number; target: number; treeType: string; treesPlanted: number } | null;
  /** §streak-repair: chuỗi vừa mất, còn trong cửa sổ hồi sinh (xem streakRepairable). */
  brokenStreakDays?: number;
  streakRepairCost?: number;
  streakRepairable?: boolean;
  /** Giá các món tiêu giọt nước/Điểm Xanh — BE là nguồn chân lý, FE chỉ hiển thị (không chép cứng). */
  streakFreezeCost?: number;
  /** Điểm Xanh cho 1 lượt góp quỹ trồng cây. */
  treePointsPrice?: number;
  tankCapacity?: number;
  /** Điểm Xanh cho 1 lượt quay (game.spin_buy_cost_points). */
  spinCostPoints?: number;
  /** Lượt quay tặng còn lại (thưởng giới thiệu). */
  bonusSpins?: number;
  /** 💧 mỗi lần điểm danh, hứng sương, thưởng ngày 7 của chuỗi, câu đố trả lời sai: hiện trước khi khách bấm. */
  dailyLoginSeeds?: number;
  dewSeeds?: number;
  streak7Seeds?: number;
  quizWrongSeeds?: number;
  /** Số câu đố đã làm hôm nay (giờ VN): phân biệt "đã làm xong" với "chưa có câu" khi danh sách câu rỗng. */
  quizAnsweredToday?: number;
  /** 💧 quà một lần của lần điểm danh đầu tiên; 0 khi đã điểm danh. */
  firstCheckinBonus?: number;
  /** 💧 cần để thu hoạch cây đang trồng, và cây kế tiếp sau khi thu hoạch (thang game.tree_target_ladder). */
  currentTreeTarget?: number;
  nextTreeTarget?: number;
  /** Cây đã đủ nước từ trước (hồ sơ cũ tưới vượt đích): thu hoạch bằng `waterTree(0)`, không cần thêm giọt nào. */
  harvestReady?: boolean;
  /** Nước thưởng đơn giao thành công: số giọt mỗi đơn, trần tuần (giờ VN, thứ Hai đến Chủ nhật) và phần đã nhận tuần này. null/thiếu = API cũ. */
  orderWater?: { perOrder: number; weeklyCap: number; weeklyGranted: number; claimedNow?: number } | null;
}
export type { CheckInResult };
export interface QuizItem {
  id: string;
  question: string;
  options: string[];
  category: string;
  difficulty: number;
  waterReward: number;
}
export interface AnswerResult {
  isCorrect: boolean;
  correct: number;
  waterEarned: number;
  explanation: string | null;
}
export interface DewResult {
  seedsEarned: number;
  totalSeeds: number;
}
export interface StreakFreezeResult {
  /** true: kết quả đã lưu của lượt trước (khoá cũ), không phải lượt mua mới. */
  replayed?: boolean;
  streakFreezes: number;
  totalSeeds: number;
}
export interface StreakRepairResult {
  repaired: boolean;
  streakDays: number;
  totalSeeds: number;
}
export interface SpinResult {
  /** true: kết quả của lượt trước (khoá cũ), không phải lượt quay mới. */
  replayed?: boolean;
  prize: {
    id: string;
    name: string;
    rewardType: string;
    value: number;
    coupon?: { code: string; minOrder: number; expiresAt: string };
  };
}
export interface LeaderRow {
  rank: number;
  nickname: string;
  streak: number;
  treesPlanted: number;
}
export interface MissionItem {
  code: string;
  /** Loại nhiệm vụ để chọn nút "Làm ngay" cho nhiệm vụ quản trị thêm (mã của chúng không cố định). */
  kind?: 'CHECKIN_STREAK' | 'ORDER_COUNT' | 'REVIEW_COUNT' | 'INVITE_COUNT' | null;
  title: string;
  description?: string;
  rewardPoints: number;
  progress: number;
  goal: number;
  completed: boolean;
  /** A1-02: đã nhận thưởng cho chu kỳ hiện tại chưa (mission_progress). */
  claimed: boolean;
  /** 'GUEST' = khách vãng lai chưa nhận được Điểm Xanh: không hứa `rewardPoints`, mời đăng nhập Zalo; tiến độ vẫn tính. */
  pointsBlocked?: PointsBlocked;
}
export interface ClaimMissionResult {
  claimed: boolean;
  rewardPoints: number;
  couponCode: string | null;
}

export const getGameProfile = (http: HttpClient) => http.get<GameProfile>('/game/profile');
/** Một nút cho cả Điểm Xanh và giọt nước: cùng POST /me/daily-check-in với trang Điểm Xanh. */
export const checkIn = (http: HttpClient) => http.post<CheckInResult>('/me/daily-check-in');
export const collectDew = (http: HttpClient) => http.post<DewResult>('/game/dew/collect');
/** Như `spin`: mỗi lượt mua là một lần trừ giọt nước thật, gửi lại sau khi mất phản hồi phải dùng đúng khoá cũ. */
export const buyStreakFreeze = (http: HttpClient, idempotencyKey: string) =>
  http.post<StreakFreezeResult>('/game/streak-freeze/buy', undefined, { headers: { 'Idempotency-Key': idempotencyKey } });
export const repairStreak = (http: HttpClient) =>
  http.post<StreakRepairResult>('/game/streak/repair');
/** Nơi gọi giữ khoá cho mỗi ý định quay: gửi lại sau khi mất phản hồi phải dùng đúng khoá cũ, vì lần trước có thể đã trừ điểm. */
export const spin = (http: HttpClient, idempotencyKey: string) =>
  http.post<SpinResult>('/game/spin', undefined, { headers: { 'Idempotency-Key': idempotencyKey } });
export const getTodayQuiz = (http: HttpClient) => http.get<QuizItem[]>('/game/quiz/today');
export const answerQuiz = (http: HttpClient, id: string, choice: number) =>
  http.post<AnswerResult>(`/game/quiz/${id}/answer`, { choice });
export interface HarvestSpecies {
  name: string;
  emoji: string;
  rarity: 'COMMON' | 'RARE' | 'LEGENDARY';
  ecoFact: string | null;
}
/** 'OFF': admin tắt mã thu hoạch (trần ngày hoặc tháng bằng 0), không phải "hôm nay/tháng này đã đủ". */
export type HarvestCouponCap = 'DAY' | 'MONTH' | 'OFF';
/** Lý do không phát thưởng thu hoạch: 'GUEST' = chưa đăng nhập Zalo/SĐT nên không nhận mã và điểm cây mầm. */
export type HarvestRewardBlocked = 'GUEST';
export interface HarvestCouponTerms {
  code: string;
  /** Giá trị giảm (đ). */
  value: number;
  /** Đơn tối thiểu (đ) để dùng mã. */
  minOrder: number;
  /** Hạn dùng, ISO. */
  expiresAt: string;
}
export interface HarvestReward {
  coupon?: string;
  /** Mọi mã cấp trong lần tưới (một lần tưới có thể thu hoạch nhiều cây); `coupon` là mã đầu tiên. */
  coupons?: string[];
  /** Mệnh giá, đơn tối thiểu và hạn của từng mã (API cũ không trả). */
  couponTerms?: HarvestCouponTerms[];
  certificate?: string;
  species?: HarvestSpecies;
  /** Điểm Xanh thưởng cây mầm (lần thu hoạch đầu tiên); lần đó không có mã và không ghi góp quỹ cây. */
  points?: number;
  /** Lần tưới có thu hoạch cây mầm (cây đầu tiên, nhận điểm thay mã, không góp quỹ cây). Cây có `certificate` là cây góp quỹ thật. */
  sprout?: boolean;
}
export interface ShareHarvestResult {
  shared: true;
  alreadyShared: boolean;
}
/** Khách tự chia sẻ thành tích thu hoạch lên Cộng đồng (chỉ web); nội dung do máy chủ dựng. */
export const shareHarvest = (http: HttpClient) => http.post<ShareHarvestResult>('/game/harvest/share');
export const waterTree = (http: HttpClient, drops: number) =>
  http.post<{
    progress: number;
    target: number;
    harvested: boolean;
    treesPlanted: number;
    revivedFromDead?: boolean;
    /** Lần thu hoạch có cây nhưng không cấp mã vì chạm trần mã theo ngày hoặc theo tháng, hoặc mã đang tắt. */
    couponCapped?: HarvestCouponCap;
    rewardBlocked?: HarvestRewardBlocked;
    reward?: HarvestReward;
  }>('/game/tree/water', { drops });
/**
 * Góp 1 cây vào quỹ trồng cây (PlantedTree) bằng Điểm Xanh: BE lấy điểm có hạn trước, thiếu thì lấy điểm không hết hạn.
 * Mỗi lượt góp là một lần trừ điểm thật, nên kèm Idempotency-Key: gửi lại cùng key (chạm đúp, thử lại sau lỗi mạng
 * khi server đã xử lý xong) nhận lại đúng kết quả cũ thay vì trừ điểm lần nữa.
 */
export const buyTree = (http: HttpClient, idempotencyKey: string) =>
  http.post<{
    certificateCode: string;
    treeType: string;
    cost: number;
    pointsUsed: number;
    pointsUsedConverted: number;
  }>('/game/tree/buy', undefined, { headers: { 'Idempotency-Key': idempotencyKey } });
export const getLeaderboard = (http: HttpClient) => http.get<LeaderRow[]>('/game/leaderboard');
export const getMissions = (http: HttpClient) => http.get<MissionItem[]>('/game/missions');
/** A1-02: nhận thưởng nhiệm vụ đã đạt điều kiện (idempotent — server chặn nhận trùng). */
export const claimMission = (http: HttpClient, code: string) =>
  http.post<ClaimMissionResult>(`/game/missions/${code}/claim`);

export interface PlantedTreeItem {
  certificateCode: string;
  treeType: string;
  status: 'PLEDGED' | 'PLANTED';
  region: string | null;
  pledgedAt: string;
  plantedAt: string | null;
}
export interface Forest {
  count: number;
  plantedCount: number;
  trees: PlantedTreeItem[];
}
export const getForest = (http: HttpClient) => http.get<Forest>('/game/forest');

export interface CommunityState {
  goal: {
    id: string;
    title: string;
    region: string;
    targetDrops: number;
    currentDrops: number;
    treesToPlant: number;
    status: 'ACTIVE' | 'FULFILLING' | 'DONE';
  } | null;
  myDrops: number;
  pct: number;
}
export const getCommunity = (http: HttpClient) => http.get<CommunityState>('/game/community');

export interface CodexEntry {
  id: string;
  name: string;
  rarity: 'COMMON' | 'RARE' | 'LEGENDARY';
  emoji: string;
  region: string | null;
  owned: boolean;
  count: number;
  story: string | null;
  ecoFact: string | null;
}
export const getCollection = (http: HttpClient) => http.get<CodexEntry[]>('/game/collection');

export interface Season {
  id: string;
  name: string;
  theme: string | null;
  region: string | null;
  startAt: string;
  endAt: string;
  featuredSpecies: {
    id: string;
    name: string;
    emoji: string;
    rarity: 'COMMON' | 'RARE' | 'LEGENDARY';
  }[];
}
export interface SeasonLeaderRow {
  rank: number;
  nickname: string;
  drops: number;
}
export const getSeason = (http: HttpClient) => http.get<Season | null>('/game/season');
export const getSeasonLeaderboard = (http: HttpClient) =>
  http.get<SeasonLeaderRow[]>('/game/season/leaderboard');

export interface GardenPlot {
  id: string | null;
  slot: number;
  isHome: boolean;
  treeType: string;
  speciesId: string | null;
  progress: number;
  target: number;
  treeStage: number;
  treesPlanted: number;
  treeHealth: 'HEALTHY' | 'WILTED' | 'DEAD';
}
export interface Garden {
  plots: GardenPlot[];
  maxPlots: number;
  nextUnlock: { slot: number; seedCost: number } | null;
}
export const getGarden = (http: HttpClient) => http.get<Garden>('/game/garden');
/** Mở lô đất bằng giọt nước — mở bằng xu cũ đã ngừng (đã gộp vào Điểm Xanh). */
export const unlockPlot = (http: HttpClient, slot?: number) =>
  http.post<GardenPlot>('/game/garden/unlock', { currency: 'SEEDS', ...(slot ? { slot } : {}) });
export const waterPlot = (http: HttpClient, plotId: string, drops: number) =>
  http.post<{
    progress: number;
    target: number;
    harvested: boolean;
    treesPlanted: number;
    revivedFromDead: boolean;
    couponCapped?: HarvestCouponCap;
    rewardBlocked?: HarvestRewardBlocked;
    reward?: HarvestReward;
  }>(`/game/garden/plot/${plotId}/water`, { drops });

export interface SeasonPassReward {
  type: 'SEEDS' | 'POINTS';
  amount: number;
}
export interface SeasonPassTier {
  tier: number;
  xpRequired: number;
  free: SeasonPassReward;
  premium: SeasonPassReward;
  unlocked: boolean;
  claimedFree: boolean;
  claimedPremium: boolean;
}
export interface SeasonPassState {
  active: boolean;
  seasonTitle?: string;
  xp?: number;
  premiumEligible?: boolean;
  tiers?: SeasonPassTier[];
  /** 'GUEST' = khách vãng lai chưa nhận được Điểm Xanh: bậc thưởng Điểm Xanh không hứa số điểm, không có nút nhận; giọt nước vẫn nhận. */
  pointsBlocked?: PointsBlocked;
}
export const fetchSeasonPass = (http: HttpClient) => http.get<SeasonPassState>('/game/season-pass');
export const claimSeasonPass = (http: HttpClient, tier: number, track: 'free' | 'premium') =>
  http.post<{ claimed: boolean; reward: SeasonPassReward }>('/game/season-pass/claim', {
    tier,
    track,
  });

export interface Friend {
  id: string;
  nickname: string;
  giftedToday: boolean;
}
export const getFriends = (http: HttpClient) => http.get<Friend[]>('/game/friends');
export const giftWater = (http: HttpClient, recipientId: string) =>
  http.post<{ amount: number; recipientId: string }>(`/game/gift/${recipientId}`);

export type ArcadeReason = 'DAILY_CAP' | 'TOO_FAST' | 'NOT_REAL_USER' | 'DISABLED' | 'LOW_SCORE';
export interface ArcadeCompleteBody {
  gameId: ArcadeGameId;
  score: number;
  durationMs: number;
  /** Mã ván máy chủ cấp ở `startArcade` lúc bấm Chơi; thiếu hoặc quá 10 phút thì máy chủ từ chối (400), dùng lại thì 409. */
  runId: string;
}
export interface ArcadeStartResult {
  runId: string;
  startedAt: string;
  expiresAt: string;
}
export interface ArcadeCompleteResult {
  gameId: ArcadeGameId;
  score: number;
  bestScore: number;
  isNewBest: boolean;
  rewarded: boolean;
  /** null khi ván được thưởng. Mọi lý do khác vẫn cập nhật kỷ lục. 'TOO_FAST' chỉ còn do máy chủ bản cũ trả: bản mới thay bằng HTTP 409 (mã ván đã dùng). */
  reason: ArcadeReason | null;
  waterEarned: number;
  pointsEarned: number;
  totalSeeds: number;
  /** Số lượt thưởng đã dùng hôm nay SAU ván này, và trần tại lúc hoàn thành ván. */
  used: number;
  cap: number;
  window: ArcadeWindowId | null;
  windowBonus: boolean;
}
export interface ArcadeGameStatus {
  bestScore: number;
  plays: number;
  used: number;
  cap: number;
}
export interface ArcadeStatus {
  games: Record<ArcadeGameId, ArcadeGameStatus>;
  window: ArcadeWindowId | null;
  windowBonus: boolean;
  nextWindowAt: string | null;
  quizClaimed: boolean;
  /** Ván máy chủ đã nhận theo ngày VN của tuần này (xem `GameWeekRuns`); vắng khi chưa là user thật hay máy chủ cũ. */
  weekRuns?: GameWeekRuns;
}
export type { HomeQuizResult } from './home-quiz';
/** Xin mã ván lúc khách bấm Chơi (công khai: khách chưa đăng nhập cũng xin được, để đăng nhập xong vẫn nhận thưởng ván đó). */
/** Mã lỗi của 409 "mã ván đã dùng" (khớp ARCADE_RUN_USED_CODE của apps/api game-arcade.constants.ts). */
export const ARCADE_RUN_USED_CODE = 'ARCADE_RUN_USED';

/**
 * Máy chủ từ chối chính ván này, gửi lại cùng mã vẫn bị từ chối nên không mời thử lại: 400 (điểm, mã thiếu, sai, hết hạn) hoặc 409 mang mã
 * ARCADE_RUN_USED. 409 khác (hồ sơ game đang cập nhật, xung đột giao dịch) là lỗi tạm: giao dịch đã quay lui, mã chưa dùng, thử lại được.
 */
export const isArcadeRunRejected = (err: unknown): boolean => {
  const status = errorStatus(err);
  return status === 400 || (status === 409 && errorCode(err) === ARCADE_RUN_USED_CODE);
};

/** 409 ARCADE_RUN_USED thường là lần gửi trước đã ghi mà phản hồi bị mất: client làm mới Giọt nước và Điểm Xanh. */
export const isArcadeRunReplayed = (err: unknown): boolean => errorStatus(err) === 409 && errorCode(err) === ARCADE_RUN_USED_CODE;

export const startArcade = (http: HttpClient, gameId: ArcadeGameId) => http.post<ArcadeStartResult>('/game/arcade-start', { gameId });
/**
 * Mỗi lời gọi là một ván: máy chủ chặn gửi lại cùng `runId` (409), nhưng nơi gọi vẫn nên tự gửi đúng một lần cho mỗi ván. Chỉ gửi bốn trường của hợp đồng,
 * để đưa nguyên kết quả của `mountArcade` vào cũng không mang thêm trường lạ.
 */
export const completeArcade = (http: HttpClient, body: ArcadeCompleteBody) =>
  http.post<ArcadeCompleteResult>('/game/arcade-complete', {
    gameId: body.gameId,
    score: body.score,
    durationMs: body.durationMs,
    runId: body.runId,
  });
export const getArcadeStatus = (http: HttpClient) => http.get<ArcadeStatus>('/game/arcade/status');
export { completeHomeQuiz } from './home-quiz';
