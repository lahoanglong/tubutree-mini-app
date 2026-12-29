// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseGeo, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

const m = vi.hoisted(() => ({ replace: vi.fn(), quote: vi.fn(), place: vi.fn(), lines: [] as unknown[], track: vi.fn(), meta: vi.fn() }));

vi.mock('@/lib/meta-track', () => ({ trackMeta: m.meta }));
vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  trackPurchase: m.track,
  trackWebEvent: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: m.replace, push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: null, status: 'idle', initialized: true, startZaloLogin: vi.fn() }) }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN01', name: 'Hà Nội' }],
  getCommunes: async () => [{ code: '84_VN01_001', name: 'Cầu Giấy' }],
}));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({}) }));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({ useGuestCartLines: () => m.lines }));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: [], now: 0 }) }));
vi.mock('@/lib/guest-cart/view', () => ({
  guestCartView: (lines: unknown[]) => ({
    rows: lines.map((l) => ({
      variationId: 'v1', slug: (l as { slug: string }).slug, quantity: 2, sku: 'DG-500', state: 'ok', productName: 'Dầu gội', variationName: 'Chai 500ml', thumbnail: null,
      unitPrice: 120_000, compareAt: null, isFlash: false, total: 240_000, stock: 9, maxQty: 9, tubu: true, blockedText: null,
    })),
    subtotal: 240_000,
    tubuSubtotal: 240_000,
    hasMerchant: false,
    settled: true,
  }),
}));
vi.mock('@/lib/guest-cart/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/guest-cart/store')>()),
  removeGuestLine: (id: string) => {
    m.lines = m.lines.filter((l) => (l as { variationId: string }).variationId !== id);
    return true;
  },
}));
vi.mock('@/lib/guest-checkout/min-fill', () => ({ waitMinFill: async () => undefined }));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestQuote: (...a: unknown[]) => m.quote(...a),
  guestPlaceOrder: (...a: unknown[]) => m.place(...a),
  guestTrackOrder: vi.fn(),
  guestBankQr: vi.fn(),
  claimGuestOrdersRequest: vi.fn(),
}));

import { GuestCheckout } from './guest-checkout';

const QUOTE = {
  flashNotice: false, blockedPaymentMethods: {}, codMax: 500_000, subtotal: 240_000, discount: 0, comboDiscount: 0, shippingFee: 0, total: 240_000,
  items: [{ id: 'i1', variationId: 'v1', productName: 'Dầu gội', variationName: 'Chai 500ml', slug: 'dau-goi', thumbnail: null, unitPrice: 120_000, quantity: 2, total: 240_000 }],
};

let r: Rendered | null;
const field = (label: string) => {
  const l = Array.from(r!.container.querySelectorAll('label')).find((x) => x.textContent?.trim() === label);
  return document.getElementById(l!.htmlFor) as HTMLInputElement;
};
const funnel = () => m.track.mock.calls.filter((c) => String(c[0]).startsWith('checkout_'));
const names = () =>
  funnel().map(([name, props]) => (name === 'checkout_step' ? `step:${props.step}` : name === 'checkout_abandoned' ? `abandoned:${props.lastStep}` : name));
const open = async () => {
  r = render(<GuestCheckout welcomeAmount={null} />);
  await flush(8);
};
const leave = async () => {
  r!.unmount();
  r = null;
  await new Promise((resolve) => setTimeout(resolve, 5));
};
const fill = async () => {
  typeInto(field('Họ tên người nhận'), 'Lan');
  typeInto(field('Số điện thoại'), '0912345678');
  chooseGeo(r!.container, 'Tỉnh/Thành phố', '84_VN01');
  await flush(4);
  chooseGeo(r!.container, 'Phường/Xã', '84_VN01_001');
  typeInto(field('Số nhà, tên đường'), '12 Ngõ 5');
  await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
  await flush(6);
};
const place = async () => {
  click(document.querySelector<HTMLButtonElement>('[data-testid="guest-place-order"]')!);
  await flush(6);
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.lines = [{ variationId: 'v1', slug: 'dau-goi', quantity: 2, addedAt: 1 }];
  m.replace.mockReset();
  m.track.mockReset();
  m.meta.mockReset();
  m.place.mockReset().mockResolvedValue({ code: 'TB7K2M', status: 'PENDING', paymentMethod: 'COD', total: 240_000, codes: ['TB7K2M'], keyAccepted: true });
  m.quote.mockReset().mockResolvedValue(QUOTE);
});
afterEach(() => r?.unmount());

describe('GuestCheckout: phễu thanh toán của khách chưa đăng nhập', () => {
  it('mở rồi rời ngay: checkout_abandoned bước "started"; chưa có báo giá thì không có checkout_started', async () => {
    await open();
    await leave();
    expect(names()).toEqual(['abandoned:started']);
  });

  it('đổi cách trả tiền rồi rời khi chưa đủ địa chỉ: có bước đó và lastStep đúng', async () => {
    await open();
    click(r!.container.querySelectorAll<HTMLInputElement>('input[name="guest-pay"]')[1]!);
    await leave();
    expect(names()).toEqual(['step:payment_method_selected', 'abandoned:payment_method_selected']);
    expect(funnel()[0]![1]).toEqual({ step: 'payment_method_selected', paymentMethod: 'BANK_TRANSFER' });
  });

  it('bấm Đặt hàng khi còn thiếu ô: chưa phải bước đặt (cùng nghĩa với khách đã đăng nhập)', async () => {
    await open();
    await place();
    await leave();
    expect(names()).toEqual(['abandoned:started']);
    expect(m.place).not.toHaveBeenCalled();
  });

  it('giỏ có hàng Chợ Deli: checkout_started ghi khu food, không tính là Gia dụng', async () => {
    m.lines = [{ variationId: 'v1', slug: 'cdl-rau-muong', quantity: 2, addedAt: 1 }];
    await open();
    await fill();
    await leave();
    expect(funnel().find((c) => c[0] === 'checkout_started')![1].zones).toBe('food');
  });

  it('điền đủ địa chỉ rồi rời: địa chỉ, báo giá, bỏ dở; không gửi tên, SĐT, địa chỉ; Meta InitiateCheckout một lần', async () => {
    await open();
    await fill();
    await leave();
    expect(names()).toEqual(['step:address_saved', 'checkout_started', 'step:shipping_quote_shown', 'abandoned:shipping_quote_shown']);
    expect(JSON.stringify(m.track.mock.calls)).not.toMatch(/Lan|912345678|Ngõ|Cầu Giấy|Hà Nội/);
    expect(m.meta.mock.calls.map((c) => c[0])).toEqual(['InitiateCheckout']);
  });

  it('đặt được đơn rồi rời: không có checkout_abandoned, Meta Purchase một lần', async () => {
    await open();
    await fill();
    await place();
    expect(m.place).toHaveBeenCalledTimes(1);
    await leave();
    expect(names()).toContain('step:place_order_click');
    expect(names().filter((n) => n.startsWith('abandoned'))).toEqual([]);
    expect(m.meta.mock.calls.map((c) => c[0])).toEqual(['InitiateCheckout', 'Purchase']);
  });

  it('giỏ trống: không có sự kiện phễu nào', async () => {
    m.lines = [];
    await open();
    await leave();
    expect(funnel()).toEqual([]);
  });
});
