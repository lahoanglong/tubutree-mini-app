// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, chooseGeo, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { GUEST_CART_QUOTE_KEY } from '@/lib/guest-cart/use-guest-cart-quote';
import { ApiError } from '@/lib/client-api';

/**
 * /thanh-toan khi chưa đăng nhập (tubu-w4-01): cờ web.guest_checkout_enabled tắt thì y như cũ (mời đăng nhập, không gọi đường khách);
 * cờ bật thì một biểu mẫu, đúng một nút Đặt hàng mỗi khổ, đặt xong sang trang theo dõi có khoá ở phần #.
 */
const m = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  /** /config/public của trình duyệt treo (mạng chậm): trang chỉ còn bản máy chủ đọc sẵn ở layout. */
  configPending: false,
  quote: vi.fn(),
  place: vi.fn(),
  replace: vi.fn(),
  remove: vi.fn(),
  flash: false,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: m.replace, push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: null, status: 'idle', initialized: true, startZaloLogin: vi.fn() }) }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN01', name: 'Hà Nội' }],
  getCommunes: async () => [{ code: '84_VN01_001', name: 'Cầu Giấy' }],
}));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: vi.fn(async () => {
    throw new Error('không gọi giỏ tài khoản khi chưa đăng nhập');
  }),
  getAddresses: vi.fn(async () => []),
  getMe: vi.fn(async () => {
    throw new Error('không gọi /users/me khi chưa đăng nhập');
  }),
  getPublicConfig: () => (m.configPending ? new Promise<never>(() => undefined) : Promise.resolve(m.config)),
}));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({
  useGuestCartLines: () => [{ variationId: 'v1', slug: 'dau-goi', quantity: 2, addedAt: 1 }],
}));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: m.flash ? [{}] : [], now: 0 }) }));
vi.mock('@/lib/guest-cart/view', () => ({
  guestCartView: (lines: unknown[], _p: unknown, flash: unknown[]) => ({
    rows: lines.length === 0 ? [] : [
      {
        variationId: 'v1', slug: 'dau-goi', quantity: 2, state: 'ok', productName: 'Dầu gội', variationName: 'Chai 500ml', thumbnail: null,
        unitPrice: flash.length > 0 ? 99_000 : 120_000, compareAt: null, isFlash: flash.length > 0, total: flash.length > 0 ? 198_000 : 240_000, stock: 9, maxQty: 9, tubu: true, blockedText: null,
      },
    ],
    subtotal: flash.length > 0 ? 198_000 : 240_000,
    tubuSubtotal: 240_000,
    hasMerchant: false,
    settled: true,
  }),
}));
vi.mock('@/lib/guest-cart/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/guest-cart/store')>()),
  removeGuestLine: (id: string) => m.remove(id),
}));
vi.mock('@/lib/guest-checkout/min-fill', () => ({ waitMinFill: async () => undefined }));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestQuote: (...a: unknown[]) => m.quote(...a),
  guestPlaceOrder: (...a: unknown[]) => m.place(...a),
  guestTrackOrder: vi.fn(),
  guestBankQr: vi.fn(),
  claimGuestOrdersRequest: vi.fn(),
}));

import CheckoutPage from './page';
import { ServerGuestConfigProvider } from '@/components/checkout/server-guest-config';

// Form đặt không đăng nhập là chunk tải lười (next/dynamic): nạp sẵn để lần dựng đầu của tệp không phụ thuộc thời gian biên dịch mô-đun của vitest.
beforeAll(async () => {
  await import('@/components/checkout/guest-checkout');
});

const QUOTE = {
  flashNotice: false,
  blockedPaymentMethods: {},
  codMax: 500_000,
  subtotal: 240_000,
  discount: 0,
  comboDiscount: 0,
  shippingFee: 0,
  total: 240_000,
  items: [{ id: 'i1', variationId: 'v1', productName: 'Dầu gội', variationName: 'Chai 500ml', slug: 'dau-goi', thumbnail: null, unitPrice: 120_000, quantity: 2, total: 240_000 }],
};

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CheckoutPage />);
  mounted.push(r);
  await flush(8);
  return r;
};
const field = (r: Rendered, label: string) => {
  const l = Array.from(r.container.querySelectorAll('label')).find((x) => x.textContent?.trim() === label);
  return document.getElementById(l!.htmlFor) as HTMLInputElement;
};
async function fillForm(r: Rendered, phone = '+84 912 345 678') {
  typeInto(field(r, 'Họ tên người nhận'), 'Lan');
  typeInto(field(r, 'Số điện thoại'), phone);
  // React nghe focusout (nổi bọt), không nghe blur.
  act(() => {
    field(r, 'Số điện thoại').dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  });
  chooseGeo(r.container, 'Tỉnh/Thành phố', '84_VN01');
  await flush(4);
  chooseGeo(r.container, 'Phường/Xã', '84_VN01_001');
  typeInto(field(r, 'Số nhà, tên đường'), '12 Ngõ 5');
  // Báo giá chờ khách ngừng gõ 600ms.
  await new Promise((res) => setTimeout(res, 700));
  await flush(6);
}
const placeButtons = (r: Rendered) => Array.from(r.container.ownerDocument.querySelectorAll<HTMLButtonElement>('[data-testid="guest-place-order"]'));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.config = { webGuestCheckoutEnabled: true, loginZaloFirst: true, newCustomer: { welcomeVoucher: { amount: 30_000, minOrder: 0 } } };
  m.quote.mockReset().mockResolvedValue(QUOTE);
  m.place.mockReset();
  m.replace.mockReset();
  m.remove.mockReset();
  m.flash = false;
  m.configPending = false;
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
});

describe('/thanh-toan chưa đăng nhập, cờ web.guest_checkout_enabled tắt', () => {
  it.each([[{}], [{ webGuestCheckoutEnabled: false }], [{ webGuestCheckoutEnabled: 'true' }]])('cấu hình %j: mời đăng nhập như cũ, không có biểu mẫu, không gọi đường khách', async (cfg) => {
    m.config = cfg;
    const r = await mount();
    expect(r.container.textContent).toContain('Đăng nhập để thanh toán đơn hàng.');
    expect(r.container.querySelector('[data-testid="guest-checkout"]')).toBeNull();
    expect(placeButtons(r)).toHaveLength(0);
    expect(m.quote).not.toHaveBeenCalled();
    expect(m.place).not.toHaveBeenCalled();
  });
});

describe('/thanh-toan chưa đăng nhập, cờ bật', () => {
  it('một biểu mẫu có autocomplete name/tel/street-address, dòng mời đăng nhập ghi 30.000đ, đúng một nút Đặt hàng mỗi khổ (lg trong khung, dưới lg ở thanh đáy)', async () => {
    const r = await mount();
    expect(r.container.querySelector('[data-testid="guest-checkout"]')).not.toBeNull();
    expect(field(r, 'Họ tên người nhận').autocomplete).toBe('name');
    expect(field(r, 'Số điện thoại').autocomplete).toBe('tel');
    expect(field(r, 'Số điện thoại').inputMode).toBe('tel');
    expect(field(r, 'Số nhà, tên đường').autocomplete).toBe('street-address');
    expect(r.container.querySelector('[data-testid="guest-login-link"]')?.textContent).toBe(
      'Đã có tài khoản? Đăng nhập Zalo để nhận ưu đãi thành viên',
    );
    const buttons = placeButtons(r);
    expect(buttons).toHaveLength(2);
    expect(buttons.filter((b) => b.closest('.hidden.lg\\:block'))).toHaveLength(1);
    expect(buttons.filter((b) => !b.closest('.hidden.lg\\:block'))).toHaveLength(1);
    expect(r.container.textContent).not.toContain('Đăng nhập để thanh toán đơn hàng.');
  });

  it('cờ loginZaloFirst tắt (Zalo web chưa duyệt): ẩn dòng "Đăng nhập Zalo để dùng mã… quà đơn đầu" dù cấu hình có mã chào mừng', async () => {
    m.config = { webGuestCheckoutEnabled: true, loginZaloFirst: false, newCustomer: { welcomeVoucher: { amount: 30_000, minOrder: 0 } } };
    const r = await mount();
    expect(r.container.querySelector('[data-testid="guest-checkout"]')).not.toBeNull();
    expect(r.container.querySelector('[data-testid="guest-login-link"]')).toBeNull();
    expect(r.container.textContent).not.toContain('ưu đãi thành viên');
  });

  it('mở thẳng Thanh toán (không qua giỏ): món đã bỏ chọn ở giỏ không bị tính', async () => {
    localStorage.setItem('tubu_cart_unpicked', JSON.stringify({ 'v1@1': 2 }));
    const r = await mount();
    expect(r.container.textContent).toContain('Chọn ít nhất một sản phẩm');
    expect(m.quote).not.toHaveBeenCalled();
  });

  it('cấu hình không có quà đơn đầu: ẩn dòng mời đăng nhập', async () => {
    m.config = { webGuestCheckoutEnabled: true };
    const r = await mount();
    expect(r.container.querySelector('[data-testid="guest-login-link"]')).toBeNull();
  });

  it('giỏ có món Giờ vàng: dòng giỏ ghi giá Giờ vàng như khách đăng nhập, không mời đăng nhập để có giá (tubu-w6-01 P1-b)', async () => {
    m.flash = true;
    const r = await mount();
    expect(r.container.textContent).toContain('198.000');
    expect(r.container.textContent).not.toContain('Đăng nhập Zalo để mua giá Giờ vàng');
    expect(r.container.querySelector('[data-testid="guest-flash-limit"]')).toBeNull();
  });

  it('báo giá nói SĐT này đã hết suất Giờ vàng: một dòng "phần vượt tính giá thường"', async () => {
    m.flash = true;
    m.quote.mockResolvedValue({ ...QUOTE, flashNotice: true });
    const r = await mount();
    await fillForm(r);
    expect(m.quote).toHaveBeenCalled();
    expect(r.container.querySelector('[data-testid="guest-flash-limit"]')?.textContent).toBe('Hết suất Giờ vàng: phần vượt tính giá thường');
  });

  it('bấm Đặt hàng khi còn trống: lỗi ngay dưới từng ô, không gọi báo giá hay đặt đơn', async () => {
    const r = await mount();
    click(placeButtons(r)[0]!);
    await flush(2);
    expect(r.container.textContent).toContain('Bạn nhập họ tên người nhận nhé.');
    expect(r.container.textContent).toContain('Số di động gồm 10 số');
    expect(field(r, 'Họ tên người nhận').getAttribute('aria-invalid')).toBe('true');
    expect(m.quote).not.toHaveBeenCalled();
    expect(m.place).not.toHaveBeenCalled();
  });

  it('SĐT sai khuôn (số bàn): báo lỗi, không báo giá', async () => {
    const r = await mount();
    await fillForm(r, '024 3123 4567');
    expect(r.container.textContent).toContain('Số di động gồm 10 số');
    expect(m.quote).not.toHaveBeenCalled();
  });

  it('điền đủ: báo giá với SĐT chuẩn 0xxxxxxxxx; Đặt hàng gửi COD, khoá theo dõi 43 ký tự, Idempotency-Key, rồi sang /don/<mã>#k=<khoá> và xoá giỏ khách', async () => {
    m.place.mockResolvedValue({ code: 'TB123', status: 'PENDING', paymentMethod: 'COD', total: 240_000, codes: ['TB123'], keyAccepted: true });
    sessionStorage.setItem('tubu.guestCartReminder.seen', '1');
    const r = await mount();
    await fillForm(r);
    expect(m.quote).toHaveBeenCalledTimes(1);
    const q = m.quote.mock.calls[0]![0] as { lines: unknown; address: { phone: string; recipient: string } };
    expect(q.lines).toEqual([{ variationId: 'v1', quantity: 2 }]);
    expect(q.address).toMatchObject({ phone: '0912345678', recipient: 'Lan', provinceCode: '84_VN01', wardCode: '84_VN01_001', street: '12 Ngõ 5' });
    const btn = placeButtons(r)[0]!;
    expect(btn.textContent).toContain('240.000đ');
    click(btn);
    await flush(6);
    expect(m.place).toHaveBeenCalledTimes(1);
    const [body, idem] = m.place.mock.calls[0]! as [Record<string, unknown>, string];
    expect(body).toMatchObject({ paymentMethod: 'COD', expectedTotal: 240_000, website: '' });
    expect(body.trackingKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(typeof body.fillMs).toBe('number');
    expect(idem).toMatch(/.{8,}/);
    expect(m.replace).toHaveBeenCalledWith(`/don/TB123#k=${body.trackingKey as string}`);
    expect(m.remove.mock.calls).toEqual([['v1']]);
    expect(JSON.parse(localStorage.getItem('tubu.guestCheckout.orders')!)).toHaveProperty('TB123');
    // Dấu "đã thấy nhắc giỏ" được dùng để ghi sự kiện đặt hàng rồi bỏ.
    expect(sessionStorage.getItem('tubu.guestCartReminder.seen')).toBeNull();
  });

  it('báo giá theo địa chỉ về: xoá đệm báo giá của giỏ /gio-hang (địa chỉ gần nhất vừa đổi nên phí và tổng giỏ đã đệm có thể sai)', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const cartKey = [...GUEST_CART_QUOTE_KEY, 'v1:2'];
    qc.setQueryData(cartKey, { subtotal: 240_000, comboDiscount: 0, shippingFee: 35_000, total: 275_000 });
    const r = render(<CheckoutPage />, qc);
    mounted.push(r);
    await flush(8);
    expect(qc.getQueryData(cartKey)).toBeDefined();
    await fillForm(r);
    expect(m.quote).toHaveBeenCalledTimes(1);
    expect(qc.getQueryData(cartKey)).toBeUndefined();
  });

  it('khách mở từ link CTV (?ref=&l=): đơn gửi kèm mã giới thiệu và mã link để máy chủ ghi công đúng link', async () => {
    sessionStorage.setItem('tubu_web_storefront', JSON.stringify({ slug: null, referralCode: 'CTV0001', kind: null, referralEligible: null, clickedAt: 1, linkCode: 'prod01' }));
    m.place.mockResolvedValue({ code: 'TB124', status: 'PENDING', paymentMethod: 'COD', total: 240_000, codes: ['TB124'], keyAccepted: true });
    const r = await mount();
    await fillForm(r);
    click(placeButtons(r)[0]!);
    await flush(6);
    const [body] = m.place.mock.calls[0]! as [Record<string, unknown>];
    expect(body).toMatchObject({ referralCode: 'CTV0001', affiliateLinkCode: 'prod01' });
  });

  it('khách vãng lai đã chạm video Cẩm nang trong 7 ngày: đơn gửi kèm contentSource; quá 7 ngày thì không', async () => {
    const at = new Date(Date.now() - 2 * 24 * 3600_000).toISOString();
    localStorage.setItem('tubu.contentTouch', JSON.stringify({ type: 'VIDEO', id: 'v1', at }));
    m.place.mockResolvedValue({ code: 'TB125', status: 'PENDING', paymentMethod: 'COD', total: 240_000, codes: ['TB125'], keyAccepted: true });
    const r = await mount();
    await fillForm(r);
    click(placeButtons(r)[0]!);
    await flush(6);
    const [body] = m.place.mock.calls[0]! as [Record<string, unknown>];
    expect(body.contentSource).toEqual({ type: 'VIDEO', id: 'v1', at });
    expect(localStorage.getItem('tubu.contentTouch')).toBeNull();
  });

  it('khách vãng lai chạm Cẩm nang quá 7 ngày: đơn không gửi contentSource', async () => {
    localStorage.setItem('tubu.contentTouch', JSON.stringify({ type: 'VIDEO', id: 'v1', at: new Date(Date.now() - 8 * 24 * 3600_000).toISOString() }));
    m.place.mockResolvedValue({ code: 'TB126', status: 'PENDING', paymentMethod: 'COD', total: 240_000, codes: ['TB126'], keyAccepted: true });
    const r = await mount();
    await fillForm(r);
    click(placeButtons(r)[0]!);
    await flush(6);
    const [body] = m.place.mock.calls[0]! as [Record<string, unknown>];
    expect('contentSource' in body).toBe(false);
  });

  it('tổng trên mức COD: COD khoá kèm một dòng lý do, tự chuyển sang chuyển khoản; đặt xong sang trang QR có khoá', async () => {
    const reason = 'Đơn trên 500.000đ khi chưa đăng nhập cần chuyển khoản trước. Bạn chọn Chuyển khoản nhé.';
    m.quote.mockResolvedValue({ ...QUOTE, total: 620_000, subtotal: 620_000, blockedPaymentMethods: { COD: reason } });
    m.place.mockResolvedValue({ code: 'TB9', status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', total: 620_000, codes: ['TB9'], keyAccepted: true });
    const r = await mount();
    await fillForm(r);
    expect(r.container.querySelector('[data-testid="guest-pay-blocked-COD"]')?.textContent).toBe(reason);
    const radios = Array.from(r.container.querySelectorAll<HTMLInputElement>('input[name="guest-pay"]'));
    expect(radios[0]!.disabled).toBe(true);
    expect(radios[1]!.checked).toBe(true);
    click(placeButtons(r)[0]!);
    await flush(6);
    const [body] = m.place.mock.calls[0]! as [Record<string, unknown>];
    expect(body.paymentMethod).toBe('BANK_TRANSFER');
    expect(m.replace).toHaveBeenCalledWith(`/thanh-toan/chuyen-khoan/TB9#k=${body.trackingKey as string}`);
  });

  it('bấm lại sau lỗi mạng: cùng Idempotency-Key và cùng khoá theo dõi', async () => {
    m.place.mockRejectedValueOnce(new Error('mạng')).mockResolvedValueOnce({ code: 'TB5', status: 'PENDING', paymentMethod: 'COD', total: 240_000, codes: ['TB5'], keyAccepted: true });
    const r = await mount();
    await fillForm(r);
    click(placeButtons(r)[0]!);
    await flush(6);
    click(placeButtons(r)[0]!);
    await flush(6);
    expect(m.place).toHaveBeenCalledTimes(2);
    const [a, b] = m.place.mock.calls as [Record<string, unknown>, string][];
    expect(a![1]).toBe(b![1]);
    expect(a![0].trackingKey).toBe(b![0].trackingKey);
  });

  it('quay về giỏ rồi trở lại (trang dựng lại): họ tên, SĐT, tỉnh/phường, số nhà, ghi chú còn nguyên, báo giá chạy luôn; không giữ cách trả tiền', async () => {
    const first = await mount();
    await fillForm(first);
    typeInto(field(first, 'Ghi chú cho đơn (không bắt buộc)'), 'Gọi trước khi giao');
    click(first.container.querySelectorAll<HTMLInputElement>('input[name="guest-pay"]')[1]!);
    await flush(2);
    const saved = JSON.parse(sessionStorage.getItem('tubu.guestCheckout.draft')!) as Record<string, unknown>;
    expect(saved).toEqual({
      name: 'Lan',
      phone: '0912345678',
      geo: { province: 'Hà Nội', provinceCode: '84_VN01', ward: 'Cầu Giấy', wardCode: '84_VN01_001' },
      street: '12 Ngõ 5',
      note: 'Gọi trước khi giao',
    });
    expect(localStorage.getItem('tubu.guestCheckout.draft')).toBeNull();
    first.unmount();
    mounted = mounted.filter((x) => x !== first);
    m.quote.mockClear();

    const again = await mount();
    expect(field(again, 'Họ tên người nhận').value).toBe('Lan');
    expect(field(again, 'Số điện thoại').value).toBe('0912345678');
    expect(field(again, 'Số nhà, tên đường').value).toBe('12 Ngõ 5');
    expect(field(again, 'Ghi chú cho đơn (không bắt buộc)').value).toBe('Gọi trước khi giao');
    expect(again.container.textContent).toContain('Cầu Giấy');
    expect(again.container.querySelectorAll<HTMLInputElement>('input[name="guest-pay"]')[0]!.checked).toBe(true);
    await new Promise((res) => setTimeout(res, 700));
    await flush(6);
    expect(m.quote).toHaveBeenCalledTimes(1);
    expect((m.quote.mock.calls[0]![0] as { address: Record<string, string> }).address).toMatchObject({ recipient: 'Lan', phone: '0912345678', wardCode: '84_VN01_001' });
  });

  it('đặt xong: xoá nháp; xoá hết các ô thì cũng xoá bản lưu', async () => {
    m.place.mockResolvedValue({ code: 'TB77', status: 'PENDING', paymentMethod: 'COD', total: 240_000, codes: ['TB77'], keyAccepted: true });
    const r = await mount();
    await fillForm(r);
    expect(sessionStorage.getItem('tubu.guestCheckout.draft')).not.toBeNull();
    click(placeButtons(r)[0]!);
    await flush(6);
    expect(m.replace).toHaveBeenCalledWith(expect.stringMatching(/^\/don\/TB77#k=/));
    expect(sessionStorage.getItem('tubu.guestCheckout.draft')).toBeNull();

    const blank = await mount();
    typeInto(field(blank, 'Họ tên người nhận'), 'A');
    await flush(1);
    expect(sessionStorage.getItem('tubu.guestCheckout.draft')).not.toBeNull();
    typeInto(field(blank, 'Họ tên người nhận'), '');
    await flush(1);
    expect(sessionStorage.getItem('tubu.guestCheckout.draft')).toBeNull();
  });

  it('vượt trần: hiện câu của máy chủ kèm lối Đăng nhập Zalo, ở lại biểu mẫu', async () => {
    m.place.mockRejectedValue(new ApiError('Hiện chưa đặt thêm được đơn khi chưa đăng nhập. Bạn đăng nhập Zalo để đặt tiếp và theo dõi đơn ở một nơi nhé.', 403, 'GUEST_LIMIT'));
    const r = await mount();
    await fillForm(r);
    click(placeButtons(r)[0]!);
    await flush(6);
    const alert = r.container.querySelector('[data-testid="guest-place-error"]');
    expect(alert?.textContent).toContain('Hiện chưa đặt thêm được đơn khi chưa đăng nhập.');
    expect(byText(alert!, 'a', 'Đăng nhập Zalo')?.getAttribute('href')).toBe('/dang-nhap?returnTo=%2Fthanh-toan%3Fcan-dang-nhap%3D1');
    expect(m.replace).not.toHaveBeenCalled();
  });

  const refuseWith = async (code: string, hotline: string) => {
    m.config = { ...m.config, support: { hotline, email: '', zaloOaName: '' } };
    m.place.mockRejectedValue(new ApiError('Câu của máy chủ.', 403, code));
    const r = await mount();
    await fillForm(r);
    click(placeButtons(r)[0]!);
    await flush(6);
    return r.container.querySelector('[data-testid="guest-place-error"]')!;
  };

  it('vượt trần: câu báo có thêm hotline của shop, bấm là gọi', async () => {
    const alert = await refuseWith('GUEST_LIMIT', '0984606774');
    expect(alert.textContent).toContain('Đăng nhập Zalo hoặc gọi 0984 606 774');
    expect(alert.querySelector('a[href^="tel:"]')?.getAttribute('href')).toBe('tel:0984606774');
  });

  it('hotline để trống: không có lối gọi', async () => {
    expect((await refuseWith('GUEST_LIMIT', '')).querySelector('a[href^="tel:"]')).toBeNull();
  });

  it('máy đã gắn tài khoản (không phải vượt trần): chỉ mời đăng nhập, không kèm hotline', async () => {
    expect((await refuseWith('GUEST_LOGIN_REQUIRED', '0984606774')).querySelector('a[href^="tel:"]')).toBeNull();
  });
});

describe('/thanh-toan chưa đăng nhập: không giữ khung chờ khi máy chủ đã đọc sẵn cờ (P2-6)', () => {
  const mountWith = async (server: Record<string, unknown> | undefined) => {
    const r = render(
      <ServerGuestConfigProvider value={server}>
        <CheckoutPage />
      </ServerGuestConfigProvider>,
    );
    mounted.push(r);
    await flush(8);
    return r;
  };

  it('máy chủ không có cờ và /config/public chưa về: vẫn khung chờ như trước, chưa mời đăng nhập hay hiện form', async () => {
    m.configPending = true;
    const r = await mountWith(undefined);
    expect(r.container.textContent).not.toContain('Đăng nhập để thanh toán đơn hàng.');
    expect(r.container.querySelector('[data-testid="guest-checkout"]')).toBeNull();
    // Shell của trang tràn viền ở điện thoại: khung chờ phải tự có lề 16px.
    expect(r.container.querySelector('[role="status"][aria-busy="true"]')!.parentElement!.className).toMatch(/(^|\s)px-4(\s|$)/);
  });

  it('máy chủ đọc cờ tắt, /config/public treo: mời đăng nhập ngay, không khung chờ', async () => {
    m.configPending = true;
    const r = await mountWith({ webGuestCheckoutEnabled: false, newCustomer: { welcomeVoucher: null } });
    expect(r.container.textContent).toContain('Đăng nhập để thanh toán đơn hàng.');
    expect(r.container.querySelector('[data-testid="guest-checkout"]')).toBeNull();
  });

  it('máy chủ đọc cờ bật, /config/public treo: form đặt không đăng nhập ngay, dòng mời không nêu số tiền', async () => {
    m.configPending = true;
    const r = await mountWith({ webGuestCheckoutEnabled: true, loginZaloFirst: true, newCustomer: { welcomeVoucher: { amount: 30_000 } } });
    expect(r.container.querySelector('[data-testid="guest-checkout"]')).not.toBeNull();
    expect(r.container.querySelector('[data-testid="guest-login-link"]')?.textContent).not.toContain('30.000');
    expect(r.container.textContent).not.toContain('Đăng nhập để thanh toán đơn hàng.');
  });

  it('bản của trình duyệt về thì theo bản đó (máy chủ còn cờ cũ đã tắt, trình duyệt thấy bật)', async () => {
    const r = await mountWith({ webGuestCheckoutEnabled: false, newCustomer: { welcomeVoucher: null } });
    expect(r.container.querySelector('[data-testid="guest-checkout"]')).not.toBeNull();
    expect(r.container.textContent).not.toContain('Đăng nhập để thanh toán đơn hàng.');
  });
});
