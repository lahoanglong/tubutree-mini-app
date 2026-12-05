import { variationPriceAnomalies } from '@tubutree/shared-types';

/** Biến thể có giá khuyến mãi >= giá niêm yết: giá "đang bán" không còn đáng tin để tính mức giảm Giờ vàng. */
export const FLASH_SALE_ABOVE_LIST_PRICE_MESSAGE = 'Giá khuyến mãi đang cao hơn hoặc bằng giá niêm yết, kiểm giá ở Pancake rồi đồng bộ lại.';

/** Giá đang bán 0đ hoặc quá thấp (<= 1.000đ): chữ chung của thêm tay, xem trước hàng loạt và ô chọn của admin. */
export const FLASH_SALE_LOW_PRICE_MESSAGE = 'Giá đang bán bất thường (0đ hoặc quá thấp), không đưa vào Giờ vàng.';

/** Phân loại đã tắt: thêm tay luôn từ chối (khách không mua được, tồn kho cũng không đáng tin). */
export const FLASH_SALE_INACTIVE_MESSAGE = 'Phân loại không còn bán (đã tắt)';

/** Sản phẩm của đối tác bị từ chối duyệt: không bao giờ mở bán, nên không thêm vào Giờ vàng (chưa duyệt thì vẫn thêm được). */
export const FLASH_SALE_REJECTED_MESSAGE = 'Sản phẩm bị từ chối duyệt, không đưa vào Giờ vàng.';

/**
 * Lý do một biến thể không thêm được vào Giờ vàng, theo đúng thứ tự `addItem` từ chối: giá quá thấp, phân loại đã tắt, sản phẩm bị từ chối,
 * rồi giá khuyến mãi >= niêm yết. Không phụ thuộc giá flash nhập vào, nên ô chọn của admin dùng chung để đánh dấu món không thêm được với
 * cùng chữ lý do; null = không vướng. Sản phẩm ẩn hoặc chưa duyệt KHÔNG chặn (admin chuẩn bị trước ngày mở bán).
 */
export function flashAddBlock(v: {
  retailPrice: number | null | undefined;
  salePrice?: number | null;
  isActive: boolean;
  product?: { approvalStatus?: string | null } | null;
}): string | null {
  const anomalies = variationPriceAnomalies(v);
  if (anomalies.includes('low_price')) return FLASH_SALE_LOW_PRICE_MESSAGE;
  if (!v.isActive) return `${FLASH_SALE_INACTIVE_MESSAGE}.`;
  if (v.product?.approvalStatus === 'REJECTED') return FLASH_SALE_REJECTED_MESSAGE;
  if (anomalies.includes('invalid_discount')) return FLASH_SALE_ABOVE_LIST_PRICE_MESSAGE;
  return null;
}
