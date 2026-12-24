import { describe, expect, it } from 'vitest';
import { WEB_CART_PARAM, WEB_CART_TTL_MS, decodeWebCart, encodeWebCart } from './web-cart-link';

const NOW = Date.UTC(2026, 11, 23, 3, 0, 0);

describe('giỏ khách vãng lai đi trong link web sang Mini App', () => {
  it('mã hoá rồi giải mã ra đúng món và số lượng; ký tự không bị URLSearchParams đổi thành %', () => {
    const raw = encodeWebCart([{ variationId: 'cmA_1-x', quantity: 2 }, { variationId: 'v2', quantity: 99 }], NOW)!;
    expect(new URLSearchParams({ [WEB_CART_PARAM]: raw }).toString()).toBe(`${WEB_CART_PARAM}=${raw}`);
    expect(decodeWebCart(raw, NOW + 1000)).toEqual({ id: NOW, lines: [{ variationId: 'cmA_1-x', quantity: 2 }, { variationId: 'v2', quantity: 99 }] });
  });

  it('giỏ trống hay chỉ có dòng hỏng: không có tham số', () => {
    expect(encodeWebCart([], NOW)).toBeNull();
    expect(encodeWebCart([{ variationId: 'a b', quantity: 1 }, { variationId: 'ok', quantity: 0 }], NOW)).toBeNull();
  });

  it('link quá hạn hoặc mốc ở tương lai xa: bỏ', () => {
    const raw = encodeWebCart([{ variationId: 'v', quantity: 1 }], NOW)!;
    expect(decodeWebCart(raw, NOW + WEB_CART_TTL_MS + 1)).toBeNull();
    expect(decodeWebCart(raw, NOW - WEB_CART_TTL_MS)).toBeNull();
  });

  it('chuỗi bẩn: bỏ dòng hỏng, giữ dòng đúng; tối đa 30 dòng, kẹp 99 mỗi dòng, dòng trùng lấy số lớn', () => {
    const t = NOW.toString(36);
    expect(decodeWebCart(`${t}*ok.2*xấu.1*ok2.x*ok3.500*ok.5`, NOW)!.lines).toEqual([{ variationId: 'ok', quantity: 5 }, { variationId: 'ok3', quantity: 99 }]);
    expect(decodeWebCart(`${t}*${Array.from({ length: 50 }, (_, i) => `v${i}.1`).join('*')}`, NOW)!.lines).toHaveLength(30);
    for (const bad of [null, '', 'abc', t, `${t}*`, '!!*v.1']) expect(decodeWebCart(bad, NOW)).toBeNull();
  });
});
