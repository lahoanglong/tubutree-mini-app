import { formatVndDigits as num } from '../../common/format-vnd';

/** Mốc tuổi đo một bài. Dưới mốc đầu thì không kết luận; "Ẩn khỏi Google" chỉ xét ở mốc cuối. Cố định: cấu hình không được nới lỏng hai chốt an toàn này. */
export const HEALTH_MILESTONES = [28, 56, 90] as const;
export type HealthMilestone = (typeof HEALTH_MILESTONES)[number];
export const MIN_DAYS = HEALTH_MILESTONES[0];
const HIDE_DAYS = HEALTH_MILESTONES[2];

export interface HealthThresholds {
  /** Từ chừng này lượt hiện trên Google mới xét tỉ lệ bấm. */
  minImpressions: number;
  /** Tỉ lệ bấm (%) dưới mức này là thấp. */
  lowCtrPct: number;
  /** Từ chừng này lượt xem mới xét chuyện không ai bấm sản phẩm. */
  minViews: number;
  /** Trong 90 ngày, tới chừng này lượt hiện vẫn coi là gần như không có. */
  nearZeroImpressions: number;
}

export const DEFAULT_HEALTH_THRESHOLDS: HealthThresholds = {
  minImpressions: 100,
  lowCtrPct: 1,
  minViews: 50,
  nearZeroImpressions: 10,
};

export const HEALTH_CONFIG_KEYS: Readonly<Record<keyof HealthThresholds, string>> = {
  minImpressions: 'articles.health_min_impressions',
  lowCtrPct: 'articles.health_low_ctr_pct',
  minViews: 'articles.health_min_views',
  nearZeroImpressions: 'articles.health_near_zero_impressions',
};

export const HEALTH_CONFIG_RANGES: Record<string, { min: number; max: number; note: string; integer?: true }> = {
  [HEALTH_CONFIG_KEYS.minImpressions]: { min: 1, max: 1_000_000, note: 'số lượt hiện trên Google', integer: true },
  [HEALTH_CONFIG_KEYS.lowCtrPct]: { min: 0.1, max: 100, note: 'phần trăm (1 = 1%)' },
  [HEALTH_CONFIG_KEYS.minViews]: { min: 1, max: 1_000_000, note: 'số lượt xem', integer: true },
  [HEALTH_CONFIG_KEYS.nearZeroImpressions]: { min: 0, max: 10_000, note: 'số lượt hiện trên Google trong 90 ngày', integer: true },
};

export type HealthVerdict = 'KEEP' | 'REFRESH' | 'MERGE' | 'HIDE' | 'NOT_ENOUGH_DATA';
export type HealthReasonCode = 'TOO_NEW' | 'JUST_EDITED' | 'SAME_KEYWORD' | 'NO_IMPRESSIONS' | 'LOW_CTR' | 'NO_PRODUCT_TAP' | 'LOW_TRAFFIC' | 'HEALTHY';

export interface HealthInput {
  id: string;
  title: string;
  focusKeyword: string | null;
  /** Số ngày từ lúc bài lên trang. */
  ageDays: number;
  /** Số ngày từ lần đăng hoặc sửa gần nhất: số liệu chỉ nói về bản hiện tại từ mốc này. */
  unchangedDays: number;
  productCount: number;
  /** Các số trong kỳ của mốc hiện tại. */
  views: number;
  productTaps: number;
  addToCarts: number;
  orders: number;
  /** null: chưa có dữ liệu Google phủ kỳ này (khác với có dữ liệu mà bằng 0). */
  google: { impressions: number; clicks: number } | null;
  /** Hai số 28 ngày gần nhất, cùng kỳ cho mọi bài: chỉ dùng để chọn bài giữ lại khi gộp. */
  recentViews: number;
  recentClicks: number | null;
}

export interface HealthResult {
  verdict: HealthVerdict;
  reasons: { code: HealthReasonCode; text: string }[];
  /** Mã bài nên gộp vào; null khi chính bài này là bài được giữ, hoặc đề xuất không phải là gộp. */
  mergeInto: string | null;
}

export function milestoneOf(days: number): HealthMilestone | null {
  return [...HEALTH_MILESTONES].reverse().find((m) => days >= m) ?? null;
}

/** Huyền, sắc, ngã, hỏi, nặng ở dạng tổ hợp (NFD). Viết bằng mã số vì ký tự tổ hợp trần trong mã nguồn không nhìn thấy được. */
const TONES = new RegExp(`[${String.fromCharCode(0x300, 0x301, 0x303, 0x309, 0x323)}]`, 'g');

/** Chữ thường, bỏ dấu câu, dấu thanh dời về cuối từ để "khoẻ" và "khỏe" là một từ. */
function keywordWords(text: string | null): string[] {
  return (text ?? '')
    .normalize('NFD')
    .toLowerCase()
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter(Boolean)
    .map((w) => w.replace(TONES, '') + (w.match(TONES) ?? []).join(''));
}

const stripMarks = (key: string): string => key.replace(/\p{M}/gu, '').replace(/đ/g, 'd');

/** Số từ liền nhau chung để coi hai từ khoá là gần chủ đề (cùng mức với phép so từ khoá blog cũ). */
const NEAR_WORDS = 3;

const byStrength = (a: HealthInput, b: HealthInput): number =>
  (b.recentClicks ?? 0) - (a.recentClicks ?? 0) || b.recentViews - a.recentViews || b.ageDays - a.ageDays || (a.id < b.id ? -1 : 1);

function push(map: Map<string, HealthInput[]>, key: string, row: HealthInput): void {
  const list = map.get(key);
  if (list) list.push(row);
  else map.set(key, [row]);
}

/** Chỉ mục từ khoá của cả danh sách, để chấm mỗi bài không phải so với mọi bài khác. Các nhóm xếp sẵn bài mạnh trước. */
function keywordIndex(rows: readonly HealthInput[]) {
  const words = new Map<string, string[]>();
  const folded = new Map<string, HealthInput[]>();
  const runs = new Map<string, HealthInput[]>();
  const runsOf = (w: readonly string[]): Set<string> => new Set(w.slice(NEAR_WORDS - 1).map((_, i) => w.slice(i, i + NEAR_WORDS).join(' ')));
  for (const row of [...rows].sort(byStrength)) {
    const w = keywordWords(row.focusKeyword);
    words.set(row.id, w);
    if (w.length === 0) continue;
    push(folded, stripMarks(w.join(' ')), row);
    for (const run of runsOf(w)) push(runs, run, row);
  }
  const keyOf = (id: string): string => words.get(id)!.join(' ');
  return {
    /** So có dấu; chỉ bỏ dấu khi một bên gõ hoàn toàn không dấu ("mứt dừa" khác "mứt dứa", nhưng "mut dua" trùng cả hai). */
    same(row: HealthInput): HealthInput[] {
      const key = keyOf(row.id);
      if (key === '') return [];
      const bare = stripMarks(key);
      return folded.get(bare)!.filter((r) => r.id !== row.id && (key === bare || keyOf(r.id) === key || keyOf(r.id) === bare));
    },
    /** Bài mạnh nhất có từ khoá gần chủ đề. */
    near(row: HealthInput): HealthInput | null {
      const found: HealthInput[] = [];
      for (const run of runsOf(words.get(row.id)!)) {
        const best = runs.get(run)!.find((r) => r.id !== row.id);
        if (best) found.push(best);
      }
      return found.sort(byStrength)[0] ?? null;
    },
  };
}

const pct = (part: number, whole: number): string => `${String(Math.round((part / whole) * 1000) / 10).replace('.', ',')}%`;

const single = (verdict: HealthVerdict, code: HealthReasonCode, text: string, mergeInto: string | null = null): HealthResult => ({ verdict, reasons: [{ code, text }], mergeInto });

function judgeOne(a: HealthInput, index: ReturnType<typeof keywordIndex>, t: HealthThresholds): HealthResult {
  if (a.ageDays < MIN_DAYS) return single('NOT_ENOUGH_DATA', 'TOO_NEW', `Mới đăng ${a.ageDays} ngày, cần đủ ${MIN_DAYS} ngày mới kết luận.`);

  const [twin, ...moreTwins] = index.same(a);
  if (twin) {
    const lead = `Cùng từ khoá chính “${a.focusKeyword!.trim()}” với bài “${twin.title}”${moreTwins.length > 0 ? ` và ${moreTwins.length} bài nữa` : ''}.`;
    return byStrength(a, twin) < 0
      ? single('MERGE', 'SAME_KEYWORD', `${lead} Giữ bài này, gộp bài kia vào.`)
      : single('MERGE', 'SAME_KEYWORD', `${lead} Gộp bài này vào bài đó.`, twin.id);
  }

  if (a.unchangedDays < MIN_DAYS) return single('NOT_ENOUGH_DATA', 'JUST_EDITED', `Mới sửa ${a.unchangedDays} ngày trước, chờ đủ ${MIN_DAYS} ngày để đo lại.`);

  const g = a.google;
  if (g && a.unchangedDays >= HIDE_DAYS && g.impressions <= t.nearZeroImpressions && a.orders === 0) {
    const lead = `${HIDE_DAYS} ngày qua Google chỉ hiện ${num(g.impressions)} lần.`;
    const near = index.near(a);
    if (!near) return single('HIDE', 'NO_IMPRESSIONS', `${lead} Không có bài gần chủ đề để gộp.`);
    return byStrength(a, near) < 0
      ? single('MERGE', 'NO_IMPRESSIONS', `${lead} Gộp bài gần chủ đề “${near.title}” vào bài này.`)
      : single('MERGE', 'NO_IMPRESSIONS', `${lead} Gộp vào bài gần chủ đề “${near.title}”.`, near.id);
  }

  const fixes: HealthResult['reasons'] = [];
  const shown = g !== null && g.impressions >= t.minImpressions;
  if (shown && (g.clicks / g.impressions) * 100 < t.lowCtrPct)
    fixes.push({ code: 'LOW_CTR', text: `Google hiện ${num(g.impressions)} lần, chỉ ${num(g.clicks)} lượt bấm (${pct(g.clicks, g.impressions)}). Sửa tiêu đề và mô tả.` });
  const touches = a.productTaps + a.addToCarts;
  if (a.views >= t.minViews && touches === 0 && a.orders === 0)
    fixes.push({
      code: 'NO_PRODUCT_TAP',
      text:
        a.productCount === 0
          ? `${num(a.views)} lượt xem nhưng bài chưa gắn sản phẩm nào. Gắn sản phẩm và viết đoạn dẫn.`
          : `${num(a.views)} lượt xem, chưa ai bấm sản phẩm. Sửa đoạn dẫn và sản phẩm gắn kèm.`,
    });
  if (fixes.length > 0) return { verdict: 'REFRESH', reasons: fixes, mergeInto: null };

  if (!shown && a.views < t.minViews && a.orders === 0)
    return single('NOT_ENOUGH_DATA', 'LOW_TRAFFIC', `Mới có ${num(a.views)} lượt xem${g ? `, Google hiện ${num(g.impressions)} lần` : ', chưa có dữ liệu Google'}. Chưa đủ để kết luận.`);

  const good: string[] = [];
  if (a.orders > 0) good.push(`${num(a.orders)} đơn`);
  if (touches > 0) good.push(`${num(touches)} lượt bấm sản phẩm hoặc thêm giỏ`);
  if (shown) good.push(`tỉ lệ bấm trên Google ${pct(g.clicks, g.impressions)}`);
  return single('KEEP', 'HEALTHY', `Đang ổn: ${good.join(', ')}.`);
}

/** Chấm mọi bài đang đăng. Hàm thuần: chỉ trả đề xuất, không sửa và không gỡ bài nào. */
export function judgeArticles(rows: readonly HealthInput[], thresholds: HealthThresholds): Map<string, HealthResult> {
  const index = keywordIndex(rows);
  return new Map(rows.map((r) => [r.id, judgeOne(r, index, thresholds)]));
}
