// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// W139: ô "Gói quà + thiệp lời chúc" ở khối Ghi chú (cờ checkout.gift_wrap_enabled, miễn phí): cờ tắt không có ô và không gửi giftWrap.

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
const giftBox = (c: HTMLElement) =>
  Array.from(c.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).find((i) => i.closest('label')?.textContent?.includes('Gói quà + thiệp lời chúc'));
const typeInto = (el: HTMLTextAreaElement, value: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
const place = async (c: HTMLElement) => {
  click(byText(c, 'button', 'Đặt hàng'));
  await flush(10);
  return mocks.bodies[0]!;
};

beforeEach(() => {
  mocks.config = { freeshipThreshold: 500000, shippingEta: null };
  mocks.bodies = [];
  mocks.events = [];
  mocks.placed = { ...ORDER };
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/thanh-toan — ô gói quà + thiệp', () => {
  it('cờ tắt hoặc API cũ: không có ô, thân đơn không có giftWrap', async () => {
    const c = await mount();
    expect(giftBox(c)).toBeUndefined();
    expect(c.textContent).not.toContain('Gói quà');
    expect('giftWrap' in (await place(c))).toBe(false);
  });

  it('cờ bật, không tick: ô gắn nhãn, không tick sẵn, nói miễn phí, chưa có ô lời chúc, thân đơn không có giftWrap', async () => {
    mocks.config = { ...mocks.config, giftWrapEnabled: true };
    const c = await mount();
    const box = giftBox(c)!;
    expect(box).toBeDefined();
    expect(box.checked).toBe(false);
    expect(c.textContent).toContain('Miễn phí. Tubu gói quà');
    expect(c.querySelector('[data-gift-wrap] textarea')).toBeNull();
    expect('giftWrap' in (await place(c))).toBe(false);
  });

  it('tick + lời chúc: thân đơn mang giftWrap.message đã cắt khoảng trắng; ghi chú thường vẫn riêng; tổng tiền không đổi', async () => {
    mocks.config = { ...mocks.config, giftWrapEnabled: true };
    const c = await mount();
    click(giftBox(c)!);
    await flush(2);
    const area = c.querySelector<HTMLTextAreaElement>('[data-gift-wrap] textarea')!;
    expect(area.maxLength).toBe(200);
    typeInto(area, '  Chúc cả nhà năm mới  ');
    await flush(2);
    const body = await place(c);
    expect(body.giftWrap).toEqual({ message: 'Chúc cả nhà năm mới' });
    expect('note' in body).toBe(false);
    expect(c.textContent).toContain('330.000');
  });

  it('ô gói quà mở ra: mọi điều khiển có tên truy cập, ô lời chúc đạt vùng chạm 44px', async () => {
    mocks.config = { ...mocks.config, giftWrapEnabled: true };
    const c = await mount();
    click(giftBox(c)!);
    await flush(2);
    const box = c.querySelector<HTMLElement>('[data-gift-wrap]')!;
    expect(box.querySelector('textarea')).not.toBeNull();
    expect(unnamedControls(box)).toEqual([]);
    expect(smallTouchTargets(box)).toEqual([]);
  });

  it('tick, để trống lời chúc: gói quà không thiệp (giftWrap rỗng)', async () => {
    mocks.config = { ...mocks.config, giftWrapEnabled: true };
    const c = await mount();
    click(giftBox(c)!);
    await flush(2);
    expect((await place(c)).giftWrap).toEqual({});
  });
});
