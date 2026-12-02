/**
 * Giá gạch (giá "gốc" khách thấy bị gạch) của một phân loại: MỘT luật cho thẻ, trang Giờ vàng, trang chi tiết và dòng giỏ.
 * Giờ vàng thắng (rẻ hơn giá đang bán) thì gạch giá đang bán trước Giờ vàng (`salePrice ?? retailPrice`), để mọi chỗ cùng một sản phẩm
 * không hiện hai "giá gốc" khác nhau; còn lại gạch giá niêm yết. Màn vẽ gạch khi giá này cao hơn giá khách trả (`discountView`).
 * Ba nơi gọi hàm này: API giỏ (`CartLine.listUnitPrice`), `variationPricing` và `cardPricing` của app-core. `flashDisplay.was` (dải Giờ vàng)
 * không gọi hàm nhưng luôn bằng nó khi Giờ vàng thắng: `strike-price.spec.ts` ghim cả bốn nơi vào cùng một số. Chỉ là số hiển thị, không vào tiền.
 */
export function strikePrice(i: { retailPrice: number; salePrice?: number | null; flashPrice?: number | null }): number {
  const standing = i.salePrice ?? i.retailPrice;
  return i.flashPrice != null && i.flashPrice < standing ? standing : i.retailPrice;
}

/**
 * Giá từ 1.000đ trở xuống là giá lỗi, không phải giá bán thật: 0đ, 880đ sót lại khi đồng bộ từ sàn hay gõ nhầm trên POS. Đồng bộ Pancake không
 * ghi giá này đè giá đang bán, kho đọc công khai bỏ phân loại mang giá này, thanh toán chặn, và "Kiểm tra catalog" của admin liệt kê.
 */
export const PRICE_ANOMALY_MAX_VND = 1_000;

/** Giá bán dùng được: số hữu hạn lớn hơn `PRICE_ANOMALY_MAX_VND`. */
export function isSanePrice(n: number | null | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > PRICE_ANOMALY_MAX_VND;
}

/** `low_price`: giá niêm yết hoặc giá đang bán thiếu, 0đ hay từ 1.000đ trở xuống. `invalid_discount`: giá đang bán không thấp hơn giá niêm yết. */
export type PriceAnomaly = 'low_price' | 'invalid_discount';

export function variationPriceAnomalies(v: { retailPrice: number | null | undefined; salePrice?: number | null }): PriceAnomaly[] {
  const out: PriceAnomaly[] = [];
  if (!isSanePrice(v.retailPrice) || (v.salePrice != null && !isSanePrice(v.salePrice))) out.push('low_price');
  if (v.salePrice != null && isSanePrice(v.retailPrice) && v.salePrice >= v.retailPrice) out.push('invalid_discount');
  return out;
}
