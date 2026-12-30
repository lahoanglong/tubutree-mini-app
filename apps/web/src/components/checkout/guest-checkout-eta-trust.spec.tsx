// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeliverySchedule } from '@tubutree/app-core/api/config';
import { checkoutEtaLabel } from '@tubutree/app-core/shipping-eta';
import { chooseGeo, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

// Khách chưa đăng nhập thấy ngày giao dự kiến và dải cam kết như khách có tài khoản.

const m = vi.hoisted(() => ({ config: {} as Record<string, unknown>, quote: vi.fn(), early: vi.fn() }));
vi.mock('@/lib/meta-track', () => ({ trackMeta: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => m.config }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }, { code: '84_VN01', name: 'Hà Nội' }],
  getCommunes: async (code: string) => [{ code: `${code}_001`, name: 'Phường 1' }],
}));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: [], now: 0 }) }));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({ useGuestCartLines: () => [{ variationId: 'nrc', slug: 'nrc', quantity: 1, addedAt: 1 }] }));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/guest-cart/view', () => ({
  guestCartView: () => ({
    rows: [{ variationId: 'nrc', slug: 'nrc', quantity: 1, sku: 'nrc', state: 'ok', productName: 'Nước rửa chén', variationName: '', thumbnail: null, unitPrice: 89_000, compareAt: null, isFlash: false, total: 89_000, stock: 9, maxQty: 9, tubu: true, blockedText: null }],
    subtotal: 89_000, tubuSubtotal: 89_000, hasMerchant: false, settled: true,
  }),
}));
vi.mock('@/lib/guest-checkout/min-fill', () => ({ waitMinFill: async () => undefined }));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestQuote: (...a: unknown[]) => m.quote(...a),
  guestEarlyQuote: (...a: unknown[]) => m.early(...a),
  guestPlaceOrder: vi.fn(),
}));

import { GuestCheckout } from './guest-checkout';

beforeAll(async () => {
  await import('@/components/address-location-sheet');
});

const ETA = { minDays: 2, maxDays: 4 };
const TUBU = { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' };
const DELI = { kind: 'MERCHANT', storefrontId: 's1', name: 'Chợ Deli' };
const quoteWith = (...fulfillers: (typeof TUBU | typeof DELI)[]) => ({
  flashNotice: false, blockedPaymentMethods: {}, codMax: 900_000, subtotal: 89_000, discount: 0, comboDiscount: 0, shippingFee: 30_000, total: 119_000,
  items: [{ id: 'q-nrc', variationId: 'nrc', productName: 'Nước rửa chén', variationName: '', slug: 'nrc', thumbnail: null, unitPrice: 89_000, quantity: 1, total: 89_000 }],
  shipments: fulfillers.map((fulfiller) => ({ itemIds: ['q-nrc'], fulfiller, shippingFee: 30_000 })),
});
const CONFIG = { freeshipThreshold: 500_000, shippingEta: ETA, returnWindowDays: 7, support: { hotline: '0900 000 111' } };

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<GuestCheckout welcomeAmount={null} />);
  mounted.push(r);
  await flush(4);
  return r.container;
};
const settle = async () => {
  await new Promise((r) => setTimeout(r, 700));
  await flush(6);
};
const field = (c: HTMLElement, label: string) =>
  document.getElementById(Array.from(c.querySelectorAll('label')).find((x) => x.textContent?.trim() === label)!.htmlFor) as HTMLInputElement;
const fill = async (c: HTMLElement, province = '84_VN79') => {
  typeInto(field(c, 'Họ tên người nhận'), 'An');
  typeInto(field(c, 'Số điện thoại'), '0900000001');
  chooseGeo(c, 'Tỉnh/Thành phố', province);
  await flush(4);
  chooseGeo(c, 'Phường/Xã', `${province}_001`);
  typeInto(field(c, 'Số nhà, tên đường'), '1 Lê Lợi');
  await settle();
};
const strips = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('[data-ds="checkout-trust-strip"]'));
const html = (c: HTMLElement) => c.innerHTML.replace(/:r[0-9a-z]+:|_r_[0-9a-z]+_/g, 'id');

beforeEach(() => {
  // The expected ETA label and the rendered one come from separate clock readings.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-14T12:00:00+07:00'), shouldAdvanceTime: true });
  localStorage.clear();
  sessionStorage.clear();
  m.config = { ...CONFIG };
  m.quote.mockReset().mockResolvedValue(quoteWith(TUBU));
  m.early.mockReset().mockRejectedValue(new Error('x'));
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
  vi.useRealTimers();
});

describe('GuestCheckout: ngày giao dự kiến', () => {
  it('chưa có báo giá thì không hứa ngày; có báo giá thì hiện đúng khoảng ngày; xoá số nhà thì ẩn', async () => {
    const c = await mount();
    expect(c.textContent).not.toContain('Giao dự kiến');
    await fill(c);
    expect(c.textContent).toContain(`Giao dự kiến${checkoutEtaLabel(ETA, ['TUBU'])}`);
    typeInto(field(c, 'Số nhà, tên đường'), '');
    await flush(2);
    expect(c.textContent).not.toContain('Giao dự kiến');
  });

  const early = (kinds: string[], extra: Record<string, unknown> = {}) => ({
    subtotal: 89_000, comboDiscount: 0, shippingFee: null, total: null, shippingEstimate: 19_000, totalEstimate: 108_000, blockedPaymentMethods: {}, fulfillerKinds: kinds, ...extra,
  });
  const pickProvince = async (c: HTMLElement) => {
    chooseGeo(c, 'Tỉnh/Thành phố', '84_VN01');
    await settle();
  };

  it('mới chọn tỉnh (chưa gõ tên, SĐT, số nhà): hiện ngày như phí giao', async () => {
    m.early.mockResolvedValue(early(['TUBU']));
    const c = await mount();
    expect(c.textContent).not.toContain('Giao dự kiến');
    await pickProvince(c);
    expect(c.textContent).toContain(`Giao dự kiến${checkoutEtaLabel(ETA, ['TUBU'])}`);
    expect(m.quote).not.toHaveBeenCalled();
  });

  it('mới chọn tỉnh mà giỏ chỉ có hàng gian hàng, hoặc máy chủ cũ không trả loại kiện: không hứa ngày', async () => {
    for (const kinds of [['MERCHANT'], undefined]) {
      m.early.mockResolvedValue(early(kinds as string[]));
      sessionStorage.clear();
      const c = await mount();
      await pickProvince(c);
      expect(c.textContent).not.toContain('Giao dự kiến');
    }
  });

  it('mới chọn tỉnh mà khu không giao: không hứa ngày', async () => {
    m.early.mockResolvedValue(early(['TUBU'], { shippingEstimate: null, totalEstimate: null, zoneHint: { code: 'X', zones: ['food'], message: 'Chỉ giao TP.HCM' } }));
    const c = await mount();
    await pickProvince(c);
    expect(c.textContent).not.toContain('Giao dự kiến');
  });

  it('lịch kho bật: ngày tính theo tỉnh khách chọn', async () => {
    const schedule: DeliverySchedule = { cutoff: '15:00', workDays: [1, 2, 3, 4, 5, 6], holidays: [], hcmDays: [1, 2], provinceDays: [5, 8] };
    m.config = { ...CONFIG, pdpEtaEnabled: true, deliverySchedule: schedule };
    const c = await mount();
    await fill(c, '84_VN01');
    const label = checkoutEtaLabel(ETA, ['TUBU'], new Date(), schedule, { province: 'Hà Nội' });
    expect(label).not.toBe(checkoutEtaLabel(ETA, ['TUBU'], new Date(), schedule, { province: 'TP. Hồ Chí Minh', wardCode: '84_VN12903' }));
    expect(c.textContent).toContain(`Giao dự kiến${label}`);
  });

  it('theo loại kiện trong báo giá: trộn gian hàng thì ghi rõ phần hàng Tubu', async () => {
    m.quote.mockResolvedValue(quoteWith(TUBU, DELI));
    const c = await mount();
    await fill(c);
    expect(c.textContent).toContain(`Giao dự kiến${checkoutEtaLabel(ETA, ['TUBU', 'MERCHANT'])}`);
  });

  it('chỉ có hàng gian hàng tự giao: không hứa ngày', async () => {
    m.quote.mockResolvedValue(quoteWith(DELI));
    const c = await mount();
    await fill(c);
    expect(m.quote).toHaveBeenCalled();
    expect(c.textContent).not.toContain('Giao dự kiến');
  });
});

describe('GuestCheckout: dải cam kết', () => {
  it('cờ bật: đúng một dải, đứng sau tổng tiền, ngoài biểu mẫu; hotline bấm gọi được', async () => {
    m.config = { ...CONFIG, checkoutTrustStrip: true };
    const c = await mount();
    expect(strips(c)).toHaveLength(1);
    const strip = strips(c)[0]!;
    const total = c.querySelector('[data-testid="guest-total"]')!;
    expect(total.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(total.parentElement!.parentElement!.contains(strip)).toBe(true);
    expect(strip.querySelector('a')!.getAttribute('href')).toBe('tel:0900000111');
  });

  it('cờ tắt: không thêm DOM', async () => {
    m.config = { freeshipThreshold: 500_000, shippingEta: null };
    const old = html(await mount());
    m.config = { freeshipThreshold: 500_000, shippingEta: null, returnWindowDays: 7, support: { hotline: '0900 000 111' }, checkoutTrustStrip: false };
    const off = await mount();
    expect(strips(off)).toHaveLength(0);
    expect(html(off)).toBe(old);
    // Hai lượt đều tắt nên so HTML không bắt được khung bọc thừa: kiểm thẳng phần tử đứng ngay sau dòng tổng.
    const totalRow = off.querySelector('[data-testid="guest-total"]')!.parentElement!;
    expect(totalRow.nextElementSibling!.className).toContain('lg:block');
  });
});
