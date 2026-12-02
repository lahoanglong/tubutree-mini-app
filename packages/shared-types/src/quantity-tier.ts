/**
 * "Mua nhiều giảm sâu": bậc giảm theo số lượng của MỘT dòng giỏ (một phân loại). Mua từ `minQty` sản phẩm thì mỗi sản phẩm của dòng giảm
 * `discountPct`% trên giá đang bán. API giỏ/thanh toán và hai app cùng dùng các hàm dưới đây nên số giảm khách thấy là số máy chủ trừ.
 */
export interface QuantityTier {
  minQty: number;
  discountPct: number;
}

/** Bậc thấp nhất: mua 1 thì không có gì để "mua nhiều". */
export const QUANTITY_TIER_MIN_QTY = 2;
/** Trần số lượng của một bậc, cùng trần một dòng giỏ (MAX_ITEM_QUANTITY của API). */
export const QUANTITY_TIER_MAX_QTY = 999;
export const QUANTITY_TIER_MIN_PCT = 1;
/** Trần giảm của một bậc: chồng với mã giảm giá và giảm hạng nên giữ dưới mức lỗ vốn. */
export const QUANTITY_TIER_MAX_PCT = 30;
export const QUANTITY_TIERS_MAX_COUNT = 5;

const isTierShape = (t: unknown): t is { minQty: unknown; discountPct: unknown } =>
  typeof t === 'object' && t !== null && !Array.isArray(t) && 'minQty' in t && 'discountPct' in t;

const validQty = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= QUANTITY_TIER_MIN_QTY && n <= QUANTITY_TIER_MAX_QTY;
const validPct = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= QUANTITY_TIER_MIN_PCT && n <= QUANTITY_TIER_MAX_PCT;

/**
 * Đọc bậc từ cột JSON của sản phẩm hay cấu hình (dữ liệu có thể cũ hoặc sửa tay): bỏ bậc sai hình dạng hay ngoài biên, sắp theo `minQty`,
 * trùng `minQty` thì giữ bậc giảm nhiều hơn, và bỏ bậc không giảm nhiều hơn bậc đứng trước (mua thêm mà giảm ít đi là sai). Không ném lỗi:
 * dữ liệu hỏng thì coi như không có bậc, giỏ vẫn tính đúng giá thường. Kiểm chặt lúc ghi dùng `quantityTiersProblem`.
 */
export function parseQuantityTiers(raw: unknown): QuantityTier[] {
  if (!Array.isArray(raw)) return [];
  const best = new Map<number, number>();
  for (const t of raw) {
    if (!isTierShape(t) || !validQty(t.minQty) || !validPct(t.discountPct)) continue;
    best.set(t.minQty, Math.max(best.get(t.minQty) ?? 0, t.discountPct));
  }
  const out: QuantityTier[] = [];
  for (const [minQty, discountPct] of [...best].sort((a, b) => a[0] - b[0])) {
    if (out.length > 0 && discountPct <= out[out.length - 1]!.discountPct) continue;
    out.push({ minQty, discountPct });
    if (out.length === QUANTITY_TIERS_MAX_COUNT) break;
  }
  return out;
}

/**
 * Kiểm chặt danh sách bậc trước khi ghi (admin sửa sản phẩm, cấu hình mặc định): trả câu lỗi tiếng Việt, null là hợp lệ. Danh sách rỗng
 * hợp lệ (tắt giảm theo số lượng).
 */
export function quantityTiersProblem(raw: unknown): string | null {
  if (!Array.isArray(raw)) return 'phải là danh sách bậc, mỗi bậc {"minQty": số lượng, "discountPct": phần trăm giảm}';
  if (raw.length > QUANTITY_TIERS_MAX_COUNT) return `tối đa ${QUANTITY_TIERS_MAX_COUNT} bậc`;
  let prev: QuantityTier | null = null;
  for (const [i, t] of raw.entries()) {
    const at = `bậc thứ ${i + 1}`;
    if (!isTierShape(t) || Object.keys(t).length !== 2) return `${at} chỉ gồm "minQty" (số lượng) và "discountPct" (phần trăm giảm)`;
    if (!validQty(t.minQty)) return `${at}: "minQty" phải là số nguyên từ ${QUANTITY_TIER_MIN_QTY} đến ${QUANTITY_TIER_MAX_QTY}`;
    if (!validPct(t.discountPct)) return `${at}: "discountPct" phải là số nguyên từ ${QUANTITY_TIER_MIN_PCT} đến ${QUANTITY_TIER_MAX_PCT}`;
    if (prev && t.minQty <= prev.minQty) return `${at}: "minQty" phải tăng dần, không trùng bậc trước`;
    if (prev && t.discountPct <= prev.discountPct) return `${at}: "discountPct" phải lớn hơn bậc trước (mua nhiều hơn thì giảm nhiều hơn)`;
    prev = { minQty: t.minQty, discountPct: t.discountPct };
  }
  return null;
}

export interface QuantityTierResolution {
  /** Bậc đang áp cho số lượng này; null = chưa đủ bậc nào. */
  activeTier: QuantityTier | null;
  /** Bậc kế tiếp để mời mua thêm; null = đã ở bậc cao nhất hoặc không có bậc. */
  nextTier: QuantityTier | null;
  discountPct: number;
  /** Số tiền giảm trên mỗi sản phẩm (đồng, làm tròn), không vượt đơn giá. */
  discountPerUnit: number;
  /** `discountPerUnit × qty`: số tiền dòng được giảm. */
  lineDiscount: number;
  /** Số sản phẩm cần thêm để lên `nextTier`; null khi không có bậc kế tiếp. */
  needMoreForNext: number | null;
}

/**
 * Bậc của một dòng: bậc cao nhất có `minQty <= qty`. Giảm tính trên từng sản phẩm rồi nhân số lượng (không làm tròn trên cả dòng) để đơn
 * giá sau giảm là số nguyên đồng và `đơn giá × số lượng` đúng bằng thành tiền. `tiers` đi qua `parseQuantityTiers` trước.
 */
export function resolveQuantityTier(tiers: readonly QuantityTier[], qty: number, unitPrice: number): QuantityTierResolution {
  const count = Number.isInteger(qty) && qty > 0 ? qty : 0;
  let activeTier: QuantityTier | null = null;
  let nextTier: QuantityTier | null = null;
  for (const t of tiers) {
    if (t.minQty <= count) {
      if (!activeTier || t.minQty > activeTier.minQty) activeTier = t;
    } else if (!nextTier || t.minQty < nextTier.minQty) nextTier = t;
  }
  const discountPct = activeTier?.discountPct ?? 0;
  const price = Number.isFinite(unitPrice) && unitPrice > 0 ? unitPrice : 0;
  const discountPerUnit = Math.min(price, Math.max(0, Math.round((price * discountPct) / 100)));
  return {
    activeTier,
    nextTier,
    discountPct,
    discountPerUnit,
    lineDiscount: discountPerUnit * count,
    needMoreForNext: nextTier ? nextTier.minQty - count : null,
  };
}
