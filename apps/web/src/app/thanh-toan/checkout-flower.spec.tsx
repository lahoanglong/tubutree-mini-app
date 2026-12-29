// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { NetworkError } from '@/lib/client-api';

// Đơn hoa La Vie Est Belle (cờ zones.flower_enabled): giỏ có dòng hoa (`flowerLine` của máy chủ, theo gian hàng) thì hiện ô thiệp + người nhận + khung giờ giao và gửi `flower` cùng đơn.

const mocks = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  bodies: [] as Record<string, unknown>[],
  keys: [] as Array<string | undefined>,
  failNext: null as unknown,
  placed: null as unknown,
  events: [] as Array<[string, unknown]>,
  slug: 'dau-goi',
  flowerLine: false,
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
    items: [{ id: 'i1', variationId: 'v1', productName: 'Dầu gội', variationName: '500ml', slug: mocks.slug, ...(mocks.flowerLine ? { flowerLine: true } : {}), thumbnail: null, unitPrice: 300000, quantity: 1, stock: 5, total: 300000 }],
    couponCode: null, subtotal: 300000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 1,
  }),
  getMyCoupons: async () => [],
  placeOrder: async (body: Record<string, unknown>, key?: string) => {
    mocks.bodies.push(body);
    mocks.keys.push(key);
    if (mocks.failNext) {
      const e = mocks.failNext;
      mocks.failNext = null;
      throw e;
    }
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
  // tomorrow() is read again when asserting the order body.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-14T12:00:00+07:00'), shouldAdvanceTime: true });
  mocks.config = { freeshipThreshold: 500000, shippingEta: null };
  mocks.slug = 'dau-goi';
  mocks.flowerLine = false;
  window.sessionStorage.clear();
  mocks.bodies = [];
  mocks.keys = [];
  mocks.failNext = null;
  mocks.events = [];
  mocks.placed = { ...ORDER };
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
  vi.useRealTimers();
});

const setVal = (el: Element, v: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};
// Ô hoa tải bằng chunk riêng (next/dynamic): chờ tới khi ô nhập đã dựng.
const fieldsReady = async (c: HTMLElement) => {
  for (let i = 0; i < 50 && !c.querySelector('[data-flower-fields] textarea'); i++) await flush(2);
};
const tomorrow = () => new Date(Date.now() + 7 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);
const fill = async (c: HTMLElement) => {
  await fieldsReady(c);
  const f = c.querySelector('[data-flower-fields]')!;
  setVal(f.querySelector('textarea')!, 'Chúc mừng sinh nhật mẹ');
  setVal(f.querySelector('input[autocomplete="off"]:not([type])')!, 'Lan');
  setVal(f.querySelector('input[type="tel"]')!, '0912345678');
  setVal(f.querySelector('input[type="date"]')!, tomorrow());
  click(f.querySelector('input[type="radio"][value="10:00-12:00"]')!);
  await flush(2);
};

describe('/thanh-toan — đơn hoa', () => {
  it('slug bắt đầu bằng lveb- nhưng máy chủ không đánh dấu dòng hoa: không hiện ô hoa (không đoán theo slug)', async () => {
    mocks.slug = 'lveb-khong-phai-hoa';
    mocks.config = { ...mocks.config, flowerZoneEnabled: true };
    const c = await mount();
    expect(c.querySelector('[data-flower-fields]')).toBeNull();
  });

  it('giỏ thường (dù cờ hoa bật): không có ô hoa, thân đơn không có flower', async () => {
    mocks.config = { ...mocks.config, flowerZoneEnabled: true };
    const c = await mount();
    expect(c.querySelector('[data-flower-fields]')).toBeNull();
    expect('flower' in (await place(c))).toBe(false);
  });

  it('giỏ có hoa nhưng cờ tắt: không hiện ô (máy chủ sẽ từ chối kiện hoa khi cờ tắt)', async () => {
    mocks.slug = 'hoa-hong';
    mocks.flowerLine = true;
    const c = await mount();
    expect(c.querySelector('[data-flower-fields]')).toBeNull();
  });

  it('giỏ có hoa, cờ bật, chưa điền: bấm đặt không gửi đơn, hiện lỗi từng ô', async () => {
    mocks.slug = 'hoa-hong';
    mocks.flowerLine = true;
    mocks.config = { ...mocks.config, flowerZoneEnabled: true };
    const c = await mount();
    expect(c.querySelector('[data-flower-fields]')).not.toBeNull();
    await fieldsReady(c);
    click(byText(c, 'button', 'Đặt hàng'));
    await flush(10);
    expect(mocks.bodies).toHaveLength(0);
    expect(c.querySelectorAll('[data-flower-fields] [role="alert"]').length).toBeGreaterThanOrEqual(3);
  });

  it('điền đủ: thân đơn mang flower (lời chúc, người nhận, ngày, khung giờ, ảnh trước khi giao)', async () => {
    mocks.slug = 'hoa-hong';
    mocks.flowerLine = true;
    mocks.config = { ...mocks.config, flowerZoneEnabled: true };
    const c = await mount();
    await fill(c);
    click(c.querySelector('[data-flower-fields] input[type="checkbox"]')!);
    await flush(2);
    const body = await place(c);
    expect(body.flower).toEqual({
      cardMessage: 'Chúc mừng sinh nhật mẹ', recipientName: 'Lan', recipientPhone: '0912345678', deliverySlot: '10:00-12:00', deliveryDate: tomorrow(), photoBeforeDelivery: true, hideSender: false,
    });
  });

  it('điền sẵn từ nháp của trang khu hoa', async () => {
    mocks.slug = 'hoa-hong';
    mocks.flowerLine = true;
    mocks.config = { ...mocks.config, flowerZoneEnabled: true };
    window.sessionStorage.setItem('tubu.flower.draft', JSON.stringify({ recipientName: 'Hoa', deliverySlot: '08:00-10:00' }));
    const c = await mount();
    expect((c.querySelector('[data-flower-fields] input[autocomplete="off"]:not([type])') as HTMLInputElement).value).toBe('Hoa');
    expect((c.querySelector('[data-flower-fields] input[value="08:00-10:00"]') as HTMLInputElement).checked).toBe(true);
  });

  it('đặt xong thành công: nháp hoa (tên, SĐT người nhận, lời chúc) trong sessionStorage bị xoá', async () => {
    mocks.slug = 'hoa-hong';
    mocks.flowerLine = true;
    mocks.config = { ...mocks.config, flowerZoneEnabled: true };
    window.sessionStorage.setItem('tubu.flower.draft', JSON.stringify({ recipientName: 'Lan', recipientPhone: '0912345678', cardMessage: 'Chúc mẹ' }));
    const c = await mount();
    await fill(c);
    await place(c);
    expect(mocks.bodies).toHaveLength(1);
    expect(window.sessionStorage.getItem('tubu.flower.draft')).toBeNull();
  });

  it('lần đặt ra kết quả không rõ (mất kết nối), sửa SĐT người nhận rồi bấm đặt: không gửi lại body/khoá cũ, hiện "Đơn trước có thể đã được tạo"; bấm kế gửi body mới với khoá mới', async () => {
    mocks.slug = 'hoa-hong';
    mocks.flowerLine = true;
    mocks.config = { ...mocks.config, flowerZoneEnabled: true };
    mocks.failNext = new NetworkError(true);
    const c = await mount();
    await fill(c);
    await place(c);
    expect(mocks.bodies).toHaveLength(1);
    const firstKey = mocks.keys[0];
    expect((mocks.bodies[0]!.flower as { recipientPhone: string }).recipientPhone).toBe('0912345678');

    setVal(c.querySelector('[data-flower-fields] input[type="tel"]')!, '0987654321');
    await flush(4);
    click(byText(c, 'button', 'Đặt hàng'));
    await flush(10);
    expect(mocks.bodies).toHaveLength(1);
    expect(c.textContent).toContain('Đơn trước có thể đã được tạo');

    click(byText(c, 'button', 'Đặt hàng'));
    await flush(10);
    expect(mocks.bodies).toHaveLength(2);
    expect((mocks.bodies[1]!.flower as { recipientPhone: string }).recipientPhone).toBe('0987654321');
    expect(mocks.keys[1]).not.toBe(firstKey);
  });
});
