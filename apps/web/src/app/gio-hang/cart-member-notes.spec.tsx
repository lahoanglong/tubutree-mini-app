// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

// Ghi chú giá thành viên theo dòng giỏ: chỉ dòng có ĐÚNG mã đang giảm được ghi "đã tính"; lời báo Giờ vàng kèm giảm > 0 vẫn là đã áp.

const state = vi.hoisted(() => ({ cart: null as unknown, views: new Map<string, unknown>() }));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: { id: 'u' }, status: 'authenticated', initialized: true }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/gio-hang' }));
vi.mock('@/lib/member-prices', async (orig) => ({
  ...(await orig<typeof import('@/lib/member-prices')>()),
  useMemberPrices: () => state.views,
}));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: async () => state.cart,
  getMyCoupons: async () => [],
  getCouponPreviews: async () => [],
  getCartSelection: async () => {
    throw new Error('chưa mock');
  },
}));

import CartPage from './cart-page';

const line = (over: Record<string, unknown>) => ({
  id: 'a', productId: 'p1', variationId: 'va', productName: 'Dầu gội bồ kết', variationName: '500ml', slug: 'dau-goi', thumbnail: null,
  unitPrice: 120000, quantity: 1, stock: 5, total: 120000, ...over,
});
const LINE_B = { id: 'b', productId: 'p2', variationId: 'vb', productName: 'Xà bông cỏ', slug: 'xa-bong' };
const view = (productId: string, variationId: string, code: string, price: number, perOrder = true) => ({
  productId, variationId, price, retailPrice: 120000, voucher: { code, title: null, endAt: '2099-01-01T00:00:00.000Z', discount: 120000 - price, perOrder }, label: 'AFTER_VOUCHER', autoApply: true,
});
const cartOf = (over: Record<string, unknown> = {}) => ({
  items: [line({}), line(LINE_B)], couponCode: null, subtotal: 240000, discount: 0, freeship: true, freeshipThreshold: 100000, itemCount: 2, ...over,
});

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CartPage />);
  mounted.push(r);
  await flush(6);
  return r.container;
};
const notes = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-testid="cart-member-note"]')].map((n) => `${n.closest('[data-testid="cart-line"]')?.getAttribute('data-variation-id')}:${n.getAttribute('data-applied')}:${n.textContent}`);

beforeEach(() => {
  sessionStorage.clear();
  state.cart = cartOf();
  state.views = new Map([
    ['p1', view('p1', 'va', 'GIAM5', 115000)],
    ['p2', view('p2', 'vb', 'GIAM15', 105000)],
  ]);
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/gio-hang — ghi chú giá thành viên theo dòng', () => {
  it('chưa có mã nào đang giảm: mỗi dòng nói giá khi dùng mã CỦA MÌNH', async () => {
    const out = notes(await mount());
    expect(out).toHaveLength(2);
    expect(out[0]).toContain('va:false:Giá sau voucher 115.000đ khi dùng mã GIAM5');
    expect(out[1]).toContain('vb:false:Giá sau voucher 105.000đ khi dùng mã GIAM15');
  });

  it('mã GIAM15 (của dòng B) đang giảm: chỉ dòng B ghi "đã tính"; dòng A không bị mời đổi sang mã GIAM5 kém hơn', async () => {
    state.cart = cartOf({ couponCode: 'GIAM15', discount: 15000 });
    const out = notes(await mount());
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('vb:true:Giá sau voucher: đã tính theo mã GIAM15');
  });

  it('mã còn trong giỏ nhưng giảm 0đ: chưa áp, dòng nói "khi dùng mã"', async () => {
    state.cart = cartOf({ couponCode: 'GIAM15', discount: 0 });
    const out = notes(await mount());
    expect(out.every((n) => n.includes(':false:'))).toBe(true);
  });

  it('có dòng Giờ vàng (máy chủ gắn lời báo) nhưng mã vẫn giảm 12.000đ: vẫn là đã áp', async () => {
    state.cart = cartOf({ couponCode: 'GIAM15', discount: 12000, couponNotice: 'Dòng Giờ vàng không tính mã giảm giá.' });
    const out = notes(await mount());
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('vb:true:');
  });

  it('thiếu đơn tối thiểu (shortfall): chưa áp', async () => {
    state.cart = cartOf({ couponCode: 'GIAM15', discount: 15000, couponShortfall: 30000 });
    expect(notes(await mount()).every((n) => n.includes(':false:'))).toBe(true);
  });

  it('hai dòng cùng một mã perOrder: chỉ MỘT ghi chú (mã giảm một lần cho cả đơn)', async () => {
    state.views = new Map([
      ['p1', view('p1', 'va', 'GIAM15', 105000)],
      ['p2', view('p2', 'vb', 'GIAM15', 105000)],
    ]);
    state.cart = cartOf({ couponCode: 'GIAM15', discount: 15000 });
    expect(notes(await mount())).toHaveLength(1);
  });

  it('mã phần trăm (không perOrder) dùng chung: mọi dòng đủ điều kiện đều ghi', async () => {
    state.views = new Map([
      ['p1', view('p1', 'va', 'PCT10', 108000, false)],
      ['p2', view('p2', 'vb', 'PCT10', 108000, false)],
    ]);
    state.cart = cartOf({ couponCode: 'PCT10', discount: 24000 });
    expect(notes(await mount())).toHaveLength(2);
  });
});
