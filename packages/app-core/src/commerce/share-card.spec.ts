import { describe, expect, it } from 'vitest';
import { productShareDescription, sharePriceLine } from './share-card';
import { SHARE_DESCRIPTION_MAX } from './share-offer';

const OFFER = { amount: 30_000, minOrder: 199_000 };

describe('sharePriceLine', () => {
  it('giá thường', () => expect(sharePriceLine(129_000, null)).toBe('129.000đ'));
  it('có giá gạch cao hơn: nêu % giảm và giá cũ', () =>
    expect(sharePriceLine(129_000, 160_000)).toBe('129.000đ (giảm 19%, giá cũ 160.000đ)'));
  it('giá gạch bằng hoặc thấp hơn giá bán: bỏ phần giảm', () => {
    expect(sharePriceLine(129_000, 129_000)).toBe('129.000đ');
    expect(sharePriceLine(129_000, 100_000)).toBe('129.000đ');
  });
  it('giảm dưới 1% vẫn khớp huy hiệu trang: giảm 1%, không bao giờ 0%', () => expect(sharePriceLine(99_999, 100_000)).toBe('99.999đ (giảm 1%, giá cũ 100.000đ)'));
  it('giảm gần 100% bị kẹp 99% như huy hiệu trang', () => expect(sharePriceLine(1_000, 300_000)).toBe('1.000đ (giảm 99%, giá cũ 300.000đ)'));
  it.each([0, -5, NaN, Infinity])('giá %p không hợp lệ: rỗng, không in 0đ', (p) =>
    expect(sharePriceLine(p, 100_000)).toBe(''),
  );
});

describe('productShareDescription', () => {
  it('giá trước, ưu đãi khách mới, rồi mô tả sản phẩm', () => {
    const d = productShareDescription(129_000, 160_000, 'Bền, giặt được', OFFER);
    expect(d.startsWith('129.000đ (giảm 19%, giá cũ 160.000đ). ')).toBe(true);
    expect(d).toContain('30.000đ');
    expect(d.endsWith('Bền, giặt được')).toBe(true);
  });
  it('không có giá: chỉ ưu đãi và mô tả', () => {
    const d = productShareDescription(0, null, 'mô tả', null);
    expect(d.startsWith('0')).toBe(false);
    expect(d).toContain('mô tả');
  });
  it('mô tả dài bị cắt, giá và ưu đãi còn nguyên, tổng không vượt giới hạn zmp-sdk', () => {
    const d = productShareDescription(50_000, null, 'x'.repeat(2000), OFFER);
    expect(d.length).toBeLessThanOrEqual(SHARE_DESCRIPTION_MAX);
    expect(d.startsWith('50.000đ. ')).toBe(true);
    expect(d).toContain('30.000đ');
  });
});
