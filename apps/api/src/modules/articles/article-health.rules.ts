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

/** Cờ máy tự soạn bài nháp hằng tuần và gợi ý sửa tiêu đề. */
export const AUTO_DRAFT_KEY = 'articles.auto_draft_enabled';
/** Trần tiền AI mỗi tháng (giờ VN) của việc tự soạn, tính bằng USD. */
export const AUTO_DRAFT_BUDGET_KEY = 'articles.auto_draft_monthly_budget_usd';
export const AUTO_DRAFT_BUDGET_DEFAULT = 5;
export const AUTO_DRAFT_CONFIG_RANGES: Record<string, { min: number; max: number; note: string }> = {
  [AUTO_DRAFT_BUDGET_KEY]: { min: 0, max: 100, note: 'USD mỗi tháng; 0 là không gọi AI' },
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
export type HealthReasonCode = 'TOO_NEW' | 'JUST_EDITED' | 'SAME_KEYWORD' | 'NO_IMPRESSIONS' | 'LOW_CTR' | 'NO_PRODUCT_TAP' | 'TAPS_UNMEASURED' | 'LOW_TRAFFIC' | 'LOW_VIEWS' | 'HEALTHY';

export interface HealthOptions {
  /** Cờ `articles.auto_draft_enabled`: bài đủ 28 ngày mà ít người xem thì gợi ý sửa tiêu đề thay vì báo chưa đủ dữ liệu. */
  suggestTitle?: boolean;
}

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
  /** Phần của `views` đến từ nơi (web, Mini App) đã đo lượt bấm sản phẩm suốt cả kỳ. Chỉ phần này mới nói được "không ai bấm". */
  measuredViews: number;
  productTaps: number;
  addToCarts: number;
  orders: number;
  /** null: chưa có dữ liệu Google phủ kỳ này (khác với có dữ liệu mà bằng 0). */
  google: { impressions: number; clicks: number } | null;
  /** Ba số cùng kỳ cho mọi bài, chỉ dùng để chọn bài giữ lại khi gộp: đơn 90 ngày, lượt xem và lượt bấm Google 28 ngày. */
  longOrders: number;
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

/**
 * Cụm đứng được trong từ khoá của mọi chủ đề: không nói bài về chuyện gì nên không tính khi so gần chủ đề. Từ có nghĩa khác khi đứng riêng
 * ("bao bì", "không dầu", "giá đỗ") chỉ được liệt kê trong cụm.
 */
const GENERIC_PHRASES: readonly string[] = [
  ...['cách', 'hướng dẫn', 'mẹo', 'gợi ý', 'các', 'những', 'chọn', 'cho', 'nên', 'top', 'review'],
  ...['cách làm', 'tự làm', 'làm sao', 'làm sao để', 'làm thế nào', 'làm thế nào để', 'vì sao', 'tại sao', 'bí quyết', 'kinh nghiệm', 'phân biệt'],
  ...['dấu hiệu', 'nhận biết', 'dấu hiệu nhận biết', 'công dụng', 'công dụng của', 'tác dụng', 'tác dụng của', 'lợi ích', 'lợi ích của'],
  ...['loại nào', 'loại nào tốt', 'loại nào tốt nhất', 'nào tốt', 'nào tốt nhất', 'tốt nhất', 'hiện nay', 'là gì', 'như thế nào', 'thế nào', 'bao lâu', 'có nên'],
  ...['có tốt không', 'có an toàn không', 'có hại không', 'có hiệu quả không', 'được không', 'có được không', 'nên mua', 'mua ở đâu', 'ở đâu', 'ở đâu tốt', 'uy tín'],
  ...['giá bao nhiêu', 'bao nhiêu tiền', 'bao nhiêu', 'giá rẻ', 'tại nhà', 'ở nhà', 'đơn giản', 'hiệu quả', 'an toàn', 'đúng cách', 'nhanh chóng'],
];
const phraseKeys = GENERIC_PHRASES.map((p) => keywordWords(p).join(' '));
const GENERIC: ReadonlySet<string> = new Set(phraseKeys);
/** Cho từ khoá gõ không dấu. Không dùng cho từ khoá có dấu: "chọn" và "chồn" bỏ dấu là một. */
const GENERIC_BARE: ReadonlySet<string> = new Set(phraseKeys.map(stripMarks));
const GENERIC_MAX_WORDS = Math.max(...phraseKeys.map((k) => k.split(' ').length));

/** Bỏ các cụm chung, cụm dài trước. */
function topicWords(words: readonly string[]): string[] {
  const generic = words.every((w) => w === stripMarks(w)) ? GENERIC_BARE : GENERIC;
  const out: string[] = [];
  for (let i = 0; i < words.length; ) {
    let n = Math.min(GENERIC_MAX_WORDS, words.length - i);
    while (n > 0 && !generic.has(words.slice(i, i + n).join(' '))) n--;
    if (n === 0) out.push(words[i]!);
    i += n || 1;
  }
  return out;
}

const byStrength = (a: HealthInput, b: HealthInput): number =>
  b.longOrders - a.longOrders || (b.recentClicks ?? 0) - (a.recentClicks ?? 0) || b.recentViews - a.recentViews || b.ageDays - a.ageDays || (a.id < b.id ? -1 : 1);

const isMature = (a: HealthInput): boolean => a.ageDays >= MIN_DAYS;

/** Đủ người đọc nhưng phần lớn ở kỳ chưa đo lượt bấm: 0 lượt bấm lúc này là chưa biết, không phải không có. */
const tapsUnknown = (a: HealthInput, t: HealthThresholds): boolean => a.views >= t.minViews && a.measuredViews < t.minViews;

/** 90 ngày gần như không ai thấy trên Google và cũng không ai mua hay bấm mua từ bài. Thiếu dữ liệu Google thì không bao giờ. */
const isDead = (a: HealthInput, t: HealthThresholds): boolean =>
  a.google !== null && a.unchangedDays >= HIDE_DAYS && a.google.impressions <= t.nearZeroImpressions && a.orders + a.productTaps + a.addToCarts === 0 && !tapsUnknown(a, t);

function push(map: Map<string, HealthInput[]>, key: string, row: HealthInput): void {
  const list = map.get(key);
  if (list) list.push(row);
  else map.set(key, [row]);
}

/** Chỉ mục từ khoá của cả danh sách, để chấm mỗi bài không phải so với mọi bài khác. Các nhóm xếp sẵn bài mạnh trước. */
function keywordIndex(rows: readonly HealthInput[], t: HealthThresholds) {
  const sorted = [...rows].sort((a, b) => Number(isDead(a, t)) - Number(isDead(b, t)) || byStrength(a, b));
  const words = new Map(rows.map((r) => [r.id, keywordWords(r.focusKeyword)]));
  const keyOf = (id: string): string => words.get(id)!.join(' ');
  const accents = new Map<string, Set<string>>();
  for (const { id } of rows) {
    const key = keyOf(id);
    const bare = stripMarks(key);
    if (key !== bare) accents.set(bare, (accents.get(bare) ?? new Set()).add(key));
  }
  // So có dấu ("mứt dừa" khác "mứt dứa"). Từ khoá gõ không dấu chỉ được ghép khi nó khớp đúng một từ có dấu: khớp hai từ mà vẫn ghép thì kéo hai chủ đề vào nhau.
  const groupKey = (id: string): string => {
    const bare = stripMarks(keyOf(id));
    return (accents.get(bare)?.size ?? 0) > 1 ? keyOf(id) : bare;
  };
  const groups = new Map<string, HealthInput[]>();
  for (const row of sorted) if (keyOf(row.id) !== '') push(groups, groupKey(row.id), row);
  const same = (row: HealthInput): HealthInput[] => groups.get(groupKey(row.id)) ?? [row];

  // Tiếng Việt đặt danh từ chính ở đầu ("kem chống nắng cho trẻ sơ sinh"): chỉ so cụm đầu, vì cụm sau là đối tượng hay câu hỏi mà mọi chủ đề đều dùng.
  const topicOf = (id: string): string | null => {
    const w = topicWords(words.get(id)!);
    return w.length < NEAR_WORDS ? null : w.slice(0, NEAR_WORDS).join(' ');
  };
  // Chỉ bài đứng vững mới nhận bài khác: không gộp vào bài mới, bài cũng đang chết, hay bài sắp gộp vào bài khác.
  const hosts = new Map<string, HealthInput>();
  for (const row of sorted) {
    if (!isMature(row) || isDead(row, t) || same(row).find(isMature) !== row) continue;
    const topic = topicOf(row.id);
    if (topic !== null && !hosts.has(topic)) hosts.set(topic, row);
  }
  return {
    /** Mọi bài cùng từ khoá chính, kể cả chính nó, bài mạnh trước. */
    same,
    /** Bài mạnh nhất đang đứng vững có từ khoá gần chủ đề. */
    near: (row: HealthInput): HealthInput | null => hosts.get(topicOf(row.id) ?? '') ?? null,
  };
}

/** Làm tròn xuống: 0,99% không được hiện thành "1%" khi nó đang bị báo là dưới 1%. */
const pct = (part: number, whole: number): string => `${String(Math.floor((part * 1000) / whole) / 10).replace('.', ',')}%`;

const single = (verdict: HealthVerdict, code: HealthReasonCode, text: string, mergeInto: string | null = null): HealthResult => ({ verdict, reasons: [{ code, text }], mergeInto });

function judgeOne(a: HealthInput, index: ReturnType<typeof keywordIndex>, t: HealthThresholds, o: HealthOptions): HealthResult {
  if (!isMature(a)) return single('NOT_ENOUGH_DATA', 'TOO_NEW', `Mới đăng ${a.ageDays} ngày, cần đủ ${MIN_DAYS} ngày mới kết luận.`);

  const twins = index.same(a).filter((r) => r.id !== a.id);
  const [twin, ...moreTwins] = twins.filter(isMature);
  if (twin) {
    const lead = `Cùng từ khoá chính “${a.focusKeyword!.trim()}” với bài “${twin.title}”${moreTwins.length > 0 ? ` và ${moreTwins.length} bài nữa` : ''}.`;
    return index.same(a).find(isMature) === a
      ? single('MERGE', 'SAME_KEYWORD', `${lead} Giữ bài này, gộp bài kia vào.`)
      : single('MERGE', 'SAME_KEYWORD', `${lead} Gộp bài này vào bài đó.`, twin.id);
  }
  const result = judgeAlone(a, index, t, o);
  const [young] = twins;
  if (!young) return result;
  const note = `Trùng từ khoá chính với bài mới “${young.title}”. Chờ bài đó đủ ${MIN_DAYS} ngày rồi chọn bài giữ lại.`;
  return { ...result, reasons: [...result.reasons, { code: 'SAME_KEYWORD', text: note }] };
}

/** Chấm một bài không trùng từ khoá với bài nào đã đủ 28 ngày. */
function judgeAlone(a: HealthInput, index: ReturnType<typeof keywordIndex>, t: HealthThresholds, o: HealthOptions): HealthResult {
  if (a.unchangedDays < MIN_DAYS) return single('NOT_ENOUGH_DATA', 'JUST_EDITED', `Mới sửa ${a.unchangedDays} ngày trước, chờ đủ ${MIN_DAYS} ngày để đo lại.`);

  const g = a.google;
  if (g && isDead(a, t)) {
    const lead = `${HIDE_DAYS} ngày qua Google chỉ hiện ${num(g.impressions)} lần.`;
    const near = index.near(a);
    if (near) return single('MERGE', 'NO_IMPRESSIONS', `${lead} Gộp vào bài gần chủ đề “${near.title}”.`, near.id);
    const read = a.views >= t.minViews ? ` Bài vẫn có ${num(a.views)} lượt xem từ nơi khác, đừng gỡ bài.` : '';
    return single('HIDE', 'NO_IMPRESSIONS', `${lead} Không có bài gần chủ đề để gộp.${read}`);
  }

  const fixes: HealthResult['reasons'] = [];
  const shown = g !== null && g.impressions >= t.minImpressions;
  if (shown && (g.clicks / g.impressions) * 100 < t.lowCtrPct)
    fixes.push({ code: 'LOW_CTR', text: `Google hiện ${num(g.impressions)} lần, chỉ ${num(g.clicks)} lượt bấm (${pct(g.clicks, g.impressions)}). Sửa tiêu đề và mô tả.` });
  const touches = a.productTaps + a.addToCarts;
  const untouched = touches === 0 && a.orders === 0;
  if (untouched && a.measuredViews >= t.minViews)
    fixes.push({
      code: 'NO_PRODUCT_TAP',
      text:
        a.productCount === 0
          ? `${num(a.measuredViews)} lượt xem nhưng bài chưa gắn sản phẩm nào. Gắn sản phẩm và viết đoạn dẫn.`
          : `${num(a.measuredViews)} lượt xem, chưa ai bấm thẻ sản phẩm. Sửa đoạn dẫn và sản phẩm gắn kèm.`,
    });
  if (fixes.length > 0) return { verdict: 'REFRESH', reasons: fixes, mergeInto: null };

  if (!shown && untouched && a.views >= t.minViews)
    return single('NOT_ENOUGH_DATA', 'TAPS_UNMEASURED', `${num(a.views)} lượt xem nhưng chưa đo đủ kỳ lượt bấm sản phẩm. Chưa đủ để kết luận.`);
  if (o.suggestTitle && !shown && a.views < t.minViews && a.orders === 0)
    return single('REFRESH', 'LOW_VIEWS', `${milestoneOf(a.unchangedDays) ?? MIN_DAYS} ngày qua chỉ có ${num(a.views)} lượt xem. Nên đổi tiêu đề.`);
  if (!shown && a.views < t.minViews && a.orders === 0)
    return single('NOT_ENOUGH_DATA', 'LOW_TRAFFIC', `Mới có ${num(a.views)} lượt xem${g ? `, Google hiện ${num(g.impressions)} lần` : ', chưa có dữ liệu Google'}. Chưa đủ để kết luận.`);

  const good: string[] = [];
  if (a.orders > 0) good.push(`${num(a.orders)} đơn`);
  if (touches > 0) good.push(`${num(touches)} lượt bấm sản phẩm hoặc thêm giỏ`);
  if (shown) good.push(`tỉ lệ bấm trên Google ${pct(g.clicks, g.impressions)}`);
  return single('KEEP', 'HEALTHY', `Đang ổn: ${good.join(', ')}.`);
}

/** Chấm mọi bài đang đăng. Hàm thuần: chỉ trả đề xuất, không sửa và không gỡ bài nào. */
export function judgeArticles(rows: readonly HealthInput[], thresholds: HealthThresholds, options: HealthOptions = {}): Map<string, HealthResult> {
  const index = keywordIndex(rows, thresholds);
  return new Map(rows.map((r) => [r.id, judgeOne(r, index, thresholds, options)]));
}
