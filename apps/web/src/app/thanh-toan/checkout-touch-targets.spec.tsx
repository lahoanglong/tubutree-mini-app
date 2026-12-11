// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets } from '@/test-utils/a11y';

// R30: vùng chạm >= 44px (min-h-11) ở màn thanh toán điện thoại: mọi nút/ô nhập, dòng chọn phương thức thanh toán, nút Đặt hàng dính đáy.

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

beforeEach(() => {
  mocks.config = { freeshipThreshold: 500000, shippingEta: null };
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/thanh-toan — vùng chạm 44px (R30)', () => {
  it('mọi nút và ô nhập trên trang đều đủ vùng chạm', async () => {
    const c = await mount();
    expect(smallTouchTargets(c)).toEqual([]);
  });

  it('mỗi dòng phương thức thanh toán là nhãn cao tối thiểu 44px và có tên truy cập', async () => {
    const c = await mount();
    const radios = Array.from(c.querySelectorAll<HTMLInputElement>('[role="radiogroup"] input[type="radio"][name="pay"]'));
    expect(radios.length).toBeGreaterThanOrEqual(2);
    for (const r of radios) {
      expect(r.closest('label')!.className).toMatch(/\bmin-h-11\b/);
      expect(r.closest('label')!.textContent!.trim().length).toBeGreaterThan(0);
    }
  });

  it('nút Đặt hàng dính đáy ghi kèm tổng tiền và đủ vùng chạm', async () => {
    const c = await mount();
    const placeBtns = Array.from(c.querySelectorAll<HTMLButtonElement>('button')).filter((b) => /Đặt hàng/.test(b.textContent ?? ''));
    expect(placeBtns.length).toBeGreaterThan(0);
    for (const b of placeBtns) expect(b.textContent).toContain('330.000');
    expect(smallTouchTargets(c.ownerDocument.body)).toEqual([]);
  });
});
