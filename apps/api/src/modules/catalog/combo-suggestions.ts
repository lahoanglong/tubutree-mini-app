export const COMBO_SUGGESTION_MAX = 6;
export const COMBO_FILL_POOL = 24;

interface Priced {
  basePrice: number;
  salePrice: number | null;
}

const priceOf = (c: Priced) => c.salePrice ?? c.basePrice;

/**
 * Xếp món bù cho khối "Thường được mua cùng": món RẺ NHẤT mà cộng với món đang xem là chạm ngưỡng miễn phí giao đứng đầu, phần còn lại giữ
 * thứ tự vào (bán chạy). Món đang xem đã tự đủ ngưỡng, tắt ngưỡng (0) hoặc không món nào chạm được thì giữ nguyên thứ tự.
 */
export function rankComboFillers<T extends Priced>(pool: readonly T[], current: Priced, threshold: number): T[] {
  const gap = threshold - priceOf(current);
  if (!(threshold > 0) || gap <= 0) return [...pool];
  let best = -1;
  for (let i = 0; i < pool.length; i++) {
    const price = priceOf(pool[i]!);
    if (price >= gap && (best < 0 || price < priceOf(pool[best]!))) best = i;
  }
  return best < 0 ? [...pool] : [pool[best]!, ...pool.slice(0, best), ...pool.slice(best + 1)];
}
