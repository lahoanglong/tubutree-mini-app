// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseGeo, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

/**
 * Đơn đã tạo mà lượt sang trang theo dõi hỏng (mất mạng, router không đi): giỏ khách đã xoá nên màn cũ báo "Giỏ hàng đang trống", khách tưởng chưa đặt được và đặt đơn thứ hai.
 */
const m = vi.hoisted(() => ({ replace: vi.fn(), quote: vi.fn(), place: vi.fn(), lines: [] as unknown[] }));

vi.mock('@/lib/meta-track', () => ({ trackMeta: vi.fn() }));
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
    rows: lines.map(() => ({
      variationId: 'v1', slug: 'dau-goi', quantity: 2, sku: 'DG-500', state: 'ok', productName: 'Dầu gội', variationName: 'Chai 500ml', thumbnail: null,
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

let r: Rendered;
const field = (label: string) => {
  const l = Array.from(r.container.querySelectorAll('label')).find((x) => x.textContent?.trim() === label);
  return document.getElementById(l!.htmlFor) as HTMLInputElement;
};
async function placeOrder(paymentMethod: 'COD' | 'BANK_TRANSFER', codes: string[]) {
  m.place.mockResolvedValue({ code: codes[0], status: 'PENDING', paymentMethod, total: 240_000, codes, keyAccepted: true });
  r = render(<GuestCheckout welcomeAmount={null} />);
  await flush(8);
  typeInto(field('Họ tên người nhận'), 'Lan');
  typeInto(field('Số điện thoại'), '+84 912 345 678');
  act(() => {
    field('Số điện thoại').dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  chooseGeo(r.container, 'Tỉnh/Thành phố', '84_VN01');
  await flush(4);
  chooseGeo(r.container, 'Phường/Xã', '84_VN01_001');
  typeInto(field('Số nhà, tên đường'), '12 Ngõ 5');
  await new Promise((resolve) => setTimeout(resolve, 700));
  await flush(6);
  click(document.querySelector<HTMLButtonElement>('[data-testid="guest-place-order"]')!);
  await flush(6);
  expect(m.place).toHaveBeenCalledTimes(1);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.lines = [{ variationId: 'v1', slug: 'dau-goi', quantity: 2, addedAt: 1 }];
  m.replace.mockReset();
  m.place.mockReset();
  m.quote.mockReset().mockResolvedValue(QUOTE);
});
afterEach(() => r.unmount());

describe('GuestCheckout: đơn đã tạo, trang sau chưa mở được', () => {
  it('COD: nói đơn đã ghi nhận kèm mã và link theo dõi, không báo giỏ trống, không còn nút Đặt hàng', async () => {
    await placeOrder('COD', ['TB7K2M']);
    const href = m.replace.mock.calls[0]![0] as string;
    expect(href).toMatch(/^\/don\/TB7K2M#k=.+/);
    const text = r.container.textContent!;
    expect(text).not.toContain('Giỏ hàng đang trống');
    expect(text).toContain('Đơn hàng của bạn đã được ghi nhận');
    expect(text).toContain('TB7K2M');
    expect(document.querySelector('[data-testid="guest-place-order"]')).toBeNull();
    const link = Array.from(r.container.querySelectorAll('a')).find((a) => a.textContent === 'Theo dõi đơn')!;
    expect(link.getAttribute('href')).toBe(href);
  });

  it('chuyển khoản, tách nhiều đơn: đủ mọi mã và link mở trang thanh toán', async () => {
    await placeOrder('BANK_TRANSFER', ['TB7K2M', 'TB7K3N']);
    const href = m.replace.mock.calls[0]![0] as string;
    expect(href).toMatch(/^\/thanh-toan\/chuyen-khoan\/TB7K2M#k=.+/);
    expect(r.container.textContent).toContain('TB7K2M');
    expect(r.container.textContent).toContain('TB7K3N');
    const link = Array.from(r.container.querySelectorAll('a')).find((a) => a.textContent === 'Mở trang thanh toán')!;
    expect(link.getAttribute('href')).toBe(href);
  });
});
