import { describe, expect, it } from 'vitest';
import { CHECKOUT_PRICE_VAT_NOTE, checkoutPriceVatNote, checkoutTrustStrip } from './checkout-trust';

describe('checkoutTrustStrip (TB-38)', () => {
  it('cờ tắt/thiếu/không phải boolean true → null (DOM không đổi)', () => {
    for (const enabled of [undefined, false, 'true', 1, null]) expect(checkoutTrustStrip({ enabled, returnWindowDays: 7, hotline: '0984 606 774' })).toBeNull();
  });

  it('cờ bật: số ngày đổi trả lấy từ cấu hình (không gõ cứng), kiểm hàng, hotline', () => {
    const v = checkoutTrustStrip({ enabled: true, returnWindowDays: 14, hotline: '0900 000 111' })!;
    expect(v.items.map((i) => i.key)).toEqual(['returns', 'inspect', 'hotline']);
    expect(v.items[0]!.text).toContain('14 ngày');
    expect(checkoutTrustStrip({ enabled: true, returnWindowDays: 3, hotline: 'x' })!.items[0]!.text).toContain('3 ngày');
    expect(v.items[2]!.text).toContain('0900 000 111');
    expect(v.items[2]!.tel).toBe('0900000111');
    expect(checkoutTrustStrip({ enabled: true, returnWindowDays: 3, hotline: 'x' })!.items[2]!.tel).toBeUndefined();
  });

  it('đổi trả tắt (0 ngày) bỏ dòng đổi trả; hotline trống bỏ dòng hotline; chưa biết số ngày thì nói chung không điền số', () => {
    expect(checkoutTrustStrip({ enabled: true, returnWindowDays: 0, hotline: '  ' })!.items.map((i) => i.key)).toEqual(['inspect']);
    const unknown = checkoutTrustStrip({ enabled: true, returnWindowDays: undefined, hotline: null })!;
    expect(unknown.items[0]!.text).not.toMatch(/\d/);
  });
});

describe('checkoutPriceVatNote', () => {
  it('mặc định trống → null (ẩn)', () => {
    expect(CHECKOUT_PRICE_VAT_NOTE).toBe('');
    expect(checkoutPriceVatNote()).toBeNull();
    expect(checkoutPriceVatNote('   ')).toBeNull();
  });

  it('có chữ → hiện chữ đã cắt khoảng trắng', () => {
    expect(checkoutPriceVatNote('  Giá đã gồm VAT.  ')).toBe('Giá đã gồm VAT.');
  });
});
