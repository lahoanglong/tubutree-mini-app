import type { SystemConfigService } from '../system-config/system-config.service';

export const FLASH_NOT_CHEAPER_REASON = 'Giá Giờ vàng không còn rẻ hơn giá đang bán.';
export const FLASH_OUT_OF_BOUNDS_REASON = 'Mức giảm so với giá đang bán nằm ngoài khung đã cấu hình.';

/** Chốt chặn gõ nhầm (R4-ADMIN-11): giá flash 1đ, đợt kéo dài 10 năm vì gõ sai năm. */
export const FLASH_MAX_DISCOUNT_KEY = 'flashsale.max_discount_pct';
export const FLASH_MAX_DISCOUNT_DEFAULT = 0.9;
export const FLASH_MIN_DISCOUNT_KEY = 'flashsale.min_discount_pct';

export interface FlashBounds {
  minPct: number;
  maxPct: number;
}

/**
 * Chỉ áp cho các danh sách Giờ vàng; thẻ sản phẩm, lọc "Đang ưu đãi" và giỏ vẫn chỉ xét "rẻ hơn giá đang bán" (xem báo cáo W418b).
 * Lý do một suất Giờ vàng không được hiện cho khách (null = hiện). Cùng khung giảm với `itemProblem` lúc thêm suất,
 * nhưng đọc lại trên giá đang bán hiện tại: giá nền đổi sau khi tạo đợt có thể đẩy mức giảm ra ngoài khung.
 */
export function flashHiddenReason(
  it: { flashPrice: number; variation: { salePrice: number | null; retailPrice: number } },
  bounds: FlashBounds,
): string | null {
  const standing = it.variation.salePrice ?? it.variation.retailPrice;
  if (it.flashPrice >= standing) return FLASH_NOT_CHEAPER_REASON;
  if (bounds.minPct > 0 && it.flashPrice > standing * (1 - bounds.minPct) + 1e-6) return FLASH_OUT_OF_BOUNDS_REASON;
  if (bounds.maxPct < 1 && it.flashPrice < Math.ceil(standing * (1 - bounds.maxPct) - 1e-6)) return FLASH_OUT_OF_BOUNDS_REASON;
  return null;
}

/** Khung mức giảm cấu hình của Giờ vàng (cùng khoá với `FlashSaleService.itemProblem`). */
export async function readFlashBounds(config: Pick<SystemConfigService, 'get'>): Promise<FlashBounds> {
  return {
    minPct: await config.get<number>(FLASH_MIN_DISCOUNT_KEY, 0),
    maxPct: await config.get<number>(FLASH_MAX_DISCOUNT_KEY, FLASH_MAX_DISCOUNT_DEFAULT),
  };
}

/** Khung mặc định khi nơi gọi không có SystemConfigService (test dựng tay, service @Optional): cùng giá trị mặc định của cấu hình. */
export const DEFAULT_FLASH_BOUNDS: FlashBounds = { minPct: 0, maxPct: FLASH_MAX_DISCOUNT_DEFAULT };

export async function readFlashBoundsOrDefault(config: Pick<SystemConfigService, 'get'> | undefined): Promise<FlashBounds> {
  return config ? readFlashBounds(config) : DEFAULT_FLASH_BOUNDS;
}
