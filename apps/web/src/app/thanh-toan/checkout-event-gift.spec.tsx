// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { rememberGuestSelection } from '@/lib/checkout-selection';

/** Đơn chỉ có quà vòng quay: cờ `event_wheel.enabled` tắt thì trang thanh toán vẫn báo giá và đặt được, không báo giỏ trống. */
const ADDR = {
  id: 'a1', recipient: 'An', phone: '0912345678', province: 'Hà Nội', district: '', ward: 'Ba Đình', street: '1 Phố Huế',
  provinceCode: '84_VN01', districtCode: '', wardCode: '84_VN01_00004', isDefault: true,
};
const m = vi.hoisted(() => ({ gift: null as unknown, quote: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'u', walletBalance: 0 }, status: 'authenticated' }) }));
vi.mock('@/lib/geo-client', () => ({ getProvinces: async () => [], getCommunes: async () => [] }));
vi.mock('@/lib/shop-client', async (orig) => ({
  ...(await orig<typeof import('@/lib/shop-client')>()),
  getCart: async () => ({ items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 199_000, itemCount: 0 }),
  getPublicConfig: async () => ({ freeshipThreshold: 199_000, eventWheelEnabled: false }),
  getMe: async () => ({ pointsBalance: 0, walletBalance: 0 }),
  getMyCoupons: async () => [],
  getAddresses: async () => [ADDR],
  checkoutQuote: (...args: unknown[]) => m.quote(...args),
}));
vi.mock('@/lib/core-http', async (orig) => {
  const real = await orig<typeof import('@/lib/core-http')>();
  return {
    ...real,
    coreHttp: {
      ...real.coreHttp,
      get: async (path: string) => {
        if (path === '/event-wheel/cart-gift') return { gift: m.gift, suggestions: [] };
        throw new Error(`chưa mock ${path}`);
      },
    },
  };
});

import CheckoutPage from './page';

const GIFT = {
  claimId: 'c1', label: 'Ly tre', productName: 'Ly tre Pineboo', imageUrl: null, expiresAt: '2027-01-05T00:00:00Z',
  freeshipThresholdVnd: 199_000, flatFee: 19_000, freeLine: 'Đơn đã được miễn phí giao', moreLine: 'Mua thêm {0} để được miễn phí giao',
};
let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CheckoutPage />);
  mounted.push(r);
  await flush(10);
  return r.container;
};
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  m.quote.mockReset().mockResolvedValue({
    subtotal: 0, discount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee: 19_000, total: 19_000, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0, eventGift: GIFT,
  });
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
});

describe('/thanh-toan: đơn chỉ có quà vòng quay khi cờ tắt', () => {
  it('còn quà trong giỏ: báo giá và dựng form', async () => {
    m.gift = GIFT;
    const c = await mount();
    expect(m.quote).toHaveBeenCalled();
    expect(c.textContent).not.toContain('Giỏ hàng đang trống');
    expect(c.textContent).toContain('Phương thức thanh toán');
  });

  it('nói phí giao theo báo giá trước khi đặt, một câu duy nhất', async () => {
    m.gift = GIFT;
    m.quote.mockResolvedValue({
      subtotal: 0, discount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee: 25_000, total: 25_000, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0, eventGift: GIFT,
    });
    const c = await mount();
    await flush(10);
    const text = c.querySelector('[aria-label="Quà tặng sự kiện"] [role=status]')?.textContent?.replace(/\s/g, ' ');
    expect(text).toBe('Đơn chỉ có quà tính phí giao 25.000đ. Mua thêm đủ 199.000đ để được miễn phí giao.');
  });

  it('món khách chọn lúc chưa đăng nhập chưa sang giỏ tài khoản: không báo giá đơn chỉ có quà (máy chủ sẽ tính cả giỏ), mời về giỏ', async () => {
    m.gift = GIFT;
    rememberGuestSelection(['v-A']);
    const c = await mount();
    expect(m.quote).not.toHaveBeenCalled();
    expect(c.textContent).toContain('Món bạn chọn không còn trong giỏ');
  });

  it('không có quà: báo giỏ trống như cũ, không báo giá', async () => {
    m.gift = null;
    const c = await mount();
    expect(c.textContent).toContain('Giỏ hàng đang trống');
    expect(m.quote).not.toHaveBeenCalled();
  });
});
