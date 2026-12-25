// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseGeo, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

/** Diễn tập 23:59 ngày 31/12: khách không đăng nhập đứng ở trang thanh toán lúc Giá sốc hết giờ. */
const m = vi.hoisted(() => ({ quote: vi.fn(), early: vi.fn(), place: vi.fn(), flash: [] as unknown[] }));
vi.mock('@/lib/meta-track', () => ({ trackMeta: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }],
  getCommunes: async () => [{ code: '84_VN79_001', name: 'Bến Nghé' }],
}));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: m.flash, now: 0 }) }));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({ useGuestCartLines: () => [{ variationId: 'v1', slug: 'cdl-rau', quantity: 1, addedAt: 1 }] }));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/guest-cart/view', () => ({
  guestCartView: () => ({
    rows: [{ variationId: 'v1', slug: 'cdl-rau', quantity: 1, sku: 'S1', state: 'ok', productName: 'Rau cải', variationName: 'Bó', thumbnail: null, unitPrice: 23_000, compareAt: null, isFlash: false, total: 23_000, stock: 9, maxQty: 9, tubu: false, blockedText: null }],
    subtotal: 23_000, tubuSubtotal: 0, hasMerchant: true, settled: true,
  }),
}));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestQuote: (...a: unknown[]) => m.quote(...a),
  guestEarlyQuote: (...a: unknown[]) => m.early(...a),
  guestPlaceOrder: (...a: unknown[]) => m.place(...a),
}));

import { GuestCheckout } from './guest-checkout';

beforeAll(async () => {
  await import('@/components/address-location-sheet');
});

const quoteAt = (price: number) => ({
  flashNotice: false, blockedPaymentMethods: {}, codMax: 500_000, subtotal: price, discount: 0, comboDiscount: 0, shippingFee: 30_000, total: price + 30_000,
  items: [{ id: 'i1', variationId: 'v1', productName: 'Rau cải', variationName: 'Bó', slug: 'cdl-rau', thumbnail: null, unitPrice: price, quantity: 1, total: price }],
});
let mounted: Rendered[] = [];
const settle = async () => {
  await new Promise((r) => setTimeout(r, 700));
  await flush(6);
};
const until = async (at: number) => {
  await new Promise((r) => setTimeout(r, Math.max(0, at - Date.now()) + 200));
  await settle();
};
const total = (c: HTMLElement) => c.querySelector('[data-testid="guest-total"]')!.textContent;
const field = (c: HTMLElement, label: string) =>
  document.getElementById(Array.from(c.querySelectorAll('label')).find((x) => x.textContent?.trim() === label)!.htmlFor) as HTMLInputElement;
const openFilled = async () => {
  const r = render(<GuestCheckout welcomeAmount={null} />);
  mounted.push(r);
  await flush(4);
  await settle();
  const c = r.container;
  typeInto(field(c, 'Họ tên người nhận'), 'An');
  typeInto(field(c, 'Số điện thoại'), '0901234567');
  chooseGeo(c, 'Tỉnh/Thành phố', '84_VN79');
  await flush(4);
  chooseGeo(c, 'Phường/Xã', '84_VN79_001');
  typeInto(field(c, 'Số nhà, tên đường'), '1 Lê Lợi');
  await settle();
  return c;
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.early.mockReset().mockResolvedValue({ subtotal: 20_000, comboDiscount: 0, shippingFee: null, total: null, shipTo: null, shippingEstimate: 30_000, totalEstimate: 50_000, blockedPaymentMethods: {} });
  m.quote.mockReset();
  m.place.mockReset();
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
});

describe('GuestCheckout lúc Giá sốc hết giờ', () => {
  it('đã điền đủ địa chỉ: tổng tự sang giá thường khi suất của món trong giỏ hết giờ', async () => {
    const ends = Date.now() + 4_000;
    m.quote.mockImplementation(async () => quoteAt(Date.now() < ends ? 20_000 : 23_000));
    m.flash = [{ itemId: 'f1', variationId: 'v1', flashPrice: 20_000, endAt: new Date(ends).toISOString() }];
    const c = await openFilled();
    expect(total(c)).toBe('50.000đ');
    await until(ends);
    expect(total(c)).toBe('53.000đ');
  }, 15_000);

  it('suất hết giờ của món không có trong giỏ: không hỏi lại báo giá', async () => {
    const ends = Date.now() + 4_000;
    m.quote.mockImplementation(async () => quoteAt(23_000));
    m.flash = [{ itemId: 'f2', variationId: 'v-khac', flashPrice: 1, endAt: new Date(ends).toISOString() }];
    await openFilled();
    const before = m.quote.mock.calls.length;
    expect(before).toBeGreaterThan(0);
    await until(ends);
    expect(m.quote.mock.calls.length).toBe(before);
  }, 15_000);
});
