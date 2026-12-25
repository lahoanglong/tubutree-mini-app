// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

const mocks = vi.hoisted(() => ({ config: {} as Record<string, unknown>, blocked: {} as Record<string, string> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'u' }, status: 'authenticated', initialized: true }) }));
vi.mock('@/lib/geo-client', () => ({ getProvinces: async () => [], getCommunes: async () => [] }));
vi.mock('@/lib/core-http', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/core-http')>();
  return {
    ...orig,
    coreHttp: {
      ...orig.coreHttp,
      get: (path: string, opts?: unknown) => (path === '/config/public' ? Promise.resolve(mocks.config) : orig.coreHttp.get(path, opts as never)),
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
  getAddresses: async () => [ADDR],
  getPublicConfig: () => Promise.resolve(mocks.config),
  checkoutQuote: async () => ({
    subtotal: 300000, discount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee: 30000, total: 330000, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0,
    blockedPaymentMethods: mocks.blocked,
  }),
}));

import CheckoutPage from './page';
import { loadCheckoutPanels } from '@/components/checkout/checkout-panels-load';

beforeAll(() => loadCheckoutPanels());

const ADDR = {
  id: 'a1', recipient: 'Nguyễn An', phone: '0912345678', province: 'Hà Nội', district: '', ward: 'Cầu Giấy', street: '1 Xuân Thuỷ',
  provinceCode: '84_VN01', districtCode: '', wardCode: '84_VN01_001', isDefault: true,
};
let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CheckoutPage />);
  mounted.push(r);
  await flush(10);
  return r.container;
};

beforeEach(() => {
  mocks.config = { freeshipThreshold: 500000, shippingEta: null };
  mocks.blocked = {};
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
});

describe('/thanh-toan: tạm dừng nhận chuyển khoản', () => {
  it('cờ bật: không còn dòng chuyển khoản, COD vẫn chọn được', async () => {
    mocks.config = { ...mocks.config, bankTransferPaused: true };
    mocks.blocked = { BANK_TRANSFER: 'Tubu đang tạm dừng nhận chuyển khoản.' };
    const c = await mount();
    expect(c.textContent).toContain('Thanh toán khi nhận hàng (COD)');
    expect(c.textContent?.toLowerCase()).not.toContain('chuyển khoản');
  });

  it('cờ vừa tắt mà cấu hình còn đệm bản cũ: cách trang tự chọn phải hiện ra, không chọn ngầm', async () => {
    mocks.config = { ...mocks.config, bankTransferPaused: true };
    mocks.blocked = { COD: 'Vượt trần COD.' };
    const c = await mount();
    const checked = Array.from(c.querySelectorAll<HTMLInputElement>('input[type="radio"]')).filter((x) => x.checked);
    expect(checked.some((x) => x.closest('label')?.textContent?.includes('Chuyển khoản ngân hàng'))).toBe(true);
  });

  it('cờ tắt: vẫn có dòng chuyển khoản như trước', async () => {
    expect((await mount()).textContent).toContain('Chuyển khoản ngân hàng');
  });
});
