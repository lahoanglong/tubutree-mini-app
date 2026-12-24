import { describe, expect, it } from 'vitest';
import { WEB_CART_PARAM, WEB_CART_TTL_MS, decodeWebCart, encodeWebCart } from './web-cart-link';

const NOW = Date.UTC(2026, 11, 23, 3, 0, 0);

describe('giỏ khách vãng lai đi trong link web sang Mini App', () => {
  it('mã hoá rồi giải mã ra đúng món và số lượng; ký tự không bị URLSearchParams đổi thành %', () => {
    const raw = encodeWebCart([{ variationId: 'cmA_1-x', quantity: 2, addedAt: NOW }, { variationId: 'v2', quantity: 99, addedAt: NOW }], NOW)!;
    expect(new URLSearchParams({ [WEB_CART_PARAM]: raw }).toString()).toBe(`${WEB_CART_PARAM}=${raw}`);
    expect(decodeWebCart(raw, NOW + 1000)).toMatchObject([{ variationId: 'cmA_1-x', quantity: 2 }, { variationId: 'v2', quantity: 99 }]);
  });

  it('dấu của dòng: giữ nguyên khi tạo lại link, đổi khi khách đổi số lượng hoặc xoá rồi thêm lại', () => {
    const keyOf = (quantity: number, addedAt: number, now: number) => decodeWebCart(encodeWebCart([{ variationId: 'v', quantity, addedAt }], now), now)![0]!.key;
    const key = keyOf(2, NOW - 9_000, NOW);
    expect(keyOf(2, NOW - 9_000, NOW + 86_400_000)).toBe(key);
    expect(keyOf(3, NOW - 9_000, NOW)).not.toBe(key);
    expect(keyOf(2, NOW, NOW)).not.toBe(key);
  });

  it('giỏ trống hay chỉ có dòng hỏng: không có tham số', () => {
    expect(encodeWebCart([], NOW)).toBeNull();
    expect(encodeWebCart([{ variationId: 'a b', quantity: 1, addedAt: NOW }, { variationId: 'ok', quantity: 0, addedAt: NOW }], NOW)).toBeNull();
  });

  it('link quá hạn hoặc mốc ở tương lai xa: bỏ', () => {
    const raw = encodeWebCart([{ variationId: 'v', quantity: 1, addedAt: NOW }], NOW)!;
    expect(decodeWebCart(raw, NOW + WEB_CART_TTL_MS + 1)).toBeNull();
    expect(decodeWebCart(raw, NOW - WEB_CART_TTL_MS)).toBeNull();
  });

  it('chuỗi bẩn: bỏ dòng hỏng, giữ dòng đúng; tối đa 30 dòng, kẹp 99 mỗi dòng, dòng trùng lấy số lớn', () => {
    const t = NOW.toString(36);
    expect(decodeWebCart(`${t}*ok.2.a*xấu.1.a*ok2.x.a*ok3.500*ok.5.b*ok4.1.HỎNG`, NOW)).toEqual([
      { variationId: 'ok', quantity: 5, key: 'ok.5.b' },
      { variationId: 'ok3', quantity: 99, key: 'ok3.99.0' },
    ]);
    expect(decodeWebCart(`${t}*${Array.from({ length: 50 }, (_, i) => `v${i}.1`).join('*')}`, NOW)).toHaveLength(30);
    for (const bad of [null, '', 'abc', t, `${t}*`, '!!*v.1']) expect(decodeWebCart(bad, NOW)).toBeNull();
  });
});
