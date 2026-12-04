import type { Prisma } from '@prisma/client';
import { SELLABLE_VARIATION_WHERE } from '../cart/sellable';

/**
 * Giá niêm yết có thể bị hạ sau khi tạo đợt (đồng bộ Pancake, sửa tay) làm giá flash không còn rẻ hơn. Giỏ hàng tính dòng đó như dòng thường
 * (`priceFlashLine`: không còn ưu đãi, không trừ suất), và quảng bá món đó là "giờ vàng" kèm % âm là sai (BUYERMINI-12).
 */
export function isStillDiscounted(it: { flashPrice: number; variation: { salePrice: number | null; retailPrice: number } }): boolean {
  return it.flashPrice < (it.variation.salePrice ?? it.variation.retailPrice);
}

/** Thứ tự cố định của suất đang chạy: sản phẩm nhiều suất không đổi thứ tự theo DB giữa hai lần gọi. sortOrder đứng đầu để Trang chủ và trang Giờ vàng cùng một thứ tự. */
export const ACTIVE_FLASH_ORDER_BY = [{ sortOrder: 'asc' }, { flashPrice: 'asc' }, { variationId: 'asc' }, { id: 'asc' }] satisfies Prisma.FlashSaleItemOrderByWithRelationInput[];

/** Chỉ để hiển thị: phân loại hết hàng không được quảng bá Giờ vàng. Giỏ và thanh toán dùng điều kiện riêng, không bị ảnh hưởng. */
export const activeFlashWhere = (now: Date) =>
  ({
    variation: { ...SELLABLE_VARIATION_WHERE, stock: { gt: 0 } },
    flashSale: { isActive: true, startAt: { lte: now }, endAt: { gt: now } },
  }) satisfies Prisma.FlashSaleItemWhereInput;
