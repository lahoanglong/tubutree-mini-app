/**
 * Hạng khách và chia suất theo giờ cho vòng quay (spec vong-quay-v2-20-12, A2 + A3).
 * Hạng chỉ tính ở máy chủ lúc quay, từ đơn đã giao; không trả về máy khách.
 */
export type WheelTier = 'new' | 'buyer' | 'loyal';
export const WHEEL_TIERS: readonly WheelTier[] = ['new', 'buyer', 'loyal'];

export interface TierRules {
  /** Thân thiết: số đơn đã giao trong cửa sổ. */
  loyalOrders: number;
  loyalWindowDays: number;
  /** Thân thiết: hoặc tổng tiền đơn đã giao trong cửa sổ. */
  loyalSpendVnd: number;
}

export const DEFAULT_TIER_RULES: TierRules = { loyalOrders: 3, loyalWindowDays: 180, loyalSpendVnd: 1_000_000 };

const posInt = (v: unknown, max: number): number | null =>
  Number.isInteger(v) && (v as number) > 0 && (v as number) <= max ? (v as number) : null;

/** Ngưỡng hạng trong configJson.tiers; trường nào hỏng thì dùng mặc định của trường đó. */
export function parseTierRules(raw: unknown): TierRules {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    loyalOrders: posInt(o.loyalOrders, 1000) ?? DEFAULT_TIER_RULES.loyalOrders,
    loyalWindowDays: posInt(o.loyalWindowDays, 3650) ?? DEFAULT_TIER_RULES.loyalWindowDays,
    loyalSpendVnd: posInt(o.loyalSpendVnd, 1_000_000_000) ?? DEFAULT_TIER_RULES.loyalSpendVnd,
  };
}

export interface DeliveredStats {
  deliveredAll: number;
  deliveredInWindow: number;
  spendInWindow: number;
}

/** Token Nest cho nguồn lịch sử mua ngoài Tubu (Pancake theo SĐT). Chưa có provider thì vòng quay chỉ dùng đơn Tubu. */
export const WHEEL_PURCHASE_HISTORY = Symbol('WHEEL_PURCHASE_HISTORY');

export interface WheelPurchaseHistory {
  /** Đơn đã giao của SĐT (chỉ đọc). null = không tìm thấy. Lỗi thì vòng quay bỏ qua nguồn này. */
  statsByPhone(phone: string): Promise<DeliveredStats | null>;
}

export function tierOf(s: DeliveredStats, r: TierRules): WheelTier {
  if (s.deliveredInWindow >= r.loyalOrders || s.spendInWindow >= r.loyalSpendVnd) return 'loyal';
  return s.deliveredAll > 0 ? 'buyer' : 'new';
}

export type TierWeights = Record<WheelTier, number>;

/** Bộ trọng số theo hạng của một giải; thiếu hoặc sai một hạng thì cả bộ không dùng (null = dùng trọng số chung). */
export function parseTierWeights(raw: unknown): TierWeights | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const out = {} as TierWeights;
  for (const t of WHEEL_TIERS) {
    const v = o[t];
    if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 1_000_000) return null;
    out[t] = v as number;
  }
  return out;
}

export function weightFor(p: { weight: number; tierWeights?: unknown }, tier: WheelTier): number {
  return parseTierWeights(p.tierWeights)?.[tier] ?? p.weight;
}

/** Giải có thể ra cho ít nhất một hạng: để màn khách và vòng vẽ không lộ hạng. */
export function anyTierWeight(p: { weight: number; tierWeights?: unknown }): number {
  const t = parseTierWeights(p.tierWeights);
  return t ? Math.max(...WHEEL_TIERS.map((k) => t[k])) : p.weight;
}

const HOUR = 3_600_000;

/**
 * Số suất đã mở tới thời điểm `now`: tổng chia đều theo giờ của cả sự kiện, mở thêm mỗi đầu giờ. Mốc là tổng cộng dồn nên suất giờ trước
 * chưa phát vẫn còn ở giờ sau. Giờ cuối mở đủ tổng.
 */
export function pacedAllowance(total: number, startsAt: Date, endsAt: Date, now: Date): number {
  const elapsed = now.getTime() - startsAt.getTime();
  if (elapsed < 0) return 0;
  const hours = Math.max(1, Math.ceil((endsAt.getTime() - startsAt.getTime()) / HOUR));
  const h = Math.floor(elapsed / HOUR) + 1;
  if (h >= hours) return total;
  return Math.ceil((total * h) / hours);
}
