import { discountView } from '../flash-price';
import { vnd } from './money';
import { SHARE_DESCRIPTION_MAX, clipShareText, shareDescription, type WelcomeOffer } from './share-offer';

/** "129.000đ" hoặc "129.000đ (giảm 19%, giá cũ 160.000đ)"; rỗng khi giá không phải số dương hữu hạn (không in "0đ"). */
export function sharePriceLine(price: number, compareAt: number | null | undefined): string {
  if (!(price > 0 && price < Infinity)) return '';
  const d = discountView(price, compareAt);
  return d.compareAt ? `${vnd(price)} (giảm ${d.salePct}%, giá cũ ${vnd(d.compareAt)})` : vnd(price);
}

/**
 * Mô tả thẻ chia sẻ Zalo của sản phẩm: giá trước (khung xem trước cắt đuôi dài), rồi ưu đãi khách mới, rồi mô tả sản phẩm.
 * Mô tả sản phẩm bị cắt trước, nên giá và ưu đãi không bao giờ bị mất. Tiêu đề là tên sản phẩm, `shareLink` cắt theo giới hạn của zmp-sdk.
 */
export function productShareDescription(price: number, compareAt: number | null | undefined, description: string, offer: WelcomeOffer | null): string {
  const line = sharePriceLine(price, compareAt);
  const body = shareDescription(description, offer);
  return clipShareText(line ? `${line}. ${body}` : body, SHARE_DESCRIPTION_MAX);
}
