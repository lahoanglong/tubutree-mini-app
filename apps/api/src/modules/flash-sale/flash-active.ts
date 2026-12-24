import type { Prisma } from '@prisma/client';
import { LOW_STOCK_NOTICE } from '@tubutree/shared-types';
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

type FlashStockRow = { quota: number; soldCount: number; variation: { stock?: number | null } };

/** Tồn đã biết và nằm trong vùng được nói ra với khách (≤ LOW_STOCK_NOTICE, như dòng "Chỉ còn n sản phẩm" ở PDP); ngoài vùng đó là null. */
function sayableStock(it: FlashStockRow): number | null {
  const stock = it.variation.stock;
  return typeof stock === 'number' && Number.isFinite(stock) && stock <= LOW_STOCK_NOTICE ? stock : null;
}

/**
 * Suất khách thấy (`quota` của danh sách công khai và mẫu số "Đã bán %" ở giỏ): khi tồn kho thật còn ≤ LOW_STOCK_NOTICE và ít hơn suất còn,
 * phần còn lại kẹp theo tồn (suất 50 mà kho còn 2 thì còn 2), để thanh không hứa hàng kho không có. Tồn trên ngưỡng thì giữ suất gốc:
 * `quota - soldCount` công khai không được để suy ra tồn thật (luật Smart Stock, cart.stock-message.ts). Không bao giờ vượt suất gốc.
 * Giỏ (giá dòng), trừ suất và admin vẫn dùng `quota` gốc.
 */
export function publicFlashQuota(it: FlashStockRow): number {
  const stock = sayableStock(it);
  if (stock === null) return it.quota;
  const left = Math.max(0, Math.min(it.quota - it.soldCount, stock));
  return Math.min(it.quota, it.soldCount + left);
}

/**
 * Số hàng thật còn để thẻ Giờ vàng in "Còn n sản phẩm": chỉ khi tồn 1..LOW_STOCK_NOTICE VÀ chính tồn là giới hạn (không vượt suất còn).
 * Suất là giới hạn mà kho còn dư thì không có số: hết suất món vẫn bán giá thường, nói "còn 3 sản phẩm" là khan hiếm giả.
 */
export function flashStockLeft(it: FlashStockRow): number | undefined {
  const stock = sayableStock(it);
  return stock !== null && stock >= 1 && stock <= it.quota - it.soldCount ? stock : undefined;
}

/** "Đã bán %" của dòng giỏ, cùng mẫu số với thẻ và trang Giờ vàng. */
export function publicSoldPct(it: FlashStockRow): number {
  const quota = publicFlashQuota(it);
  return quota > 0 ? Math.round((it.soldCount / quota) * 100) : 0;
}

/**
 * Chỉ để hiển thị: phân loại hết hàng không được quảng bá Giờ vàng. Giỏ và thanh toán dùng điều kiện riêng, không bị ảnh hưởng.
 * `startBy` xa hơn `now` thì lấy cả đợt sẽ mở tới mốc đó (feed quảng cáo khai trước khung giờ).
 */
export const activeFlashWhere = (now: Date, startBy: Date = now) =>
  ({
    variation: { ...SELLABLE_VARIATION_WHERE, stock: { gt: 0 } },
    flashSale: { isActive: true, startAt: { lte: startBy }, endAt: { gt: now } },
  }) satisfies Prisma.FlashSaleItemWhereInput;
