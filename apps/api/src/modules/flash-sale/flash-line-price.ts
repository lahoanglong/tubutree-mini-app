import type { EffectivePrice } from './flash-sale.service';

export const FLASH_OWN_SALE_NOTICE = 'Bạn tạo đợt Giờ vàng này nên không mua được giá Giờ vàng.';

/** Lý do dòng giờ vàng đang tính giá thường: người mua là người tạo đợt, hoặc số lượng vượt số suất còn mua được. */
export function flashLimitMessage(offer: EffectivePrice, quantity: number): string {
  if (offer.ownSale) return FLASH_OWN_SALE_NOTICE;
  const allowance = offer.allowance ?? 0;
  if (allowance <= 0) return 'Bạn đã dùng hết suất Giờ vàng của sản phẩm này, sản phẩm đang tính giá thường.';
  const tail = `Giảm số lượng còn ${allowance} để được giá Giờ vàng, hoặc mua ${quantity} sản phẩm với giá thường.`;
  if ((offer.quotaLeft ?? allowance) <= (offer.perUserLeft ?? allowance)) return `Còn ${allowance} suất Giờ vàng. ${tail}`;
  return `Giá Giờ vàng chỉ áp dụng tối đa ${allowance} sản phẩm cho bạn. ${tail}`;
}

export interface FlashLinePrice {
  unitPrice: number;
  /** Suất giờ vàng của dòng; null = giá thường. Đặt đơn trừ suất này trong transaction (FlashSaleService.consumeQuotas). */
  flash: EffectivePrice | null;
  flashLimitNotice: string | null;
}

/**
 * Đơn giá một dòng: một luật cho giỏ của khách và đơn CTV lên hộ. Giờ vàng còn suất và số lượng không vượt số suất người mua
 * còn mua được → min(giá giờ vàng, giá đang bán); vượt → cả dòng giá thường kèm lý do. `offer` tra theo người mua
 * (FlashSaleService.resolveEffective với userId) để có `allowance`.
 * Giá Giờ vàng KHÔNG rẻ hơn giá đang bán (giá thường bị hạ sau khi tạo đợt, vd đồng bộ Pancake) không còn là ưu đãi (khớp `isStillDiscounted`, nơi niêm yết ẩn món đó):
 * dòng tính như dòng thường (coupon, hạng, combo áp), không trừ suất Giờ vàng, không ghi chú "mất giá Giờ vàng".
 */
export function priceFlashLine(standing: number, quantity: number, offer: EffectivePrice | undefined): FlashLinePrice {
  const deal = offer && offer.flashPrice < standing ? offer : undefined;
  const fits = !deal || deal.allowance === undefined || quantity <= deal.allowance;
  const flash = fits ? (deal ?? null) : null;
  return {
    unitPrice: flash ? Math.min(flash.flashPrice, standing) : standing,
    flash,
    flashLimitNotice: deal && !fits ? flashLimitMessage(deal, quantity) : null,
  };
}
