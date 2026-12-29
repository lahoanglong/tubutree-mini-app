import { describe, expect, it } from 'vitest';
import type { CouponDTO } from './api/loyalty';
import { cartVoucherHint } from './commerce/cart-voucher-hint';

const NOW = Date.parse('2026-12-29T05:00:00Z');
const ship: CouponDTO = { code: 'SHIP', type: 'FREESHIP', value: 0, minOrder: 300_000, maxDiscount: null, endAt: new Date(NOW + 86_400_000).toISOString() };
const ctx = { subtotal: 201_000, now: NOW, previews: new Map([['SHIP', { code: 'SHIP', eligible: false, discount: 0, shortfall: 99_000 }]]) };

describe('góp ý người thử đợt 2', () => {
  it('giỏ đã miễn phí giao hàng thì không mời mua thêm để mở mã miễn phí giao hàng', () => {
    expect(cartVoucherHint([ship], ctx).unlock?.code).toBe('SHIP');
    expect(cartVoucherHint([ship], { ...ctx, freeShipReached: true }).unlock).toBeNull();
  });
});
