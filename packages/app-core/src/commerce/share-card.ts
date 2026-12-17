import { vnd } from './money';
import { SHARE_DESCRIPTION_MAX, SHARE_TITLE_MAX, clipShareText, shareDescription, welcomeOfferOf, type WelcomeOffer, type WelcomeOfferSource } from './share-offer';

/**
 * Nội dung thẻ chia sẻ Zalo (zmp_deep_link): người nhận thấy ảnh, giá và lý do mở link ngay trên thẻ.
 * Hàm thuần, hai app dùng chung; `shareLink` của Mini App vẫn cắt lần cuối theo giới hạn của zmp-sdk.
 */

export interface ProductShareInput {
  name: string;
  /** Giá đang bán (đồng); không phải số dương hữu hạn thì bỏ dòng giá, không in "0đ". */
  price?: number | null;
  /** Giá gạch (đồng); chỉ hiện khi cao hơn giá bán. */
  compareAt?: number | null;
  /** Mô tả ngắn của sản phẩm (chữ thường, không HTML). */
  description?: string | null;
  offer?: WelcomeOffer | null;
}

export interface ShareCard {
  title: string;
  description: string;
}

const isPrice = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** "129.000đ" hoặc "129.000đ (giảm 19%, giá cũ 160.000đ)"; rỗng khi chưa có giá hợp lệ. */
export function sharePriceLine(price: number | null | undefined, compareAt: number | null | undefined): string {
  if (!isPrice(price)) return '';
  if (!isPrice(compareAt) || compareAt <= price) return vnd(price);
  const pct = Math.round((1 - price / compareAt) * 100);
  return pct >= 1 ? `${vnd(price)} (giảm ${pct}%, giá cũ ${vnd(compareAt)})` : vnd(price);
}

/**
 * Thẻ sản phẩm: tiêu đề là tên; mô tả bắt đầu bằng giá (khung xem trước của Zalo cắt đuôi dài), rồi ưu đãi khách mới, rồi mô tả sản phẩm.
 * Mô tả sản phẩm bị cắt trước, nên giá và ưu đãi không bao giờ bị mất.
 */
export function productShareCard(input: ProductShareInput): ShareCard {
  const priceLine = sharePriceLine(input.price, input.compareAt);
  const body = shareDescription(input.description, input.offer);
  const description = priceLine ? `${priceLine}. ${body}` : body;
  return {
    title: clipShareText(input.name.replace(/\s+/g, ' ').trim(), SHARE_TITLE_MAX),
    description: clipShareText(description, SHARE_DESCRIPTION_MAX),
  };
}

/** Thẻ sự kiện/game (Vòng Quay, Vườn Xanh, lời mời): giữ tiêu đề, mô tả mở bằng ưu đãi khách mới để người nhận có lý do bấm. */
export function eventShareCard(title: string, text: string, publicConfig: WelcomeOfferSource | null | undefined): ShareCard {
  return {
    title: clipShareText(title.replace(/\s+/g, ' ').trim(), SHARE_TITLE_MAX),
    description: shareDescription(text, welcomeOfferOf(publicConfig)),
  };
}

/**
 * Ảnh thẻ phải là URL tuyệt đối http(s). Chấp nhận `//cdn...` (thêm https) và bỏ khoảng trắng thừa;
 * mọi thứ khác (đường dẫn tương đối, data:, rỗng) trả null để nơi gọi dùng ảnh mặc định.
 */
export function shareThumbnailUrl(raw: string | null | undefined): string | null {
  const s = raw?.trim();
  if (!s) return null;
  const abs = s.startsWith('//') ? `https:${s}` : s;
  try {
    const { protocol } = new URL(abs);
    return protocol === 'http:' || protocol === 'https:' ? abs : null;
  } catch {
    return null;
  }
}
