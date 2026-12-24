import { parseTierWeights } from './event-wheel-tiers';

/** 1 điểm cơ bản = 0,01%: tỉ lệ nhập theo % được lưu thành `weight` nguyên, tổng các giải đang quay luôn là 10.000. */
export const RATE_BASIS = 10_000;

export interface RatePrize {
  id: string;
  label: string;
  weight: number;
  isActive: boolean;
  isMilestoneReward: boolean;
  totalQuota: number | null;
  claimedCount: number;
}

/** Giải còn vào được vòng quay thường: bật, không phải quà rương, còn suất, trọng số > 0 (cùng điều kiện với pickWeighted ở service quay). */
export function isInSpinPool(p: RatePrize): boolean {
  return p.isActive && !p.isMilestoneReward && p.weight > 0 && (p.totalQuota === null || p.claimedCount < p.totalQuota);
}

/** Giải quản trị đặt % được: đang bật và không phải quà rương, kể cả giải 0% hay hết suất. `ratesToWeights` đòi đúng tập này. */
export const isRateEditable = (p: Pick<RatePrize, 'isActive' | 'isMilestoneReward'>): boolean => p.isActive && !p.isMilestoneReward;

/**
 * Vòng quay đang chia trọng số theo hạng khách (`tierWeights`, xem weightFor): khi đó `weight` không phải tỉ lệ thật và % một hàng không
 * diễn tả được ba hạng, nên Campaign Manager chỉ cho xem, sửa tỉ lệ ở trang Sự kiện quay quà.
 */
export const ratesByTier = (prizes: readonly (Pick<RatePrize, 'isActive' | 'isMilestoneReward'> & { tierWeights?: unknown })[]): boolean =>
  prizes.some((p) => isRateEditable(p) && parseTierWeights(p.tierWeights) !== null);

/** Tỉ lệ trúng thực tế (%) của từng giải thường; giải ngoài vòng quay trả 0. Làm tròn 2 số lẻ. */
export function winRates(
  prizes: readonly RatePrize[],
): { id: string; label: string; weight: number; ratePct: number; setPct: number; inPool: boolean; editable: boolean; soldOut: boolean }[] {
  const pool = prizes.filter(isInSpinPool);
  const total = pool.reduce((s, p) => s + p.weight, 0);
  const setBp = basisShares(prizes.filter(isRateEditable));
  return prizes
    .filter((p) => !p.isMilestoneReward)
    .map((p) => {
      const inPool = isInSpinPool(p);
      return {
        id: p.id,
        label: p.label,
        weight: p.weight,
        inPool,
        editable: isRateEditable(p),
        soldOut: p.totalQuota !== null && p.claimedCount >= p.totalQuota,
        ratePct: inPool && total > 0 ? Math.round((p.weight / total) * 10_000) / 100 : 0,
        setPct: (setBp.get(p.id) ?? 0) / 100,
      };
    });
}

/**
 * Phần % đã đặt của mỗi giải sửa được, tính trên cả giải hết suất (khác tỉ lệ trúng thực), theo điểm cơ bản; chia dư lớn nhất để tổng đúng
 * RATE_BASIS. Quản trị bấm Lưu không sửa gì thì ghi lại đúng phần cũ, giải hết suất không bị đặt về 0, ba giải bằng nhau không thành 99,99%.
 */
function basisShares(prizes: readonly Pick<RatePrize, 'id' | 'weight'>[]): Map<string, number> {
  const total = prizes.reduce((s, p) => s + Math.max(0, p.weight), 0);
  const out = new Map<string, number>();
  if (total <= 0) return out;
  const parts = prizes.map((p) => {
    const exact = (Math.max(0, p.weight) * RATE_BASIS) / total;
    return { id: p.id, floor: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let left = RATE_BASIS - parts.reduce((s, x) => s + x.floor, 0);
  for (const x of [...parts].sort((a, b) => b.rest - a.rest)) {
    out.set(x.id, x.floor + (left-- > 0 ? 1 : 0));
  }
  return out;
}

/**
 * Đổi danh sách % quản trị nhập thành `weight`. Phải đủ mọi giải thường đang bật (không thiếu, không thừa, không trùng), mỗi % trong 0–100 và
 * tổng đúng 100. Trả lỗi bằng chữ cho quản trị đọc, hoặc `weights`.
 */
export function ratesToWeights(
  prizes: readonly Pick<RatePrize, 'id' | 'isActive' | 'isMilestoneReward'>[],
  rates: readonly { id: string; ratePct: number }[],
): { error: string } | { weights: Map<string, number> } {
  const editable = prizes.filter(isRateEditable).map((p) => p.id);
  const seen = new Set<string>();
  for (const r of rates) {
    if (seen.has(r.id)) return { error: 'Một giải bị gửi hai lần.' };
    seen.add(r.id);
  }
  if (seen.size !== editable.length || editable.some((id) => !seen.has(id))) {
    return { error: 'Phải nhập tỉ lệ cho đủ mọi giải đang bật trong vòng quay thường (giải trong rương không tính).' };
  }
  const weights = new Map<string, number>();
  let sum = 0;
  for (const r of rates) {
    if (!Number.isFinite(r.ratePct) || r.ratePct < 0 || r.ratePct > 100) return { error: 'Tỉ lệ mỗi giải phải từ 0 đến 100%.' };
    const w = Math.round(r.ratePct * 100);
    weights.set(r.id, w);
    sum += w;
  }
  if (sum !== RATE_BASIS) return { error: `Tổng tỉ lệ phải đúng 100% (đang là ${sum / 100}%).` };
  return { weights };
}

/** Tỉ lệ đơn có quà đạt mức miễn phí giao (mặc định 199.000đ); null khi chưa có đơn nào. */
export function upsellRate(total: number, reached: number): number | null {
  return total > 0 ? Math.round((reached / total) * 10_000) / 10_000 : null;
}

/** Gom số lượt quay theo ngày giờ Việt Nam, đủ `days` ngày cuối (ngày không có lượt = 0), cũ trước mới sau. */
export function dailySeries(rows: readonly { day: string; n: number }[], today: Date, days: number): { day: string; spins: number }[] {
  const by = new Map(rows.map((r) => [r.day, Number(r.n)]));
  const vn = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  return Array.from({ length: days }, (_, i) => {
    const day = vn(new Date(today.getTime() - (days - 1 - i) * 86_400_000));
    return { day, spins: by.get(day) ?? 0 };
  });
}
