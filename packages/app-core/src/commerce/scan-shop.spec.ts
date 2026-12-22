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
  const cfg = (amount: number, minOrder: number, enabled: boolean, minSubtotal = 0) => ({
    loginZaloFirst: true as unknown,
    freeshipThreshold: 199_000,
    newCustomer: { welcomeVoucher: { amount, minOrder }, firstOrderFreeShip: { enabled, minSubtotal } },
  });

  it('đăng nhập Zalo chưa mở (tắt, thiếu, chuỗi "true"): không hứa gì vì tài khoản Email/Google không nhận được', () => {
    for (const v of [false, undefined, 'true']) expect(scanShopOfferLine({ ...cfg(30_000, 199_000, true, 99_000), loginZaloFirst: v })).toBeNull();
  });

  it('ngưỡng đơn đầu không thấp hơn ngưỡng miễn phí giao chung thì không gọi là ưu đãi khách mới', () => {
    expect(scanShopOfferLine(cfg(30_000, 199_000, true, 199_000))).toBe('Khách mới đăng nhập Zalo để nhận mã 30.000đ cho đơn từ 199.000đ.');
    expect(scanShopOfferLine(cfg(0, 0, true, 250_000))).toBeNull();
    expect(scanShopOfferLine({ ...cfg(0, 0, true, 99_000), freeshipThreshold: undefined })).toBeNull();
  });

  it('chữ không dính từ cấm', () => {
    for (const [k, v] of Object.entries(SCAN_SHOP_COPY)) for (const t of FORBIDDEN_TERMS) expect(t.pattern.test(v), `${k}: ${t.use}`).toBe(false);
  });

  it('cả hai đang bật: nói đủ hai quyền lợi, số lấy từ cấu hình', () => {
    expect(scanShopOfferLine(cfg(30_000, 199_000, true, 99_000))).toBe(
      'Khách mới đăng nhập Zalo để nhận miễn phí giao đơn đầu từ 99.000đ và mã 30.000đ cho đơn từ 199.000đ.',
    );
  });

  it('mức tối thiểu 0 thì không ghi "từ 0đ"', () => {
    expect(scanShopOfferLine(cfg(30_000, 0, true, 0))).toBe('Khách mới đăng nhập Zalo để nhận miễn phí giao đơn đầu và mã 30.000đ.');
  });

  it('chỉ nói quyền lợi đang bật', () => {
    expect(scanShopOfferLine(cfg(0, 0, true, 99_000))).toBe('Khách mới đăng nhập Zalo để nhận miễn phí giao đơn đầu từ 99.000đ.');
    expect(scanShopOfferLine(cfg(20_000, 150_000, false))).toBe('Khách mới đăng nhập Zalo để nhận mã 20.000đ cho đơn từ 150.000đ.');
  });

  it('tắt cả hai, thiếu cấu hình hay số hỏng: không có dòng nào', () => {
    expect(scanShopOfferLine(cfg(0, 0, false))).toBeNull();
    expect(scanShopOfferLine({})).toBeNull();
    expect(scanShopOfferLine(undefined)).toBeNull();
    const on = { loginZaloFirst: true, freeshipThreshold: 199_000 };
    expect(scanShopOfferLine({ ...on, newCustomer: { welcomeVoucher: { amount: '30000' }, firstOrderFreeShip: { enabled: 'true', minSubtotal: 0 } } })).toBeNull();
    expect(scanShopOfferLine({ ...on, newCustomer: { welcomeVoucher: null, firstOrderFreeShip: { enabled: true, minSubtotal: Number.NaN } } })).toBeNull();
  });
});
