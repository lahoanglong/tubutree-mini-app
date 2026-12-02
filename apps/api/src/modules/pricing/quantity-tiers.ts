import { parseQuantityTiers, resolveQuantityTier, type QuantityTier } from '@tubutree/shared-types';
import type { SystemConfigService } from '../system-config/system-config.service';

/** Bậc "Mua nhiều giảm sâu" mặc định (áp cho sản phẩm hàng Tubu có `Product.quantityTiers === null`). Mặc định rỗng = tắt. */
export const DEFAULT_QUANTITY_TIERS_KEY = 'pricing.default_quantity_tiers';

/** Đọc bậc mặc định từ SystemConfig (an toàn khi thiếu config trong spec dựng tay hoặc dữ liệu cấu hình sai dạng). */
export async function loadDefaultQuantityTiers(config?: Pick<SystemConfigService, 'get'>): Promise<QuantityTier[]> {
  if (!config) return [];
  const raw = await config.get<unknown>(DEFAULT_QUANTITY_TIERS_KEY, []);
  return parseQuantityTiers(raw);
}

/**
 * Bậc "Mua nhiều giảm sâu" hiệu lực của một sản phẩm:
 * - Hàng đối tác (storefrontId != null hoặc fulfilment = MERCHANT): luôn rỗng (chỉ bán giá lẻ, `partner-goods.ts`).
 * - `product.quantityTiers === null | undefined`: rơi về `defaultTiers` (`pricing.default_quantity_tiers`).
 * - `product.quantityTiers` là mảng (kể cả `[]`): dùng đúng cấu hình riêng của sản phẩm (`[]` = tắt cho sản phẩm này).
 */
export function effectiveQuantityTiers(
  product: { quantityTiers?: unknown; fulfilment?: string | null; storefrontId?: string | null },
  defaultTiers: readonly QuantityTier[],
): QuantityTier[] {
  if (product.fulfilment === 'MERCHANT' || (product.storefrontId != null && product.storefrontId !== '')) {
    return [];
  }
  if (product.quantityTiers === null || product.quantityTiers === undefined) {
    return [...defaultTiers];
  }
  return parseQuantityTiers(product.quantityTiers);
}

export interface QuantityTierLineInput {
  variationId: string;
  quantity: number;
  unitPrice: number;
  total: number;
  isFlash: boolean;
  quantityTiers?: readonly QuantityTier[];
}

export interface QuantityTierApplication {
  /** Tổng giảm "Mua nhiều giảm sâu" (đồng), >= 0. */
  total: number;
  /** Phần giảm của từng dòng (key = variationId), chỉ có mặt khi > 0. */
  perLine: Record<string, number>;
}

/**
 * Áp giảm "Mua nhiều giảm sâu" lên các dòng KHÔNG Giờ vàng và KHÔNG có khoản giảm combo sẵn (tránh giảm chồng vượt giá dòng và
 * giữ nhất quán giữa `computeForStorefront` và `computeWithGroups`). Khoản giảm gộp vào `combo.perLine`/`combo.total` giống Hộp Xanh
 * nên `Order.comboDiscount`, `OrderItem.paidTotal`, hoàn trả, hoa hồng CTV và điểm tích tự khớp từng đồng; Hộp Xanh chạy sau sẽ thấy
 * `combo.perLine[vid] > 0` nên không giảm chồng lên cùng dòng.
 */
export function applyQuantityTiers<C extends { total: number; perLine: Record<string, number> }>(
  combo: C,
  lines: readonly QuantityTierLineInput[],
): { combo: C; quantityTier: QuantityTierApplication } {
  const perLine: Record<string, number> = {};
  let total = 0;
  for (const l of lines) {
    if (l.isFlash) continue;
    if ((combo.perLine[l.variationId] ?? 0) > 0) continue;
    const tiers = l.quantityTiers;
    if (!tiers || tiers.length === 0) continue;
    const res = resolveQuantityTier(tiers, l.quantity, l.unitPrice);
    const d = Math.min(Math.max(0, l.total), Math.max(0, res.lineDiscount));
    if (d > 0) {
      perLine[l.variationId] = d;
      total += d;
    }
  }
  if (total === 0) {
    return { combo, quantityTier: { total: 0, perLine } };
  }
  const mergedPerLine: Record<string, number> = { ...combo.perLine };
  for (const [vid, d] of Object.entries(perLine)) {
    mergedPerLine[vid] = (mergedPerLine[vid] ?? 0) + d;
  }
  return {
    combo: { ...combo, total: combo.total + total, perLine: mergedPerLine },
    quantityTier: { total, perLine },
  };
}
