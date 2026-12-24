// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, chooseGeo, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

/** Ô "Nhớ thông tin trên máy này" ở thanh toán không đăng nhập: khách phải tự chọn, chỉ ghi vào máy, xoá được, không đổi gì gửi lên máy chủ. */
const m = vi.hoisted(() => ({ quote: vi.fn(), place: vi.fn(), replace: vi.fn(), track: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: m.replace, push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN01', name: 'Hà Nội' }],
  getCommunes: async () => [{ code: '84_VN01_001', name: 'Cầu Giấy' }],
}));
vi.mock('@/lib/use-public-config', () => ({ usePublicConfig: () => ({}) }));
vi.mock('@/lib/analytics', async (orig) => ({ ...(await orig<typeof import('@/lib/analytics')>()), trackWebEvent: (...a: unknown[]) => m.track(...a) }));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({ useGuestCartLines: () => [{ variationId: 'v1', slug: 'dau-goi', quantity: 2, addedAt: 1 }] }));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: [], now: 0 }) }));
vi.mock('@/lib/guest-cart/view', () => ({
  guestCartView: () => ({
    rows: [
      {
        variationId: 'v1', slug: 'dau-goi', quantity: 2, state: 'ok', productName: 'Dầu gội', variationName: 'Chai 500ml', thumbnail: null,
        unitPrice: 120_000, compareAt: null, isFlash: false, total: 240_000, stock: 9, maxQty: 9, tubu: true, blockedText: null,
      },
    ],
    subtotal: 240_000,
    tubuSubtotal: 240_000,
    hasMerchant: false,
    settled: true,
  }),
}));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestQuote: (...a: unknown[]) => m.quote(...a),
  guestEarlyQuote: async () => ({ subtotal: 240_000, blockedPaymentMethods: {} }),
  guestPlaceOrder: (...a: unknown[]) => m.place(...a),
}));

import { GuestCheckout } from './guest-checkout';

const KEY = 'tubu.guestCheckout.recipient';
const DRAFT = 'tubu.guestCheckout.draft';
const GEO = { province: 'Hà Nội', provinceCode: '84_VN01', ward: 'Cầu Giấy', wardCode: '84_VN01_001' };
const LAN = { name: 'Lan', phone: '0912345678', geo: GEO, street: '12 Ngõ 5' };
const QUOTE = {
  flashNotice: false, blockedPaymentMethods: {}, codMax: 500_000, subtotal: 240_000, discount: 0, comboDiscount: 0, shippingFee: 0, total: 240_000,
  items: [{ id: 'i1', variationId: 'v1', productName: 'Dầu gội', variationName: 'Chai 500ml', slug: 'dau-goi', thumbnail: null, unitPrice: 120_000, quantity: 2, total: 240_000 }],
};

let mounted: Rendered[] = [];
async function mount(): Promise<Rendered> {
  const r = render(<GuestCheckout welcomeAmount={null} />);
  mounted.push(r);
  await flush(8);
  return r;
}
const field = (r: Rendered, label: string) => {
  const l = Array.from(r.container.querySelectorAll('label')).find((x) => x.textContent?.trim() === label);
  return document.getElementById(l!.htmlFor) as HTMLInputElement;
};
const values = (r: Rendered) => ({
  name: field(r, 'Họ tên người nhận').value,
  phone: field(r, 'Số điện thoại').value,
  ward: byText(r.container, 'button[role="combobox"]', 'Cầu Giấy') !== null,
  street: field(r, 'Số nhà, tên đường').value,
});
const FILLED = { name: 'Lan', phone: '0912345678', ward: true, street: '12 Ngõ 5' };
const BLANK = { name: '', phone: '', ward: false, street: '' };
const box = (r: Rendered) => byText(r.container, 'label', 'Nhớ thông tin trên máy này')!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const forget = (r: Rendered) => byText(r.container, 'button', 'Xoá thông tin đã nhớ');
const saved = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
const store = (over: Record<string, unknown> = {}) => localStorage.setItem(KEY, JSON.stringify({ ...LAN, savedAt: Date.now(), ...over }));
const settleQuote = async () => {
  await act(async () => {
    await new Promise((res) => setTimeout(res, 700));
  });
  await flush(6);
};
async function fill(r: Rendered) {
  typeInto(field(r, 'Họ tên người nhận'), 'Lan');
  typeInto(field(r, 'Số điện thoại'), '0912345678');
  chooseGeo(r.container, 'Tỉnh/Thành phố', '84_VN01');
  await flush(4);
  chooseGeo(r.container, 'Phường/Xã', '84_VN01_001');
  typeInto(field(r, 'Số nhà, tên đường'), '12 Ngõ 5');
  await settleQuote();
}
async function place(r: Rendered) {
  click(r.container.ownerDocument.querySelector('[data-testid="guest-place-order"]'));
  await flush(6);
}
/** Rời trang: ca mở lại trang không được có hai biểu mẫu cùng sống. */
const leave = (r: Rendered) => {
  r.unmount();
  mounted = mounted.filter((x) => x !== r);
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.quote.mockReset().mockResolvedValue(QUOTE);
  m.place.mockReset().mockResolvedValue({ code: 'TB77', status: 'PENDING', paymentMethod: 'COD', total: 240_000, codes: ['TB77'], keyAccepted: true });
  m.replace.mockReset();
  m.track.mockReset();
});
afterEach(() => {
  mounted.forEach((r) => r.unmount());
  mounted = [];
});

describe('ô "Nhớ thông tin trên máy này"', () => {
  it('mặc định không chọn; không chọn thì đặt xong máy không giữ gì, lần sau biểu mẫu trống', async () => {
    const r = await mount();
    expect(box(r).checked).toBe(false);
    expect(forget(r)).toBeNull();
    await fill(r);
    await place(r);
    expect(m.replace).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(KEY)).toBeNull();
    leave(r);
    expect(values(await mount())).toEqual(BLANK);
  });

  it('có chọn: chỉ ghi khi đặt xong; lần sau điền sẵn, ô đang chọn và có nút xoá', async () => {
    const r = await mount();
    click(box(r));
    await fill(r);
    typeInto(field(r, 'Ghi chú cho đơn (không bắt buộc)'), 'Gọi trước');
    expect(localStorage.getItem(KEY)).toBeNull();
    await place(r);
    expect(saved()).toEqual({ ...LAN, savedAt: expect.any(Number) });
    leave(r);

    const again = await mount();
    expect(values(again)).toEqual(FILLED);
    expect(field(again, 'Ghi chú cho đơn (không bắt buộc)').value).toBe('');
    expect(box(again).checked).toBe(true);
    expect(forget(again)).not.toBeNull();
  });

  it('đặt lỗi thì chưa nhớ', async () => {
    m.place.mockRejectedValue(new Error('boom'));
    const r = await mount();
    click(box(r));
    await fill(r);
    await place(r);
    expect(m.place).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('chọn hay không thì thân đơn gửi đi như nhau và không gửi thêm sự kiện nào', async () => {
    const run = async (tick: boolean) => {
      localStorage.clear();
      m.place.mockClear();
      m.track.mockClear();
      const r = await mount();
      if (tick) click(box(r));
      await fill(r);
      await place(r);
      const body = { ...(m.place.mock.calls[0]![0] as Record<string, unknown>), trackingKey: '', fillMs: 0 };
      leave(r);
      return { body, events: m.track.mock.calls.map((c) => c[0] as string) };
    };
    const off = await run(false);
    expect(await run(true)).toEqual(off);
    expect(off.body).toMatchObject({ address: { recipient: 'Lan', phone: '0912345678', wardCode: '84_VN01_001', street: '12 Ngõ 5' } });
  });

  it('nút xoá: xoá khỏi máy, làm trống ô đã điền sẵn, bỏ chọn, không báo lỗi ô trống, trỏ về ô chọn', async () => {
    store();
    const r = await mount();
    click(forget(r));
    await flush(4);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(sessionStorage.getItem(DRAFT)).toBeNull();
    expect(values(r)).toEqual(BLANK);
    expect(box(r).checked).toBe(false);
    expect(forget(r)).toBeNull();
    expect(r.container.querySelector('[aria-invalid="true"]')).toBeNull();
    expect(document.activeElement).toBe(box(r));
    expect(byText(r.container, '[role="status"]', 'Đã xoá thông tin đã nhớ')).not.toBeNull();
  });

  it('nút xoá giữ lại ô khách vừa gõ khác bản đã nhớ', async () => {
    store();
    const r = await mount();
    typeInto(field(r, 'Họ tên người nhận'), 'Mai');
    click(forget(r));
    await flush(4);
    expect(values(r)).toEqual({ ...BLANK, name: 'Mai' });
  });

  it('bỏ chọn: xoá khỏi máy ngay, ô đang điền còn nguyên, đặt xong không ghi lại', async () => {
    store();
    const r = await mount();
    click(box(r));
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(forget(r)).toBeNull();
    expect(values(r)).toEqual(FILLED);
    await settleQuote();
    await place(r);
    expect(m.replace).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('đang gõ dở trong tab thì giữ bản đang gõ, không trộn với bản đã nhớ', async () => {
    store();
    sessionStorage.setItem(DRAFT, JSON.stringify({ name: 'Mai', phone: '', geo: {}, street: '', note: '' }));
    expect(values(await mount())).toEqual({ ...BLANK, name: 'Mai' });
  });

  it('nháp chỉ có ghi chú: vẫn điền người đã nhớ và giữ ghi chú', async () => {
    store();
    sessionStorage.setItem(DRAFT, JSON.stringify({ name: '', phone: '', geo: {}, street: '', note: 'Gọi trước' }));
    const r = await mount();
    expect(values(r)).toEqual(FILLED);
    expect(field(r, 'Ghi chú cho đơn (không bắt buộc)').value).toBe('Gọi trước');
  });

  it('quá 90 ngày: biểu mẫu trống, ô không chọn, bản lưu đã xoá', async () => {
    store({ savedAt: Date.now() - 90 * 86_400_000 });
    const r = await mount();
    expect(values(r)).toEqual(BLANK);
    expect(box(r).checked).toBe(false);
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
