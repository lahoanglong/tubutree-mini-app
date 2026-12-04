import { PRICE_ANOMALY_MAX_VND } from '@tubutree/shared-types';
import type { ProductCard } from '../api/catalog';
import { fillCopy } from '../shop-copy';

/** Giảm dưới ngưỡng này (đã làm tròn xuống) thì không nêu: chênh vài đồng không đáng một nhãn. */
export const WISHLIST_SAVED_DROP_MIN_PCT = 3;

type SavedPriceItem = Pick<ProductCard, 'basePrice' | 'salePrice' | 'inStock' | 'savedPrice'>;

/**
 * Nhãn "Giảm X% từ khi bạn lưu" dưới giá thẻ Yêu thích (Mini App và web cùng gọi). Chỉ khi giá đang bán thấp hơn giá lúc lưu từ 3% trở lên;
 * KHÔNG bao giờ nêu giá tăng. Không nhãn khi: dòng cũ chưa có mốc, mốc hay giá hiện tại là giá lỗi (≤ 1.000đ), món hết hàng hoàn toàn.
 * Giá hiện tại là giá niêm yết đang bán của thẻ (không tính Giờ vàng, cùng cách tính với mốc lúc lưu).
 */
export function wishlistSavedPriceLabel(item: SavedPriceItem): string | null {
  const saved = item.savedPrice;
  if (saved == null || saved <= PRICE_ANOMALY_MAX_VND || item.inStock === false) return null;
  const now = item.salePrice ?? item.basePrice;
  if (now <= PRICE_ANOMALY_MAX_VND || now >= saved) return null;
  const pct = Math.floor(((saved - now) * 100) / saved);
  return pct >= WISHLIST_SAVED_DROP_MIN_PCT ? fillCopy('wishlist.saved.drop', { pct }) : null;
}
