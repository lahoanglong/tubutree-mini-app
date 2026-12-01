import { parseQuantityTiers, resolveQuantityTier, type QuantityTier, type QuantityTierResolution } from '@tubutree/shared-types';
import { fillCopy } from '../shop-copy';
import { vnd } from './money';

export { parseQuantityTiers, resolveQuantityTier, type QuantityTier, type QuantityTierResolution };

const nat = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);

/**
 * Phần "Mua nhiều giảm sâu" nằm TRONG `comboDiscount` (giỏ hoặc báo giá), kẹp trong [0, comboDiscount]
 * để số cũ đang chờ máy chủ tính lại không làm dòng combo âm.
 */
export function quantityTierDiscountOf(
  src: { comboDiscount?: number | null; quantityTierDiscount?: unknown } | null | undefined,
): number {
  const qt = nat(src?.quantityTierDiscount) ?? 0;
  if (src?.comboDiscount == null) return qt;
  return Math.min(qt, Math.max(0, nat(src.comboDiscount) ?? 0));
}

export interface QuantityTierPill {
  minQty: number;
  discountPct: number;
  active: boolean;
  label: string;
  ariaLabel: string;
}

export interface QuantityTierPdpView {
  title: string;
  pills: QuantityTierPill[];
  /** Dòng tiết kiệm khi số lượng đang chọn đã đạt một bậc; null khi chưa đạt bậc nào hoặc đơn giá = 0. */
  activeSaveText: string | null;
  resolution: QuantityTierResolution;
}

/**
 * Mô hình hiển thị cho dải "Mua nhiều giảm sâu" ở PDP (ngay dưới giá): mỗi bậc là một nút bấm chọn số lượng `minQty`.
 * Trả null khi sản phẩm không có bậc hợp lệ.
 */
export function quantityTierPdpView(
  rawTiers: readonly QuantityTier[] | unknown,
  currentQty: number,
  unitPrice: number,
): QuantityTierPdpView | null {
  const tiers = parseQuantityTiers(rawTiers);
  if (tiers.length === 0) return null;
  const resolution = resolveQuantityTier(tiers, currentQty, unitPrice);
  const pills: QuantityTierPill[] = tiers.map((t) => ({
    minQty: t.minQty,
    discountPct: t.discountPct,
    active: resolution.activeTier?.minQty === t.minQty,
    label: fillCopy('qtyTier.pill', { n: t.minQty, pct: t.discountPct }),
    ariaLabel: fillCopy('qtyTier.pillAria', { n: t.minQty, pct: t.discountPct }),
  }));
  const activeSaveText =
    resolution.activeTier && resolution.lineDiscount > 0
      ? fillCopy('qtyTier.activeSave', { pct: resolution.activeTier.discountPct, save: vnd(resolution.lineDiscount) })
      : null;
  return {
    title: fillCopy('qtyTier.title'),
    pills,
    activeSaveText,
    resolution,
  };
}

export interface QuantityTierCartNudge {
  kind: 'nudge' | 'upgrade' | 'applied';
  text: string;
  /** Số lượng mục tiêu khi khách chạm để lên bậc kế tiếp; null khi đã đạt bậc cao nhất. */
  targetQty: number | null;
  ariaLabel: string | null;
}

/**
 * Dòng gợi ý gọn trên từng dòng giỏ hàng khi sản phẩm có bậc mua nhiều (và không đang giá Giờ vàng):
 * - Chưa đạt bậc nào: "Thêm 1 giảm 5%"
 * - Đang ở bậc thấp hơn bậc cao nhất: "Đã giảm 5% · Thêm 1 giảm 10%"
 * - Đã ở bậc cao nhất: "Đã giảm 10% mua nhiều"
 */
export function quantityTierCartNudge(
  rawTiers: readonly QuantityTier[] | unknown,
  currentQty: number,
  unitPrice: number,
  opts: { isFlash?: boolean; maxStock?: number } = {},
): QuantityTierCartNudge | null {
  if (opts.isFlash) return null;
  const tiers = parseQuantityTiers(rawTiers);
  if (tiers.length === 0) return null;
  const res = resolveQuantityTier(tiers, currentQty, unitPrice);
  const canReachNext = res.nextTier != null && (opts.maxStock == null || opts.maxStock >= res.nextTier.minQty);
  if (res.nextTier && res.needMoreForNext != null && res.needMoreForNext > 0 && canReachNext) {
    if (res.activeTier) {
      return {
        kind: 'upgrade',
        text: fillCopy('qtyTier.cartUpgrade', {
          pct: res.activeTier.discountPct,
          n: res.needMoreForNext,
          next: res.nextTier.discountPct,
        }),
        targetQty: res.nextTier.minQty,
        ariaLabel: fillCopy('qtyTier.cartNudgeAria', { n: res.nextTier.minQty, pct: res.nextTier.discountPct }),
      };
    }
    return {
      kind: 'nudge',
      text: fillCopy('qtyTier.cartNudge', { n: res.needMoreForNext, pct: res.nextTier.discountPct }),
      targetQty: res.nextTier.minQty,
      ariaLabel: fillCopy('qtyTier.cartNudgeAria', { n: res.nextTier.minQty, pct: res.nextTier.discountPct }),
    };
  }
  if (res.activeTier) {
    return {
      kind: 'applied',
      text: fillCopy('qtyTier.cartApplied', { pct: res.activeTier.discountPct }),
      targetQty: null,
      ariaLabel: null,
    };
  }
  return null;
}
