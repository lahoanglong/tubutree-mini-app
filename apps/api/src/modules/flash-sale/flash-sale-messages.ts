import { variationPriceAnomalies } from '@tubutree/shared-types';

/** Biến thể có giá khuyến mãi >= giá niêm yết: giá "đang bán" không còn đáng tin để tính mức giảm Giờ vàng. */
export const FLASH_SALE_ABOVE_LIST_PRICE_MESSAGE = 'Giá khuyến mãi đang cao hơn hoặc bằng giá niêm yết, kiểm giá ở Pancake rồi đồng bộ lại.';

/** Giá đang bán 0đ hoặc quá thấp (<= 1.000đ): chữ chung của thêm tay, xem trước hàng loạt và ô chọn của admin. */
export const FLASH_SALE_LOW_PRICE_MESSAGE = 'Giá đang bán bất thường (0đ hoặc quá thấp), không đưa vào Giờ vàng.';

/**
 * Lý do giá khiến một biến thể không thêm được vào Giờ vàng (`addItem` từ chối đúng các trường hợp này); null = giá ổn.
 * Ô chọn của admin dùng để đánh dấu món không thêm được, nên chữ và điều kiện phải cùng một nguồn với `addItem`.
 */
export function flashPriceBlock(v: { retailPrice: number | null | undefined; salePrice?: number | null }): string | null {
  const anomalies = variationPriceAnomalies(v);
  if (anomalies.includes('low_price')) return FLASH_SALE_LOW_PRICE_MESSAGE;
  if (anomalies.includes('invalid_discount')) return FLASH_SALE_ABOVE_LIST_PRICE_MESSAGE;
  return null;
}
