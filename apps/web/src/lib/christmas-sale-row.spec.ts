import { describe, expect, it } from 'vitest';
import { liveRoute } from '@tubutree/app-core/merch/route-fallback';
import { seasonRowTarget, saleCodesDue, saleCodesReady } from './christmas-sale-row';

const at = (iso: string) => Date.parse(iso);
const coupon = (over: Record<string, unknown> = {}) => ({ startAt: '2026-12-01T00:00:00.000Z', endAt: '2026-12-12T17:00:00.000Z', usageLimit: null, claimedCount: 0, ...over });
const NOW = at('2026-12-10T08:00:00+07:00');

describe('hàng "Mùa sắm 12/12" chỉ trỏ Mã giảm giá khi giờ máy chủ ≥ 10/12 00:00 VN VÀ kho Nhận mã công khai có mã', () => {
  it('trước 10/12 00:00 giờ VN (kể cả 09/12 23:59): chưa tới giờ dù kho có mã; từ 10/12 00:00 đến hết 12/12 thì tới giờ', () => {
    expect(saleCodesDue(at('2026-12-09T23:59:59+07:00'))).toBe(false);
    expect(saleCodesDue(at('2026-12-09T16:59:59Z'))).toBe(false);
    expect(saleCodesDue(at('2026-12-10T00:00:00+07:00'))).toBe(true);
    expect(saleCodesDue(at('2026-12-12T23:59:59+07:00'))).toBe(true);
    expect(saleCodesDue(at('2026-11-30T10:00:00+07:00'))).toBe(false);
    expect(saleCodesDue(at('2027-11-15T10:00:00+07:00'))).toBe(false);
  });
  it('tới giờ nhưng kho trống, chưa tải, hoặc mã đã hết hạn/hết lượt/chưa mở: chưa sẵn sàng', () => {
    expect(saleCodesReady(NOW, undefined)).toBe(false);
    expect(saleCodesReady(NOW, [])).toBe(false);
    expect(saleCodesReady(NOW, [coupon({ endAt: '2026-12-10T00:30:00.000Z' })])).toBe(false);
    expect(saleCodesReady(NOW, [coupon({ startAt: '2026-12-11T00:00:00.000Z' })])).toBe(false);
    expect(saleCodesReady(NOW, [coupon({ usageLimit: 5, claimedCount: 5 })])).toBe(false);
  });
  it('có ít nhất một mã còn nhận được: sẵn sàng; trước 10/12 thì không dù có mã', () => {
    expect(saleCodesReady(NOW, [coupon({ usageLimit: 5, claimedCount: 5 }), coupon({ usageLimit: 5, claimedCount: 4 })])).toBe(true);
    expect(saleCodesReady(at('2026-12-09T10:00:00+07:00'), [coupon()])).toBe(false);
  });
  it('seasonRowTarget: chưa sẵn sàng thì trỏ Sản phẩm "Xem sản phẩm", sẵn sàng thì Mã giảm giá "Xem mã giảm giá"; hàng Tết luôn Bộ quà', () => {
    const sale = { kind: 'sale' as const, line: 'Mùa sắm 12/12 · còn 2 ngày', cta: 'Xem mã giảm giá' };
    expect(seasonRowTarget(sale, false)).toEqual({ href: liveRoute('/browse', 'web'), cta: 'Xem sản phẩm' });
    expect(seasonRowTarget(sale, true)).toEqual({ href: liveRoute('/vouchers', 'web'), cta: 'Xem mã giảm giá' });
    const tet = { kind: 'tet' as const, line: 'Quà Tết xanh', cta: 'Xem bộ quà' };
    expect(seasonRowTarget(tet, false)).toEqual({ href: liveRoute('/gift-combos', 'web'), cta: 'Xem bộ quà' });
  });
});
