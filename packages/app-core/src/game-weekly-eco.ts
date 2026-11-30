/**
 * Nhiệm vụ xanh trong tuần ở Vườn Xanh (Mini App và web dùng chung), tính hoàn toàn từ dữ liệu đã có, không thêm API hay migration:
 * - Quét đơn sàn: có ít nhất một lượt quét hợp lệ tạo trong tuần (danh sách `GET /me/external-points/claims` trang 1, mới nhất trước).
 * - Chơi game xanh: số ván mini game đã gửi thành công trong tuần: đếm trên máy theo thiết bị, gộp max từng ngày với số ván máy chủ đã nhận
 *   (`weekRuns` của `GET /game/arcade/status`, `mergeRunCounts`) để ván chơi ở web hiện ở Mini App và ngược lại.
 * - Chăm cây: số ngày chăm vườn liên tiếp dài nhất trong tuần, đọc từ các ô của dải Nhịp Sống Xanh; kỷ lục đã thấy trong tuần được nhớ trên máy theo tài khoản,
 *   vì dải chỉ tin chuỗi điểm danh của máy chủ khi lần gần nhất là hôm nay hay hôm qua, nên bỏ một ngày là các ô cũ của tuần hiện lại "chưa làm".
 * Tuần theo giờ VN, Thứ 2 đến Chủ nhật, cùng mốc với `game-week-rhythm`.
 */
import { isVnDayKey, vnDayKey, vnWeekStartKey, type RhythmCell } from './game-week-rhythm';

export type WeeklyMissionId = 'scan' | 'play' | 'care';

export interface WeeklyMission {
  id: WeeklyMissionId;
  label: string;
  progress: number;
  goal: number;
  done: boolean;
}

export const WEEKLY_GOALS: Record<WeeklyMissionId, number> = { scan: 1, play: 3, care: 5 };

export const weeklyEcoCopy = {
  title: 'Nhiệm vụ tuần',
  count: (done: number, total: number) => `${done}/${total}`,
  labels: { scan: 'Quét đơn sàn', play: 'Chơi game xanh', care: 'Chăm cây' } as Record<WeeklyMissionId, string>,
  progress: (progress: number, goal: number) => `${progress}/${goal}`,
  groupAria: (done: number, total: number) => `Nhiệm vụ tuần này, đã xong ${done} trên ${total}`,
  itemAria: (m: WeeklyMission) => (m.done ? `${m.label}: đã xong ${m.progress}/${m.goal}` : `${m.label}: ${m.progress}/${m.goal}, bấm để làm`),
  badge: 'Huy hiệu Xanh Tuần',
  badgeAria: 'Đã mở huy hiệu Xanh Tuần',
} as const;

/** Trạng thái claim còn hiệu lực: đơn đã huỷ điểm (VOIDED, REVERSED) hay hết hạn giữ (LAPSED) không tính là một lượt quét. */
const DEAD_CLAIM_STATES: ReadonlySet<string> = new Set(['VOIDED', 'REVERSED', 'LAPSED']);

export interface WeeklyClaimLike {
  createdAt: string;
  state: string;
}

/** Số lượt quét hợp lệ tạo từ Thứ 2 tuần này (giờ VN) tới hôm nay. Ngày không đọc được thì bỏ dòng đó, không ném. */
export function weekScanCount(claims: readonly WeeklyClaimLike[] | undefined, now: Date): number {
  if (!claims) return 0;
  const monday = vnWeekStartKey(now);
  const today = vnDayKey(now);
  let n = 0;
  for (const c of claims) {
    if (DEAD_CLAIM_STATES.has(c.state)) continue;
    const t = Date.parse(c.createdAt);
    if (!Number.isFinite(t)) continue;
    const key = vnDayKey(new Date(t));
    if (key >= monday && key <= today) n += 1;
  }
  return n;
}

/** Số ngày chăm vườn liên tiếp dài nhất trong các ô của tuần. */
export function longestCareRun(cells: readonly Pick<RhythmCell, 'state'>[]): number {
  let best = 0;
  let run = 0;
  for (const c of cells) {
    run = c.state === 'done' ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
}

/** Số ván đã gửi thành công theo ngày giờ VN (`YYYY-MM-DD`), chỉ giữ 14 ngày gần nhất. */
export type RunCounts = Record<string, number>;

/**
 * Bộ đếm nằm theo thiết bị, không theo tài khoản: chỉ ván máy chủ đã nhận (tài khoản đăng nhập thật) mới được ghi, nên không có ván của khách trong đó.
 * Đổi tài khoản trên cùng một máy thì dùng chung bộ đếm trong tuần (lệch nhỏ, chấp nhận để các nơi ghi ván không phải phụ thuộc phiên đăng nhập).
 */
export const WEEKLY_ECO_STORAGE_KEY = 'tubu.weekly-eco.v1';
const KEEP_DAYS = 14;
const MAX_PER_DAY = 999;
const DAY_MS = 86_400_000;

/** Đọc bộ đếm đã lưu: giá trị hỏng, sai kiểu, ngày lạ hay số âm cho bộ đếm rỗng hoặc bỏ riêng mục đó, không bao giờ ném. */
export function parseRunCounts(raw: string | null | undefined): RunCounts {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: RunCounts = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (isVnDayKey(k) && typeof v === 'number' && Number.isInteger(v) && v > 0) out[k] = Math.min(v, MAX_PER_DAY);
    }
    return out;
  } catch {
    return {};
  }
}

/** Bộ đếm sau khi ghi thêm một ván hôm nay; bỏ ngày quá 14 ngày hay ở tương lai (đồng hồ máy lệch). */
export function addRun(existing: RunCounts, now: Date): RunCounts {
  const today = vnDayKey(now);
  const oldest = vnDayKey(new Date(now.getTime() - (KEEP_DAYS - 1) * DAY_MS));
  const out: RunCounts = {};
  for (const [k, v] of Object.entries(existing)) if (k >= oldest && k <= today) out[k] = v;
  out[today] = Math.min((out[today] ?? 0) + 1, MAX_PER_DAY);
  return out;
}

/**
 * Gộp bộ đếm trên máy với số ván máy chủ đã nhận theo ngày (`weekRuns`): lấy số lớn hơn của từng ngày. Một ván thường nằm ở cả hai nên không
 * cộng; ván chơi ở thiết bị khác chỉ máy chủ có, còn ván máy chủ không ghi sổ (mini game arcade hết lượt thưởng, Chọn Chuẩn Xanh sau lượt đầu
 * của ngày) chỉ máy này có. Dữ liệu máy chủ hỏng (ngày lạ, số âm, sai kiểu) bị bỏ như `parseRunCounts`, không bao giờ ném.
 */
export function mergeRunCounts(local: RunCounts, server: Readonly<Record<string, unknown>> | null | undefined): RunCounts {
  const out: RunCounts = { ...local };
  if (!server || typeof server !== 'object') return out;
  for (const [k, v] of Object.entries(server)) {
    if (!isVnDayKey(k) || typeof v !== 'number' || !Number.isInteger(v) || v <= 0) continue;
    out[k] = Math.max(out[k] ?? 0, Math.min(v, MAX_PER_DAY));
  }
  return out;
}

/** Tổng ván từ Thứ 2 tuần này tới hôm nay. */
export function weekRunCount(counts: RunCounts, now: Date): number {
  const monday = vnWeekStartKey(now);
  const today = vnDayKey(now);
  let n = 0;
  for (const [k, v] of Object.entries(counts)) if (k >= monday && k <= today) n += v;
  return n;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

/** Ghi một ván vừa được máy chủ nhận vào bộ nhớ máy. Không có bộ nhớ hay ghi lỗi thì bỏ qua: nhiệm vụ chỉ mất một lần đếm, ván không ảnh hưởng. */
export function recordWeeklyRun(storage: StorageLike | null | undefined, now: Date = new Date()): void {
  if (!storage) return;
  try {
    storage.setItem(WEEKLY_ECO_STORAGE_KEY, JSON.stringify(addRun(parseRunCounts(storage.getItem(WEEKLY_ECO_STORAGE_KEY)), now)));
  } catch {
    // Chế độ riêng tư hay hết dung lượng: bỏ qua.
  }
}

export function readRunCounts(storage: StorageLike | null | undefined): RunCounts {
  try {
    return parseRunCounts(storage?.getItem(WEEKLY_ECO_STORAGE_KEY));
  } catch {
    return {};
  }
}

/** Khoá kỷ lục Chăm cây của tuần; thêm `.<mã tài khoản>` ở nơi gọi (cùng cách với khoá dải nhịp). */
export const WEEKLY_CARE_STORAGE_KEY = 'tubu.weekly-eco.care.v1';

/** Kỷ lục Chăm cây đã thấy trong tuần chứa `now` trên máy này; tuần khác, giá trị hỏng hay không đọc được cho 0, không bao giờ ném. */
export function readCareBest(storage: Pick<Storage, 'getItem'> | null | undefined, scope: string, now: Date): number {
  try {
    const raw = storage?.getItem(`${WEEKLY_CARE_STORAGE_KEY}.${scope}`);
    if (!raw) return 0;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 0;
    const { week, best } = parsed as { week?: unknown; best?: unknown };
    if (week !== vnWeekStartKey(now)) return 0;
    return typeof best === 'number' && Number.isInteger(best) && best > 0 ? Math.min(best, 7) : 0;
  } catch {
    return 0;
  }
}

/** Nhớ kỷ lục Chăm cây của tuần khi `run` vượt kỷ lục đã nhớ. Không có bộ nhớ hay ghi lỗi thì bỏ qua: chỉ mất khả năng giữ số ngày khi người chơi bỏ một ngày. */
export function recordCareBest(storage: StorageLike | null | undefined, scope: string, now: Date, run: number): void {
  if (!storage || !Number.isInteger(run) || run <= 0 || run <= readCareBest(storage, scope, now)) return;
  try {
    storage.setItem(`${WEEKLY_CARE_STORAGE_KEY}.${scope}`, JSON.stringify({ week: vnWeekStartKey(now), best: Math.min(run, 7) }));
  } catch {
    // Chế độ riêng tư hay hết dung lượng: bỏ qua.
  }
}

/**
 * Ván có tính cho "Chơi game xanh" không: ván của khách (chưa đăng nhập hay tài khoản chưa thật) vẫn được máy chủ nhận nhưng không có thưởng,
 * nếu đếm thì đăng nhập sau đó sẽ thấy nhiệm vụ xong mà chưa chơi ván thật nào.
 */
export function countsForWeeklyRun(noRewardReason: string | null | undefined): boolean {
  return noRewardReason !== 'NOT_LOGGED_IN' && noRewardReason !== 'NOT_REAL_USER';
}

/**
 * Lượt "Chọn Chuẩn Xanh" (`matcher`) có tính cho "Chơi game xanh" không. Máy chủ không trả lý do không thưởng như game mini, nên nơi gọi tự báo
 * phiên đã đăng nhập bằng tài khoản thật (Mini App: cùng luật `useRealUser`; web: phiên `authenticated`), cùng ý với `countsForWeeklyRun`. Bộ rỗng (cả nhóm
 * tạm hết hàng) không tính: máy chủ không coi đó là một lượt (không dùng lượt thưởng của ngày) và màn chỉ mời chọn lại.
 */
export function countsMatcherForWeeklyRun(result: { items: readonly unknown[] }, realUser: boolean): boolean {
  return realUser && result.items.length > 0;
}

/**
 * Khoá truy vấn trạng thái mini game (`gameArcadeStatusQuery`): khối Nhiệm vụ tuần đọc lại bộ đếm mỗi khi truy vấn này về, nên nơi ghi ván
 * không tự làm mới truy vấn đó (Chọn Chuẩn Xanh) làm mới khoá này ngay sau `recordWeeklyRun`.
 */
export const WEEKLY_RUN_REFRESH_KEY = ['game', 'arcade'] as const;

export interface WeeklyEcoInput {
  now: Date;
  /** Cờ `loyalty.marketplaceClaimEnabled`: tắt thì nhiệm vụ quét đơn không hiện (không hứa việc làm không được). */
  scanEnabled: boolean;
  claims: readonly WeeklyClaimLike[] | undefined;
  runCounts: RunCounts;
  cells: readonly Pick<RhythmCell, 'state'>[];
  /** Kỷ lục Chăm cây đã nhớ trong tuần (`readCareBest`): giữ nhiệm vụ đã xong khi các ô cũ của tuần hiện lại "chưa làm". */
  careBest?: number;
}

export interface WeeklyEco {
  missions: WeeklyMission[];
  doneCount: number;
  total: number;
  /** Xong mọi nhiệm vụ đang hiện: mở huy hiệu. */
  allDone: boolean;
}

const mission = (id: WeeklyMissionId, rawProgress: number): WeeklyMission => {
  const goal = WEEKLY_GOALS[id];
  const progress = Math.min(goal, Math.max(0, rawProgress));
  return { id, label: weeklyEcoCopy.labels[id], progress, goal, done: progress >= goal };
};

export function weeklyEco(input: WeeklyEcoInput): WeeklyEco {
  const { now, scanEnabled, claims, runCounts, cells, careBest = 0 } = input;
  const missions: WeeklyMission[] = [
    ...(scanEnabled ? [mission('scan', weekScanCount(claims, now))] : []),
    mission('play', weekRunCount(runCounts, now)),
    mission('care', Math.max(longestCareRun(cells), careBest)),
  ];
  const doneCount = missions.filter((m) => m.done).length;
  return { missions, doneCount, total: missions.length, allDone: doneCount === missions.length };
}
