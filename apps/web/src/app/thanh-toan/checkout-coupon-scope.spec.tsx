// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

// tubu-w137: ô mã giảm giá của thanh toán nhận `productIds` của các món ĐANG MUA (như VoucherSheet ở Mini): mã giới hạn theo sản phẩm không hiện là dùng được trên giỏ không có sản phẩm đó.

const SUBTOTAL = 200000;
const calls = vi.hoisted(() => ({ extra: {} as Record<string, unknown>, couponProps: [] as Record<string, unknown>[] }));
vi.mock('@/components/coupon-box', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/coupon-box')>()),
  CouponBox: (p: Record<string, unknown>) => {
    calls.couponProps.push(p);
    return null;
  },
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'u' }, status: 'authenticated' }) }));
vi.mock('@/lib/geo-client', () => ({ getProvinces: async () => [], getCommunes: async () => [] }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: async () => ({
    items: [
      { id: 'i1', variationId: 'v1', productId: 'prod-dg', productName: 'Dầu gội', variationName: '500ml', slug: 'dau-goi', thumbnail: null, unitPrice: SUBTOTAL, quantity: 1, stock: 5, total: SUBTOTAL },
    ],
    couponCode: null, subtotal: SUBTOTAL, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 1,
  }),
  getMyCoupons: async () => [],
  getAddresses: async () => [
    { id: 'a1', recipient: 'An', phone: '0912345678', province: 'Hà Nội', district: '', ward: 'Cầu Giấy', street: '1 Xuân Thuỷ', provinceCode: 'p', districtCode: '', wardCode: 'w', isDefault: true },
  ],
  checkoutQuote: async () => ({
    subtotal: SUBTOTAL, discount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee: 30000,
    total: SUBTOTAL + 30000, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0,
    ...calls.extra,
  }),
}));

import CheckoutPage from './page';

let mounted: Rendered[] = [];
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  calls.extra = {};
  calls.couponProps = [];
});

describe('/thanh-toan — ô mã giảm giá biết sản phẩm đang mua (tubu-w137)', () => {
  it('truyền productIds của các món đang mua và tạm tính của chúng', async () => {
    const r = render(<CheckoutPage />);
    mounted.push(r);
    await flush(8);
    const last = calls.couponProps[calls.couponProps.length - 1]!;
    expect(last.productIds).toEqual(['prod-dg']);
    expect(last.subtotal).toBe(SUBTOTAL);
  });
});
