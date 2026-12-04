// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets } from '@/test-utils/a11y';

// W384b: dải cam kết ở thanh toán (cờ checkout.trust_strip_enabled): cờ tắt thì DOM không đổi.

const mocks = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  bodies: [] as Record<string, unknown>[],
  placed: null as unknown,
  events: [] as Array<[string, unknown]>,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'u' }, status: 'authenticated', initialized: true }) }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN01', name: 'Hà Nội' }],
  getCommunes: async () => [{ code: '84_VN01_001', name: 'Cầu Giấy' }],
}));
vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  trackWebEvent: (name: string, props: unknown) => mocks.events.push([name, props]),
}));
vi.mock('@/lib/core-http', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/core-http')>();
  return {
    ...orig,
    coreHttp: {
      ...orig.coreHttp,
      get: (path: string, opts?: unknown) => {
        if (path === '/config/public') return Promise.resolve(mocks.config);
        return orig.coreHttp.get(path, opts as never);
      },
    },
  };
});
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: async () => ({
    items: [{ id: 'i1', variationId: 'v1', productName: 'Dầu gội', variationName: '500ml', slug: 'dau-goi', thumbnail: null, unitPrice: 300000, quantity: 1, stock: 5, total: 300000 }],
    couponCode: null, subtotal: 300000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 1,
  }),
  getMyCoupons: async () => [],
  placeOrder: async (body: Record<string, unknown>) => {
    mocks.bodies.push(body);
    return mocks.placed;
  },
  getAddresses: async () => [ADDR],
  getPublicConfig: () => Promise.resolve(mocks.config),
  checkoutQuote: async () => ({
    subtotal: 300000, discount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee: 30000, total: 330000, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0,
  }),
}));

import { QueryClient } from '@tanstack/react-query';
import CheckoutPage from './page';

import { loadCheckoutPanels } from '@/components/checkout/checkout-panels-load';

// Ô VAT, thẻ chuyển khoản, form địa chỉ và màn đặt xong tải lười (`checkout-panels-lazy`): nạp sẵn như trình duyệt đã tải lúc rảnh, để các khối dựng ngay ở lần vẽ đầu.
beforeAll(() => loadCheckoutPanels());

const ADDR = {
  id: 'a1', recipient: 'Nguyễn An', phone: '0912345678', province: 'Hà Nội', district: '', ward: 'Cầu Giấy', street: '1 Xuân Thuỷ',
  provinceCode: '84_VN01', districtCode: '', wardCode: '84_VN01_001', isDefault: true,
};
const ORDER = {
  id: 'o1', code: 'TUBU2026111557909', status: 'CONFIRMED', subtotal: 300000, discount: 0, shippingFee: 30000, total: 330000, pointsEarned: 0,
  paymentMethod: 'COD', createdAt: '2026-11-17T05:00:00Z', items: [], fulfiller: 'TUBU',
};

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CheckoutPage />);
  mounted.push(r);
  await flush(10);
  return r.container;
};
const html = (c: HTMLElement) => c.innerHTML.replace(/:r[0-9a-z]+:|_r_[0-9a-z]+_/g, 'id');
const EXTRA = { returnWindowDays: 7, support: { hotline: '0984 606 774' } };

beforeEach(() => {
  mocks.config = { freeshipThreshold: 500000, shippingEta: null };
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/thanh-toan — dải cam kết (TB-38)', () => {
  it('cờ tắt (kể cả đã có số ngày và hotline): DOM y hệt API cũ không có các trường đó', async () => {
    const old = html(await mount());
    mocks.config = { ...mocks.config, ...EXTRA, checkoutTrustStrip: false };
    const off = await mount();
    expect(off.textContent).toContain('330.000');
    expect(off.querySelector('[data-ds="checkout-trust-strip"], [data-ds="checkout-vat-note"]')).toBeNull();
    expect(html(off)).toBe(old);
  });

  it('cờ bật: một bản dưới lg, một bản ở cột "Đơn hàng" từ lg; hotline bấm gọi được, đủ vùng chạm', async () => {
    mocks.config = { ...mocks.config, ...EXTRA, checkoutTrustStrip: true };
    const c = await mount();
    const strips = Array.from(c.querySelectorAll<HTMLElement>('[data-ds="checkout-trust-strip"]'));
    expect(strips.map((el) => el.parentElement!.className.includes('lg:hidden'))).toEqual([true, false]);
    expect(strips[1]!.closest('[data-mini-part="place-order"]')).not.toBeNull();
    for (const el of strips) {
      expect(el.querySelector('a')!.getAttribute('href')).toBe('tel:0984606774');
      expect(smallTouchTargets(el)).toEqual([]);
    }
  });
});
