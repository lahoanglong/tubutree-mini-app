import { describe, expect, it } from 'vitest';
import type { ProductCard } from '../api/catalog';
import { FORBIDDEN_TERMS } from '../shop-copy';
import { SCAN_SHOP_COPY, SCAN_SHOP_MAX, scanShopOfferLine, scanShopPicks } from './scan-shop';

const TUBU = { kind: 'TUBU' as const, name: 'Tubu Tree', shippingFee: null, freeShipFrom: null };
const card = (id: string, over: Partial<ProductCard> = {}) =>
  ({ id, slug: id, name: id, thumbnail: null, basePrice: 50_000, salePrice: null, isFeatured: false, inStock: true, fulfiller: TUBU, ...over }) as ProductCard;

describe('scanShopPicks', () => {
  it('giữ thứ tự bán chạy, tối đa 6 món', () => {
    const out = scanShopPicks(Array.from({ length: 12 }, (_, i) => card(`p${i}`)));
    expect(SCAN_SHOP_MAX).toBe(6);
    expect(out.map((p) => p.id)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5']);
  });

  it('bỏ món hết hàng, món gian hàng tự giao, món chưa rõ ai giao và món lặp', () => {
    const out = scanShopPicks([
      card('het', { inStock: false }),
      card('doi-tac', { fulfiller: { ...TUBU, kind: 'MERCHANT' } }),
      card('tam-nghi', { fulfiller: { ...TUBU, kind: 'UNAVAILABLE' } }),
      card('khong-ro', { fulfiller: undefined }),
      card('ok'),
      card('ok'),
    ]);
    expect(out.map((p) => p.id)).toEqual(['ok']);
  });

  it('chưa có dữ liệu thì rỗng', () => {
    expect(scanShopPicks(undefined)).toEqual([]);
  });
});

describe('scanShopOfferLine', () => {
  it('đăng nhập Zalo chưa mở (tắt, thiếu, chuỗi "true") hoặc chưa có cấu hình: không mời', () => {
    for (const v of [false, undefined, 'true']) expect(scanShopOfferLine({ loginZaloFirst: v })).toBeNull();
    expect(scanShopOfferLine(undefined)).toBeNull();
  });

  it('khách chưa đăng nhập không thấy số tiền hay mã, dù cấu hình có ưu đãi khách mới', () => {
    const cfg = { loginZaloFirst: true, freeshipThreshold: 199_000, newCustomer: { welcomeVoucher: { amount: 30_000, minOrder: 199_000 } } };
    expect(scanShopOfferLine(cfg)).toBe('Đăng nhập Zalo để nhận ưu đãi thành viên');
  });

  it('chữ không dính từ cấm', () => {
    for (const [k, v] of Object.entries(SCAN_SHOP_COPY)) for (const t of FORBIDDEN_TERMS) expect(t.pattern.test(v), `${k}: ${t.use}`).toBe(false);
  });
});
