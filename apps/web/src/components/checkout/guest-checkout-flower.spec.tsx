// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseGeo, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

// Khách chưa đăng nhập mua hoa: giỏ có hoa (cờ khu hoa bật) thì form có ô thiệp, người nhận, ngày và khung giờ như /thanh-toan của tài khoản, và gửi `flower` cùng đơn.

const m = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  slug: 'lveb-bo-hong',
  flowerLine: true,
  quote: vi.fn(),
  place: vi.fn(),
}));
vi.mock('@/lib/meta-track', () => ({ trackMeta: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: null, status: 'idle', initialized: true, startZaloLogin: vi.fn() }) }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }],
  getCommunes: async () => [{ code: '84_VN79_001', name: 'Bến Nghé' }],
}));
vi.mock('@/lib/core-http', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/core-http')>();
  return {
    ...orig,
    coreHttp: { ...orig.coreHttp, get: (path: string, opts?: unknown) => (path === '/config/public' ? Promise.resolve(m.config) : orig.coreHttp.get(path, opts as never)) },
  };
});
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getAddresses: vi.fn(async () => []),
  getPublicConfig: () => Promise.resolve(m.config),
}));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({ useGuestCartLines: () => [{ variationId: 'v1', slug: m.slug, quantity: 1, addedAt: 1 }] }));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/guest-cart/view', () => ({
  guestCartView: () => ({
    rows: [{ variationId: 'v1', slug: m.slug, quantity: 1, sku: 'S1', state: 'ok', productName: 'Bó hồng', variationName: 'Vừa', thumbnail: null, unitPrice: 350_000, compareAt: null, isFlash: false, total: 350_000, stock: 9, maxQty: 9, tubu: false, blockedText: null }],
    subtotal: 350_000, tubuSubtotal: 0, hasMerchant: true, settled: true,
  }),
}));
vi.mock('@/lib/guest-cart/store', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/guest-cart/store')>()), clearGuestCart: () => undefined }));
vi.mock('@/lib/guest-checkout/min-fill', () => ({ waitMinFill: async () => undefined }));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestQuote: (...a: unknown[]) => m.quote(...a),
  guestPlaceOrder: (...a: unknown[]) => m.place(...a),
  guestTrackOrder: vi.fn(), guestBankQr: vi.fn(), claimGuestOrdersRequest: vi.fn(),
}));

import CheckoutPage from '@/app/thanh-toan/page';
import { ApiError, NetworkError } from '@/lib/client-api';

beforeAll(async () => {
  await import('@/components/checkout/guest-checkout');
  await import('@/components/flower/flower-order-fields');
});

const DRAFT_KEY = 'tubu.flower.draft';
let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CheckoutPage />);
  mounted.push(r);
  await flush(8);
  return r.container;
};
const field = (c: HTMLElement, label: string) =>
  document.getElementById(Array.from(c.querySelectorAll('label')).find((x) => x.textContent?.trim() === label)!.htmlFor) as HTMLInputElement;
const section = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-flower-fields]');
const flowerReady = async (c: HTMLElement) => {
  for (let i = 0; i < 50 && !section(c)?.querySelector('textarea'); i++) await flush(2);
};
async function fillContact(c: HTMLElement) {
  typeInto(field(c, 'Họ tên người nhận'), 'An');
  typeInto(field(c, 'Số điện thoại'), '0901234567');
  chooseGeo(c, 'Tỉnh/Thành phố', '84_VN79');
  await flush(4);
  chooseGeo(c, 'Phường/Xã', '84_VN79_001');
  typeInto(field(c, 'Số nhà, tên đường'), '1 Lê Lợi');
  await new Promise((res) => setTimeout(res, 700));
  await flush(6);
}
const tomorrow = () => new Date(Date.now() + 7 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);
async function fillFlower(c: HTMLElement) {
  await flowerReady(c);
  typeInto(field(c, 'Tên người nhận hoa'), 'Lan');
  typeInto(field(c, 'Số điện thoại người nhận'), '0912345678');
  typeInto(field(c, 'Ngày giao'), tomorrow());
  click(section(c)!.querySelector('input[type="radio"][value="10:00-12:00"]')!);
  await flush(2);
}
const press = async () => {
  click(document.querySelector<HTMLButtonElement>('[data-testid="guest-place-order"]')!);
  await flush(6);
};

beforeEach(() => {
  // tomorrow() is read again when asserting the order body.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-14T12:00:00+07:00'), shouldAdvanceTime: true });
  localStorage.clear();
  sessionStorage.clear();
  m.slug = 'lveb-bo-hong';
  m.flowerLine = true;
  m.config = { webGuestCheckoutEnabled: true, flowerZoneEnabled: true };
  m.quote.mockReset().mockImplementation(async () => ({
    flashNotice: false, blockedPaymentMethods: {}, codMax: 500_000, subtotal: 350_000, discount: 0, comboDiscount: 0, shippingFee: 30_000, total: 380_000,
    shipments: [{ key: 'k1', itemIds: ['i1'], fulfiller: m.flowerLine ? { kind: 'MERCHANT', storefrontId: 's1', name: 'La Vie Est Belle' } : { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' }, subtotal: 350_000, discount: 0, shippingFee: 30_000, total: 380_000 }],
    items: [{ id: 'i1', variationId: 'v1', productName: 'Bó hồng', variationName: 'Vừa', slug: m.slug, thumbnail: null, unitPrice: 350_000, quantity: 1, total: 350_000, ...(m.flowerLine ? { flowerLine: true } : {}) }],
  }));
  m.place.mockReset().mockResolvedValue({ code: 'TB7K2M', status: 'CONFIRMED', paymentMethod: 'COD', total: 380_000, codes: ['TB7K2M'], keyAccepted: true });
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
  vi.useRealTimers();
});

describe('/thanh-toan chưa đăng nhập: đơn hoa', () => {
  it('giỏ có hoa: hiện ô giao hoa ngay khi chưa nhập địa chỉ; điền đủ thì đơn mang `flower`, đặt xong xoá nháp', async () => {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ cardMessage: 'Chúc mẹ' }));
    const c = await mount();
    expect(section(c)).not.toBeNull();
    await fillContact(c);
    await fillFlower(c);
    await press();
    expect(m.place).toHaveBeenCalledTimes(1);
    expect((m.place.mock.calls[0]![0] as Record<string, unknown>).flower).toEqual({
      cardMessage: 'Chúc mẹ', recipientName: 'Lan', recipientPhone: '0912345678', deliveryDate: tomorrow(), deliverySlot: '10:00-12:00', photoBeforeDelivery: false, hideSender: false,
    });
    expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('có báo giá: đầu kiện hoa ghi La Vie Est Belle, không ghi Tubu Tree', async () => {
    const c = await mount();
    await fillContact(c);
    const heads = Array.from(c.querySelectorAll('[data-testid="parcel-head"]')).map((x) => x.textContent ?? '');
    expect(heads.length).toBeGreaterThan(0);
    for (const h of heads) {
      expect(h).toContain('La Vie Est Belle');
      expect(h).not.toContain('Tubu Tree');
    }
  });

  it('chưa điền ô hoa: không gửi đơn, báo lỗi ngày và khung giờ, con trỏ vào ô hoa đầu tiên còn thiếu', async () => {
    const c = await mount();
    expect(section(c)).not.toBeNull();
    await fillContact(c);
    await flowerReady(c);
    await press();
    expect(m.place).not.toHaveBeenCalled();
    expect(section(c)!.querySelectorAll('[role="alert"]')).toHaveLength(2);
    expect(document.activeElement).toBe(field(c, 'Ngày giao'));
    expect(c.textContent).toContain('Điền đủ thông tin nhận hàng để đặt hàng.');
  });

  it('không hỏi lại tên và SĐT người nhận: ô hoa điền sẵn theo Thông tin nhận hàng, đơn gửi đúng hai giá trị đó', async () => {
    const c = await mount();
    await flowerReady(c);
    await fillContact(c);
    expect(field(c, 'Tên người nhận hoa').value).toBe('An');
    expect(field(c, 'Số điện thoại người nhận').value).toBe('0901234567');
    typeInto(field(c, 'Ngày giao'), tomorrow());
    click(section(c)!.querySelector('input[type="radio"][value="10:00-12:00"]')!);
    await flush(2);
    await press();
    expect((m.place.mock.calls[0]![0] as { flower: object }).flower).toMatchObject({ recipientName: 'An', recipientPhone: '0901234567' });
  });

  it('khách sửa hoặc xoá tên người nhận hoa: giữ đúng chữ khách gõ, không chép đè theo ô trên', async () => {
    const c = await mount();
    await flowerReady(c);
    await fillContact(c);
    typeInto(field(c, 'Tên người nhận hoa'), 'Lan');
    typeInto(field(c, 'Họ tên người nhận'), 'Bình');
    await flush(2);
    expect(field(c, 'Tên người nhận hoa').value).toBe('Lan');
    typeInto(field(c, 'Tên người nhận hoa'), '');
    await flush(2);
    expect(field(c, 'Tên người nhận hoa').value).toBe('');
    // Đổi tên ở Thông tin nhận hàng làm báo giá chạy lại; nút chỉ nhận bấm khi số đã về.
    await new Promise((res) => setTimeout(res, 700));
    await flush(6);
    await press();
    expect(m.place).not.toHaveBeenCalled();
    expect(section(c)!.textContent).toContain('Nhập tên người nhận hoa.');
  });

  it('bấm lại sau lỗi: không đổi gì thì giữ khoá Idempotency, đổi người nhận hoa thì khoá khác', async () => {
    m.place.mockRejectedValue(new Error('mất mạng'));
    const c = await mount();
    expect(section(c)).not.toBeNull();
    await fillContact(c);
    await fillFlower(c);
    await press();
    await press();
    typeInto(field(c, 'Tên người nhận hoa'), 'Mai');
    await flush(2);
    await press();
    const keys = m.place.mock.calls.map((x) => x[1] as string);
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('mất phản hồi (đơn có thể đã tạo) rồi đổi lời chúc: lần bấm đầu chỉ báo, không gửi; bấm lần nữa mới đặt đơn mới', async () => {
    m.place.mockRejectedValue(new NetworkError(false));
    const c = await mount();
    await fillContact(c);
    await fillFlower(c);
    await press();
    await press();
    const keys = () => m.place.mock.calls.map((x) => x[1] as string);
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).toBe(keys()[0]);

    typeInto(section(c)!.querySelector('textarea')!, 'Chúc mẹ khoẻ');
    await flush(2);
    await press();
    expect(keys()).toHaveLength(2);
    expect(c.querySelector('[data-testid="guest-place-error"]')?.textContent).toContain('Đơn trước có thể đã được tạo.');

    await press();
    expect(keys()).toHaveLength(3);
    expect(keys()[2]).not.toBe(keys()[0]);
  });

  it('máy chủ từ chối rõ ràng (400) rồi đổi lời chúc: đặt lại ngay, không cảnh báo', async () => {
    m.place.mockRejectedValue(new ApiError('Khung giờ này đã qua.', 400));
    const c = await mount();
    await fillContact(c);
    await fillFlower(c);
    await press();
    typeInto(section(c)!.querySelector('textarea')!, 'Chúc mẹ khoẻ');
    await flush(2);
    await press();
    expect(m.place).toHaveBeenCalledTimes(2);
  });

  it('giỏ không có hoa: không có ô hoa, thân đơn không có khoá `flower`', async () => {
    m.slug = 'dau-goi';
    m.flowerLine = false;
    const c = await mount();
    await fillContact(c);
    expect(section(c)).toBeNull();
    await press();
    expect('flower' in (m.place.mock.calls[0]![0] as object)).toBe(false);
  });

  it('máy chủ nói dòng không phải hoa (dù slug lveb-), hoặc khu hoa đóng: không hiện ô hoa', async () => {
    m.flowerLine = false;
    const c = await mount();
    await fillContact(c);
    expect(section(c)).toBeNull();
    m.flowerLine = true;
    m.config = { webGuestCheckoutEnabled: true };
    expect(section(await mount())).toBeNull();
  });
});
