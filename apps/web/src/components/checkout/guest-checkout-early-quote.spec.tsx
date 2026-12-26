// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseGeo, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

// Trước khi khách điền xong địa chỉ: phí giao, tổng, cách trả tiền bị khoá và khu giao phải hiện ngay, không đợi đủ năm ô.

const m = vi.hoisted(() => ({ quote: vi.fn(), early: vi.fn(), place: vi.fn() }));
vi.mock('@/lib/meta-track', () => ({ trackMeta: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN01', name: 'Hà Nội' }, { code: '84_VN79', name: 'TP. Hồ Chí Minh' }],
  getCommunes: async () => [{ code: '84_VN79_001', name: 'Bến Nghé' }, { code: '84_VN79_002', name: 'Bến Thành' }],
}));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: [], now: 0 }) }));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({ useGuestCartLines: () => [{ variationId: 'v1', slug: 'cdl-rau', quantity: 1, addedAt: 1 }] }));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/guest-cart/view', () => ({
  guestCartView: () => ({
    rows: [{ variationId: 'v1', slug: 'cdl-rau', quantity: 1, sku: 'S1', state: 'ok', productName: 'Rau cải', variationName: 'Bó', thumbnail: null, unitPrice: 23_000, compareAt: null, isFlash: false, total: 23_000, stock: 9, maxQty: 9, tubu: false, blockedText: null }],
    subtotal: 23_000, tubuSubtotal: 0, hasMerchant: true, settled: true,
  }),
}));
vi.mock('@/lib/guest-checkout/min-fill', () => ({ waitMinFill: async () => undefined }));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestQuote: (...a: unknown[]) => m.quote(...a),
  guestEarlyQuote: (...a: unknown[]) => m.early(...a),
  guestPlaceOrder: (...a: unknown[]) => m.place(...a),
}));

import { ApiError } from '@/lib/client-api';
import { GuestCheckout } from './guest-checkout';

beforeAll(async () => {
  await import('@/components/address-location-sheet');
});

const EARLY = { subtotal: 23_000, comboDiscount: 0, shippingFee: null, total: null, shipTo: null, shippingEstimate: 30_000, totalEstimate: 53_000, blockedPaymentMethods: {} };
const ZONE = 'Thực phẩm Chợ Deli chỉ giao trong TP.HCM.';
let mounted: Rendered[] = [];
const settle = async () => {
  await new Promise((r) => setTimeout(r, 700));
  await flush(6);
};
const mount = async () => {
  const r = render(<GuestCheckout welcomeAmount={null} />);
  mounted.push(r);
  await flush(4);
  await settle();
  return r.container;
};
const row = (c: HTMLElement, label: string) => Array.from(c.querySelectorAll('span')).find((s) => s.textContent === label && s.nextElementSibling)?.nextElementSibling?.textContent ?? null;
const total = (c: HTMLElement) => c.querySelector('[data-testid="guest-total"]')!.textContent;
const place = () => document.querySelector<HTMLButtonElement>('[data-testid="guest-place-order"]');
const field = (c: HTMLElement, label: string) =>
  document.getElementById(Array.from(c.querySelectorAll('label')).find((x) => x.textContent?.trim() === label)!.htmlFor) as HTMLInputElement;
const fillAll = async (c: HTMLElement) => {
  typeInto(field(c, 'Họ tên người nhận'), 'An');
  typeInto(field(c, 'Số điện thoại'), '0901234567');
  chooseGeo(c, 'Tỉnh/Thành phố', '84_VN79');
  await flush(4);
  chooseGeo(c, 'Phường/Xã', '84_VN79_001');
  typeInto(field(c, 'Số nhà, tên đường'), '1 Lê Lợi');
  await settle();
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.early.mockReset().mockResolvedValue(EARLY);
  m.quote.mockReset().mockResolvedValue({
    flashNotice: false, blockedPaymentMethods: {}, codMax: 500_000, subtotal: 23_000, discount: 0, comboDiscount: 0, shippingFee: 30_000, total: 53_000,
    items: [{ id: 'i1', variationId: 'v1', productName: 'Rau cải', variationName: 'Bó', slug: 'cdl-rau', thumbnail: null, unitPrice: 23_000, quantity: 1, total: 23_000 }],
  });
  m.place.mockReset();
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
});

describe('GuestCheckout: báo giá sớm khi chưa đủ địa chỉ', () => {
  it('mở trang là thấy phí giao ước tính, tổng ước tính; nút đặt ghi tổng và nói đã gồm phí giao', async () => {
    const c = await mount();
    expect(m.early).toHaveBeenCalledWith({ lines: [{ variationId: 'v1', quantity: 1 }] });
    expect(m.quote).not.toHaveBeenCalled();
    expect(row(c, 'Phí vận chuyển')).toBe('30.000đ (ước tính)');
    expect(total(c)).toBe('53.000đ');
    expect(place()!.textContent).toBe('Đặt hàng · 53.000đ');
    expect(document.body.textContent).toContain('Gồm phí giao 30.000đ');
  });

  it('báo giá sớm lỗi hay API cũ không trả số ước tính: giữ chữ cũ, không báo lỗi', async () => {
    m.early.mockRejectedValue(new ApiError('x', 400));
    const c = await mount();
    expect(row(c, 'Phí vận chuyển')).toBe('Nhập địa chỉ để tính phí');
    expect(total(c)).toBe('Chưa tính');
    expect(c.querySelector('[role="alert"]')).toBeNull();
    m.early.mockResolvedValue({ subtotal: 23_000, comboDiscount: 0, shippingFee: null, total: null });
    expect(total(await mount())).toBe('Chưa tính');
  });

  it('chọn tỉnh ngoài khu giao: báo ngay tại ô Tỉnh/Thành phố dù chưa điền gì khác, không ghi tổng', async () => {
    m.early.mockImplementation(async (b: { area?: { provinceCode: string } }) =>
      b.area?.provinceCode === '84_VN01' ? { ...EARLY, shippingEstimate: null, totalEstimate: null, zoneHint: { code: 'ZONE_HCM_ONLY', zones: ['food'], message: ZONE } } : EARLY,
    );
    const c = await mount();
    chooseGeo(c, 'Tỉnh/Thành phố', '84_VN01');
    await settle();
    expect(m.early).toHaveBeenLastCalledWith({ lines: [{ variationId: 'v1', quantity: 1 }], area: { province: 'Hà Nội', provinceCode: '84_VN01', ward: '', wardCode: '' } });
    const province = field(c, 'Tỉnh/Thành phố');
    expect(province.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(province.getAttribute('aria-describedby')!)!.textContent).toContain(ZONE);
    expect(place()!.textContent).toBe('Đặt hàng');
    chooseGeo(c, 'Tỉnh/Thành phố', '84_VN79');
    await settle();
    expect(c.textContent).not.toContain(ZONE);
    expect(total(c)).toBe('53.000đ');
  });

  it('điền đủ mà máy chủ từ chối khu giao: báo một lần tại ô Tỉnh/Thành phố, không mời "Thử lại"', async () => {
    m.quote.mockRejectedValue(new ApiError(ZONE, 400, 'ZONE_HCM_ONLY'));
    const c = await mount();
    await fillAll(c);
    expect(c.textContent!.split(ZONE)).toHaveLength(2);
    expect(document.body.textContent).not.toContain('Thử lại');
    expect(place()!.disabled).toBe(true);
  });

  it('mạng chậm, đổi từ tỉnh ngoài khu sang TP.HCM rồi chọn phường khi số mới chưa về: không báo nhầm nơi vừa chọn là ngoài khu', async () => {
    m.early.mockImplementation((b: { area?: { provinceCode: string } }) =>
      b.area?.provinceCode === '84_VN01'
        ? Promise.resolve({ ...EARLY, shippingEstimate: null, totalEstimate: null, zoneHint: { code: 'ZONE_HCM_ONLY', zones: ['food'], message: ZONE } })
        : b.area
          ? new Promise(() => undefined)
          : Promise.resolve(EARLY),
    );
    m.quote.mockImplementation(() => new Promise(() => undefined));
    const c = await mount();
    typeInto(field(c, 'Họ tên người nhận'), 'An');
    typeInto(field(c, 'Số điện thoại'), '0901234567');
    typeInto(field(c, 'Số nhà, tên đường'), '1 Lê Lợi');
    chooseGeo(c, 'Tỉnh/Thành phố', '84_VN01');
    await settle();
    expect(c.textContent).toContain(ZONE);
    chooseGeo(c, 'Tỉnh/Thành phố', '84_VN79');
    await settle();
    chooseGeo(c, 'Phường/Xã', '84_VN79_001');
    await flush(4);
    expect(c.textContent).not.toContain(ZONE);
    expect(field(c, 'Tỉnh/Thành phố').getAttribute('aria-invalid')).toBeNull();
    expect(document.body.textContent).not.toContain('Chưa giao được tới nơi này');
  });

  it('đổi từ phường bị từ chối sang phường khác: câu từ chối mất ngay, không chờ báo giá mới', async () => {
    m.quote.mockImplementation((b: { address: { wardCode: string } }) =>
      b.address.wardCode === '84_VN79_001' ? Promise.reject(new ApiError(ZONE, 400, 'ZONE_HCM_ONLY')) : new Promise(() => undefined),
    );
    const c = await mount();
    await fillAll(c);
    expect(c.textContent).toContain(ZONE);
    chooseGeo(c, 'Phường/Xã', '84_VN79_002');
    await flush(4);
    expect(c.textContent).not.toContain(ZONE);
  });

  it('không cách nào trả tiền khi chưa đăng nhập: nút đáy thành đường đăng nhập ngay từ đầu, có lý do, không để nút đặt chết', async () => {
    m.early.mockResolvedValue({ ...EARLY, totalEstimate: 630_000, loginRequired: true, blockedPaymentMethods: { COD: 'Đơn trên 500.000đ cần đăng nhập Zalo để trả tiền khi nhận hàng.', BANK_TRANSFER: 'Hàng đối tác' } });
    const c = await mount();
    expect(place()).toBeNull();
    const login = document.querySelectorAll<HTMLAnchorElement>('[data-testid="guest-login-to-order"]');
    expect(login.length).toBeGreaterThan(0);
    expect(login[0]!.textContent).toBe('Đăng nhập để đặt hàng');
    expect(login[0]!.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fthanh-toan%3Fcan-dang-nhap%3D1');
    expect(c.textContent).toContain('Đơn trên 500.000đ cần đăng nhập Zalo để trả tiền khi nhận hàng.');
  });

  it('đủ địa chỉ thì dùng báo giá thật, không còn chữ ước tính', async () => {
    const c = await mount();
    await fillAll(c);
    expect(m.quote).toHaveBeenCalledTimes(1);
    expect(row(c, 'Phí vận chuyển')).toBe('30.000đ');
    m.place.mockResolvedValue({ code: 'TB1', status: 'CONFIRMED', paymentMethod: 'COD', total: 53_000, codes: ['TB1'], keyAccepted: true });
    click(place()!);
    await flush(4);
    expect(m.place.mock.calls[0]![0]).toMatchObject({ expectedTotal: 53_000 });
  });
});
