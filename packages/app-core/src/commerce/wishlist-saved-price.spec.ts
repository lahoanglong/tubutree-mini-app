import { describe, expect, it } from 'vitest';
import { wishlistSavedPriceLabel } from './wishlist-saved-price';

const item = (o: Partial<Parameters<typeof wishlistSavedPriceLabel>[0]> = {}) => ({ basePrice: 100000, salePrice: null, inStock: true, savedPrice: 120000, ...o });

describe('wishlistSavedPriceLabel', () => {
  it('giảm ≥ 3% so với lúc lưu: nêu % làm tròn xuống', () => {
    expect(wishlistSavedPriceLabel(item({ savedPrice: 120000, basePrice: 105600 }))).toBe('Giảm 12% từ khi bạn lưu');
    expect(wishlistSavedPriceLabel(item({ savedPrice: 100000, basePrice: 97000 }))).toBe('Giảm 3% từ khi bạn lưu');
  });
  it('không rơi 1% vì số thực (100.000 → 71.000 là 29%)', () => {
    expect(wishlistSavedPriceLabel(item({ savedPrice: 100000, basePrice: 71000 }))).toBe('Giảm 29% từ khi bạn lưu');
  });
  it('dùng giá đang bán (salePrice) nếu có', () => {
    expect(wishlistSavedPriceLabel(item({ savedPrice: 200000, basePrice: 200000, salePrice: 150000 }))).toBe('Giảm 25% từ khi bạn lưu');
  });
  it('giảm dưới 3% (làm tròn xuống) thì không nhãn', () => {
    expect(wishlistSavedPriceLabel(item({ savedPrice: 100000, basePrice: 97001 }))).toBeNull();
  });
  it('không bao giờ có nhãn khi giá bằng hoặc cao hơn lúc lưu', () => {
    expect(wishlistSavedPriceLabel(item({ savedPrice: 100000, basePrice: 100000 }))).toBeNull();
    expect(wishlistSavedPriceLabel(item({ savedPrice: 100000, basePrice: 130000 }))).toBeNull();
  });
  it('dòng cũ (null/thiếu) hoặc mốc lỗi ≤ 1.000đ: không nhãn', () => {
    expect(wishlistSavedPriceLabel(item({ savedPrice: null }))).toBeNull();
    expect(wishlistSavedPriceLabel(item({ savedPrice: undefined }))).toBeNull();
    expect(wishlistSavedPriceLabel(item({ savedPrice: 1000 }))).toBeNull();
  });
  it('giá hiện tại lỗi (≤ 1.000đ) không thành "giảm 99%"', () => {
    expect(wishlistSavedPriceLabel(item({ basePrice: 880, savedPrice: 100000 }))).toBeNull();
  });
  it('hết hàng hoàn toàn: không nhãn', () => {
    expect(wishlistSavedPriceLabel(item({ basePrice: 80000, inStock: false }))).toBeNull();
  });
});
