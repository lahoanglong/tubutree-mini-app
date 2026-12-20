/**
 * Nhắc mua lại theo chu kỳ dùng hết của từng nhóm hàng (cờ `retention.reorder_cycle_enabled`, mặc định TẮT). Hàm thuần: service nhắc,
 * admin-config-rules và spec dùng chung, không nhập service nào.
 *
 * Mốc đã chốt: thực phẩm (hàng gian Chợ Deli) 7 ngày, nước rửa chén 30 ngày, nước giặt 45 ngày; món khác theo `reorder.default_cycle_days`
 * như tin nhắc mua lại cũ. Nhắc ở `reorder.remind_ratio` của chu kỳ (mặc định 0,8) để khách đặt kịp trước khi hết hàng.
 */
import { foldVietnamese } from '../catalog/search-text';
import { estimateCycleDays } from '../notifications/refill-cycle';

export const REORDER_CYCLE_ENABLED_KEY = 'retention.reorder_cycle_enabled';
export const REORDER_CYCLE_ZNS_KEY = 'retention.reorder_cycle_zns_enabled';
export const REORDER_CYCLE_FOOD_DAYS_KEY = 'retention.reorder_cycle_food_days';
export const REORDER_CYCLE_DISH_DAYS_KEY = 'retention.reorder_cycle_dish_days';
export const REORDER_CYCLE_LAUNDRY_DAYS_KEY = 'retention.reorder_cycle_laundry_days';
/** Hai khoá của tin nhắc mua lại cũ (LifecycleService): dùng lại để admin chỉ chỉnh một chỗ. */
export const REORDER_DEFAULT_DAYS_KEY = 'reorder.default_cycle_days';
export const REORDER_REMIND_RATIO_KEY = 'reorder.remind_ratio';

export const REORDER_CYCLE_DAYS_MIN = 1;
export const REORDER_CYCLE_DAYS_MAX = 120;
/** Mua nhiều đơn vị kéo dài chu kỳ nhưng không quá trần này; thực phẩm tươi có trần riêng vì để lâu thì hỏng. */
export const REORDER_CYCLE_CAP_DAYS = 90;
export const REORDER_FOOD_CAP_DAYS = 14;
export const REORDER_GRACE_MIN_DAYS = 2;
export const REORDER_GRACE_MAX_DAYS = 7;
/** Cùng khoảng với kiểm tra lúc lưu của SystemConfigService cho hai khoá `reorder.*` cũ: giá trị admin lưu được thì luôn được dùng. */
export const REORDER_RATIO_MIN = 0.1;
export const REORDER_RATIO_MAX = 1;
export const REORDER_DEFAULT_DAYS_MAX = 365;

export type ReorderCycleKind = 'FOOD' | 'DISH' | 'LAUNDRY' | 'DEFAULT';

export interface ReorderCycleConfig {
  foodDays: number;
  dishDays: number;
  laundryDays: number;
  defaultDays: number;
  ratio: number;
}

export const REORDER_CYCLE_DEFAULTS: Readonly<ReorderCycleConfig> = Object.freeze({
  foodDays: 7,
  dishDays: 30,
  laundryDays: 45,
  defaultDays: 30,
  ratio: 0.8,
});

const DAY_MS = 864e5;

export const isReorderCycleDays = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= REORDER_CYCLE_DAYS_MIN && v <= REORDER_CYCLE_DAYS_MAX;

export const isReorderRatio = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= REORDER_RATIO_MIN && v <= REORDER_RATIO_MAX;

/** Giá trị lạ trong cấu hình rơi về mặc định: một ô gõ nhầm không được làm hỏng cả lượt nhắc. */
export function readReorderCycleConfig(get: (key: string) => unknown): ReorderCycleConfig {
  const d = REORDER_CYCLE_DEFAULTS;
  const days = (key: string, fallback: number) => {
    const v = get(key);
    return isReorderCycleDays(v) ? v : fallback;
  };
  const defaultDays = get(REORDER_DEFAULT_DAYS_KEY);
  const ratio = get(REORDER_REMIND_RATIO_KEY);
  return {
    foodDays: days(REORDER_CYCLE_FOOD_DAYS_KEY, d.foodDays),
    dishDays: days(REORDER_CYCLE_DISH_DAYS_KEY, d.dishDays),
    laundryDays: days(REORDER_CYCLE_LAUNDRY_DAYS_KEY, d.laundryDays),
    defaultDays:
      typeof defaultDays === 'number' && Number.isInteger(defaultDays) && defaultDays >= 1 && defaultDays <= REORDER_DEFAULT_DAYS_MAX ? defaultDays : d.defaultDays,
    ratio: isReorderRatio(ratio) ? ratio : d.ratio,
  };
}

// Chỉ nước rửa chén/bát: muối và gel cho máy rửa chén dùng hàng tháng trời, xếp vào đây thì bị nhắc quá sớm.
const DISH_RE = /\bnuoc rua (chen|bat)\b/;
const LAUNDRY_RE = /\b(nuoc|bot|vien) giat\b/;

export function classifyReorderItem(
  item: { productName: string; variationName?: string | null; storefrontId: string | null },
  foodStorefrontId: string | null | undefined,
): ReorderCycleKind {
  if (foodStorefrontId && item.storefrontId === foodStorefrontId) return 'FOOD';
  const text = foldVietnamese(`${item.productName ?? ''} ${item.variationName ?? ''}`);
  // Tên nhắc cả hai nhóm ("… tặng kèm nước giặt"): món chính đứng trước quà kèm, nên nhóm nêu trước thắng.
  const laundry = text.search(LAUNDRY_RE);
  const dish = text.search(DISH_RE);
  if (laundry < 0 && dish < 0) return 'DEFAULT';
  if (dish < 0) return 'LAUNDRY';
  if (laundry < 0) return 'DISH';
  return dish < laundry ? 'DISH' : 'LAUNDRY';
}

/**
 * Số ngày một dòng đơn dùng hết. Nước rửa chén/giặt dạng can lớn dùng lâu hơn mốc nhóm: lấy số lớn hơn giữa mốc nhóm và ước lượng theo
 * dung tích của nhắc Refill (chai 500ml ~21 ngày, can 3,8L ~45 ngày). Mỗi đơn vị thêm kéo dài thêm nửa chu kỳ (dùng lần lượt).
 */
export function reorderCycleDays(kind: ReorderCycleKind, cfg: ReorderCycleConfig, line: { volumeMl: number | null; quantity: number }): number {
  const byVolume = line.volumeMl ? estimateCycleDays({ volumeMl: line.volumeMl }) : 0;
  const base =
    kind === 'FOOD' ? cfg.foodDays : kind === 'DISH' ? Math.max(cfg.dishDays, byVolume) : kind === 'LAUNDRY' ? Math.max(cfg.laundryDays, byVolume) : cfg.defaultDays;
  const qty = Number.isFinite(line.quantity) && line.quantity >= 1 ? Math.floor(line.quantity) : 1;
  const total = base + (qty - 1) * Math.round(base / 2);
  return Math.min(kind === 'FOOD' ? Math.max(REORDER_FOOD_CAP_DAYS, base) : Math.max(REORDER_CYCLE_CAP_DAYS, base), total);
}

/** Hạn bù sau mốc nhắc: lượt chạy lỡ một hai ngày vẫn nhắc kịp; chu kỳ ngắn thì hạn bù ngắn (nhắc rau sau hai tuần là vô nghĩa). */
export function reorderGraceDays(cycleDays: number): number {
  return Math.min(REORDER_GRACE_MAX_DAYS, Math.max(REORDER_GRACE_MIN_DAYS, Math.ceil(cycleDays / 3)));
}

export function reorderCycleTiming(deliveredAt: Date, cycleDays: number, ratio: number): { remindAt: Date; lapsesAt: Date } {
  const remindAt = new Date(deliveredAt.getTime() + cycleDays * ratio * DAY_MS);
  return { remindAt, lapsesAt: new Date(remindAt.getTime() + reorderGraceDays(cycleDays) * DAY_MS) };
}

export type ReorderCycleState = 'NOT_YET' | 'DUE' | 'LAPSED';

export function reorderCycleState(deliveredAt: Date, cycleDays: number, ratio: number, now: Date): ReorderCycleState {
  const t = reorderCycleTiming(deliveredAt, cycleDays, ratio);
  if (now.getTime() < t.remindAt.getTime()) return 'NOT_YET';
  return now.getTime() > t.lapsesAt.getTime() ? 'LAPSED' : 'DUE';
}

/**
 * Cửa sổ thô của truy vấn (mỗi dòng lọc lại bằng reorderCycleState): giao trước `dueBefore` (mốc nhắc sớm nhất có thể) và sau `oldest`
 * (hết hạn bù của chu kỳ dài nhất). `createdFloor` chặn dưới ngày đặt để truy vấn đi qua chỉ mục (status, createdAt): đơn không giao trễ
 * hơn 60 ngày sau khi đặt (chặn theo chỉ mục orders(createdAt)). Nhờ vậy mỗi lượt chỉ đọc vài tháng đơn gần nhất, không quét cả lịch sử.
 *
 * Hàng thực phẩm (nhiều món mỗi đơn, chu kỳ ngắn) có cửa sổ riêng `food`: chỉ đọc dòng có thể đang tới hạn, không để dòng chưa tới hay đã
 * quá hạn bù chiếm chỗ đọc của khách khác. Món khác dùng cửa sổ `other`, mở từ mốc nhắc sớm nhất của ba nhóm không phải thực phẩm.
 */
export interface ReorderCycleQueryWindow {
  dueBefore: Date;
  oldest: Date;
  createdFloor: Date;
  food: { dueBefore: Date; oldest: Date };
  other: { dueBefore: Date; oldest: Date };
}

export function reorderCycleQueryWindow(now: Date, cfg: ReorderCycleConfig): ReorderCycleQueryWindow {
  const t = now.getTime();
  const ago = (days: number) => new Date(t - days * DAY_MS);
  const minDays = Math.min(cfg.foodDays, cfg.dishDays, cfg.laundryDays, cfg.defaultDays);
  const maxDays = Math.max(REORDER_CYCLE_CAP_DAYS, cfg.foodDays, cfg.dishDays, cfg.laundryDays, cfg.defaultDays);
  const oldest = ago(maxDays * cfg.ratio + REORDER_GRACE_MAX_DAYS);
  // Chu kỳ thực phẩm dài nhất có thể (reorderCycleDays: mua nhiều đơn vị chạm trần max(14, mốc thực phẩm)).
  const foodMax = Math.max(REORDER_FOOD_CAP_DAYS, cfg.foodDays);
  return {
    dueBefore: ago(minDays * cfg.ratio),
    oldest,
    createdFloor: new Date(oldest.getTime() - 60 * DAY_MS),
    food: { dueBefore: ago(cfg.foodDays * cfg.ratio), oldest: ago(foodMax * cfg.ratio + reorderGraceDays(foodMax)) },
    other: { dueBefore: ago(Math.min(cfg.dishDays, cfg.laundryDays, cfg.defaultDays) * cfg.ratio), oldest },
  };
}

export interface ReorderDueLine {
  variationId: string;
  productName: string;
  remindAt: Date;
}

/** Một tin mỗi khách: món tới hạn sớm nhất dẫn tin (nút mua lại mở đúng món đó), các món khác chỉ được đếm. */
export function pickReorderLead<T extends ReorderDueLine>(lines: readonly T[]): { lead: T; label: string } {
  const sorted = [...lines].sort((a, b) => a.remindAt.getTime() - b.remindAt.getTime() || a.variationId.localeCompare(b.variationId));
  const lead = sorted[0]!;
  const more = sorted.length - 1;
  return { lead, label: more > 0 ? `${lead.productName} và ${more} món khác` : lead.productName };
}
