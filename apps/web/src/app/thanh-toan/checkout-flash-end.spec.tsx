// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, type Rendered } from '@/test-utils/dom';

/** Diễn tập 23:59 ngày 31/12: khách đứng ở trang thanh toán lúc Giá sốc hết giờ. */
const END = '2026-12-31T16:59:00.000Z';
const m = vi.hoisted(() => ({ quote: vi.fn(), cart: vi.fn(), placeOrder: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'u' }, status: 'authenticated' }) }));
vi.mock('@/lib/geo-client', () => ({ getProvinces: async () => [], getCommunes: async () => [] }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: () => m.cart(),
  getMyCoupons: async () => [],
  getAddresses: async () => [
    { id: 'a1', recipient: 'An', phone: '0912345678', province: 'Hà Nội', district: '', ward: 'Ba Đình', street: '1 Phố Huế', provinceCode: '84_VN01', districtCode: '', wardCode: '84_VN01_00004', isDefault: true },
  ],
  checkoutQuote: () => m.quote(),
  placeOrder: (...a: unknown[]) => m.placeOrder(...a),
}));

import CheckoutPage from './page';

/** Máy chủ hết giờ muộn hơn điện thoại bấy nhiêu ms. */
let late = 0;
const live = () => Date.now() < Date.parse(END) + late;
const price = () => (live() ? 85_000 : 100_000);
let r: Rendered | undefined;
const pass = async (ms: number) => {
  for (let i = 0; i < 10; i += 1) await act(async () => void (await vi.advanceTimersByTimeAsync(ms / 10)));
};
const placeButton = () => [...r!.container.querySelectorAll('button')].find((b) => /^Đặt hàng/.test(b.textContent ?? ''))!;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-31T16:58:00Z') });
  late = 0;
  m.placeOrder.mockReset();
  m.cart.mockReset().mockImplementation(async () => ({
    items: [
      { id: 'i1', variationId: 'v1', productName: 'Dầu gội', variationName: null, slug: 'dau-goi', thumbnail: null, unitPrice: price(), quantity: 1, stock: 5, total: price(), isFlash: live(), ...(live() ? { flashEndAt: END } : {}) },
    ],
    couponCode: null, subtotal: price(), discount: 0, freeship: false, freeshipThreshold: 500_000, itemCount: 1,
  }));
  m.quote.mockReset().mockImplementation(async () => ({
    subtotal: price(), discount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee: 30_000, total: price() + 30_000, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0,
  }));
});
afterEach(() => {
  r?.unmount();
  r = undefined;
  vi.useRealTimers();
});

describe('/thanh-toan lúc Giá sốc hết giờ', () => {
  it('trang đang mở tự lấy giá mới và báo tổng mới', async () => {
    r = render(<CheckoutPage />);
    await pass(2_000);
    expect(r.container.textContent).toContain('115.000đ');
    await pass(62_000);
    await pass(1_000);
    expect(r.container.textContent).not.toContain('115.000đ');
    expect(r.container.textContent).toContain('130.000đ');
    expect(r.container.querySelector('[data-testid="checkout-price-updated"]')!.textContent).toContain('130.000đ');
  });

  it('điện thoại chạy nhanh 3 giây: chưa báo gì khi máy chủ còn trả giá cũ, tự hỏi lại tới khi ra giá mới', async () => {
    late = 3_000;
    r = render(<CheckoutPage />);
    await pass(2_000);
    await pass(58_500);
    await pass(100);
    expect(r.container.textContent).toContain('115.000đ');
    expect(r.container.querySelector('[data-testid="checkout-price-updated"]')).toBeNull();
    await pass(12_000);
    expect(r.container.textContent).not.toContain('115.000đ');
    expect(r.container.querySelector('[data-testid="checkout-price-updated"]')!.textContent).toContain('130.000đ');
  });

  it('khung giờ kế cùng giá: tổng không đổi thì không báo đã cập nhật giá', async () => {
    m.cart.mockImplementation(async () => ({
      items: [
        { id: 'i1', variationId: 'v1', productName: 'Dầu gội', variationName: null, slug: 'dau-goi', thumbnail: null, unitPrice: 85_000, quantity: 1, stock: 5, total: 85_000, isFlash: true, flashEndAt: live() ? END : '2026-12-31T20:00:00.000Z' },
      ],
      couponCode: null, subtotal: 85_000, discount: 0, freeship: false, freeshipThreshold: 500_000, itemCount: 1,
    }));
    m.quote.mockImplementation(async () => ({
      subtotal: 85_000, discount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee: 30_000, total: 115_000, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0,
    }));
    r = render(<CheckoutPage />);
    await pass(2_000);
    const before = m.quote.mock.calls.length;
    await pass(62_000);
    await pass(1_000);
    expect(m.quote.mock.calls.length).toBe(before + 1);
    expect(r.container.querySelector('[data-testid="checkout-price-updated"]')).toBeNull();
  });

  it('đang gửi đơn đúng lúc hết giờ: không tải lại báo giá giữa chừng', async () => {
    m.placeOrder.mockReturnValue(new Promise(() => undefined));
    r = render(<CheckoutPage />);
    await pass(2_000);
    act(() => placeButton().click());
    await pass(100);
    expect(m.placeOrder).toHaveBeenCalledTimes(1);
    const before = m.quote.mock.calls.length;
    await pass(62_000);
    expect(m.quote.mock.calls.length).toBe(before);
  });
});
