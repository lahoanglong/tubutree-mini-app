import { describe, expect, it } from 'vitest';
import { CART_EMPTY, CART_OUT_OF_STOCK, CART_OVER_STOCK_BLOCKED, cartOutOfStockBlocked, cartSoldOutCount, heldPointsNote } from './cart-copy';

describe('cart-copy', () => {
  it('chữ hết hàng và chặn thanh toán', () => {
    expect(CART_OUT_OF_STOCK).toBe('Sản phẩm đã hết hàng');
    expect(CART_OVER_STOCK_BLOCKED).toBe('Có sản phẩm vượt số hàng còn. Bạn giảm số lượng để thanh toán nhé.');
    expect(cartOutOfStockBlocked(['Kính'])).toBe('"Kính" đã hết hàng. Bỏ chọn hoặc xoá sản phẩm này để thanh toán.');
    expect(cartOutOfStockBlocked(['A', 'B'])).toBe('"A", "B" đã hết hàng. Bỏ chọn hoặc xoá các sản phẩm này để thanh toán.');
  });
  it('thanh dính chỉ nêu số món hết hàng, không liệt kê tên', () => {
    expect(cartSoldOutCount(3, true)).toBe('3 sản phẩm đã hết hàng, được giữ lại trong giỏ.');
    expect(cartSoldOutCount(2, false)).toBe('2 sản phẩm đã hết hàng. Bỏ chọn hoặc xoá để thanh toán.');
  });
  it('giỏ trống', () => {
    expect(CART_EMPTY).toEqual({ heading: 'Giỏ hàng đang trống', body: 'Khám phá sản phẩm Tubu chọn riêng cho bạn', cta: 'Khám phá ngay' });
  });
  it('điểm bị giữ', () => {
    expect(heldPointsNote(1250)).toBe('1.250 điểm chưa dùng được: đơn còn trong hạn hoặc đang xử lý đổi/trả');
  });
});
