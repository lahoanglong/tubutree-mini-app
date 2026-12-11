// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

// Địa chỉ ngoài vùng giao Thực phẩm/Hoa: báo bằng lời máy chủ ngay ở chỗ dòng lỗi báo giá, kèm một chạm đặt riêng hàng Gia dụng.

const mocks = vi.hoisted(() => ({ quoteCalls: [] as (string[] | undefined)[], message: '' }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'u' }, status: 'authenticated', initialized: true }) }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN01', name: 'Hà Nội' }],
  getCommunes: async () => [{ code: '84_VN01_001', name: 'Cầu Giấy' }],
}));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: async () => ({
    items: [
      { id: 'f1', variationId: 'v1', productName: 'Bánh quy', variationName: 'Hộp', slug: 'banh-quy', thumbnail: null, unitPrice: 100000, quantity: 1, stock: 5, total: 100000, foodLine: true },
      { id: 'g1', variationId: 'v2', productName: 'Dầu gội', variationName: '500ml', slug: 'dau-goi', thumbnail: null, unitPrice: 300000, quantity: 1, stock: 5, total: 300000 },
      { id: 'g2', variationId: 'v3', productName: 'Nước rửa chén', variationName: '1L', slug: 'nuoc-rua-chen', thumbnail: null, unitPrice: 50000, quantity: 1, stock: 5, total: 50000 },
    ],
    couponCode: null, subtotal: 450000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 3,
  }),
  getMyCoupons: async () => [],
  placeOrder: async () => null,
  getAddresses: async () => [ADDR],
  getPublicConfig: () => Promise.resolve({ freeshipThreshold: 500000 }),
  checkoutQuote: async (_addressId: string, _points: number, _ctv: unknown, itemIds?: string[]) => {
    mocks.quoteCalls.push(itemIds);
    if (!itemIds || itemIds.includes('f1')) throw new ApiError(mocks.message, 400, 'ZONE_HCM_ONLY');
    return {
      subtotal: 350000, discount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee: 30000, total: 380000, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0,
      shipments: [{ key: 'k0', fulfiller: { kind: 'TUBU', storefrontId: null, name: 'TUBU' }, itemIds, subtotal: 350000, discount: 0, shippingFee: 30000, total: 380000 }],
    };
  },
}));

import { ApiError } from '@/lib/client-api';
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
  mocks.quoteCalls = [];
  mocks.message = 'Thực phẩm Chợ Deli chỉ giao trong TP.HCM, chưa giao tới Bình Dương, Bà Rịa - Vũng Tàu và Côn Đảo.';
  sessionStorage.clear();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/thanh-toan — địa chỉ ngoài vùng giao Thực phẩm/Hoa', () => {
  it('hiện nguyên lời máy chủ, không có nút Thử lại (thử lại không đổi được gì), có nút một chạm cho hàng Gia dụng', async () => {
    const c = await mount();
    const hint = c.querySelector('[data-testid="zone-address-hint"]')!;
    expect(hint.textContent).toContain('chưa giao tới Bình Dương, Bà Rịa - Vũng Tàu và Côn Đảo');
    expect(c.querySelector('[data-testid="zone-keep-general"]')!.textContent).toContain('2 món');
    expect(Array.from(c.querySelectorAll('button')).some((b) => /thử lại/i.test(b.textContent ?? ''))).toBe(false);
  });

  it('bấm nút: báo giá chạy lại chỉ với hàng Gia dụng, khối báo biến mất, hàng Thực phẩm vẫn nằm trong giỏ (không xoá)', async () => {
    const c = await mount();
    click(c.querySelector('[data-testid="zone-keep-general"]'));
    await flush(15);
    expect(mocks.quoteCalls.at(-1)).toEqual(['g1', 'g2']);
    expect(c.querySelector('[data-testid="zone-address-hint"]')).toBeNull();
    expect(JSON.parse(sessionStorage.getItem('tubu_checkout_selection')!)).toEqual({ itemIds: ['g1', 'g2'] });
  });
});
