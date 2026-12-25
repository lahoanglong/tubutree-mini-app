import { isFlashRunning, variationPricing } from '../flash-price';

/** Một khung Giờ vàng đang chạy hoặc sắp tới của một phân loại, từ `GET /products/merchant-feed` (giờ ISO). */
export interface FeedFlashWindow {
  flashPrice: number;
  startAt: string;
  endAt: string;
}

export interface FeedPricedVariation {
  id: string;
  retailPrice: number;
  salePrice: number | null;
  flash?: readonly FeedFlashWindow[];
}

export interface FeedPrice {
  /** `g:price`: giá áp dụng khi `salePrice` hết hiệu lực. */
  price: number;
  /** `g:sale_price`; null = không khai. */
  salePrice: number | null;
  /** `g:sale_price_effective_date`; null = giá giảm không có hạn. */
  saleWindow: { startAt: string; endAt: string } | null;
}

/** Khung đang chạy (theo thứ tự API, như trang món), không có thì khung sắp tới gần nhất. Feed chỉ khai được một khung cho mỗi món. */
function windowAt(flash: readonly FeedFlashWindow[], now: number): FeedFlashWindow | undefined {
  const open = flash.filter((w) => isFlashRunning(w, now));
  return open.find((w) => Date.parse(w.startAt) <= now) ?? open.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt))[0];
}

/**
 * Giá của một phân loại trong feed quảng cáo, tính bằng đúng `variationPricing` của trang món. Có Giờ vàng thì `price` là giá đang bán (không phải giá niêm
 * yết): Google tự về `price` khi khung hết, và đó là giá trang hiện lúc ấy. Khung sắp tới cũng khai trước vì Google chỉ đọc feed mỗi ngày một lần.
 */
export function feedPrice(v: FeedPricedVariation, now: number): FeedPrice {
  const standing = variationPricing(v, []);
  const window = windowAt(v.flash ?? [], now);
  const deal = window && variationPricing(v, [{ productSlug: '', variationId: v.id, flashPrice: window.flashPrice }]);
  if (window && deal?.isFlash) return { price: standing.price, salePrice: deal.price, saleWindow: { startAt: window.startAt, endAt: window.endAt } };
  return { price: standing.compareAt ?? standing.price, salePrice: standing.compareAt === null ? null : standing.price, saleWindow: null };
}

/** Mốc (ms) gần nhất sau `now` mà `feedPrice` của một trong các phân loại đổi kết quả: lúc một khung kết thúc. Infinity khi không có. */
export function nextFeedPriceChange(variations: readonly Pick<FeedPricedVariation, 'flash'>[], now: number): number {
  return Math.min(Infinity, ...variations.flatMap((v) => (v.flash ?? []).map((w) => Date.parse(w.endAt))).filter((end) => end > now));
}
