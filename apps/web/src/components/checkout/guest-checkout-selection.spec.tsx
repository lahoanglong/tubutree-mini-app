// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseGeo, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

// Thanh toán không đăng nhập với giỏ thật trong localStorage: chỉ tính món khách đã chọn, và giỏ nhiều nơi giao thì nói rõ mấy kiện, món nào thuộc kiện nào.

const m = vi.hoisted(() => ({ products: new Map<string, unknown>(), quote: vi.fn(), early: vi.fn(), place: vi.fn() }));
vi.mock('@/lib/meta-track', () => ({ trackMeta: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }],
  getCommunes: async () => [{ code: '84_VN79_001', name: 'Bến Nghé' }],
}));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: [], now: 0 }) }));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => m.products }));
vi.mock('@/lib/guest-checkout/min-fill', () => ({ waitMinFill: async () => undefined }));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestQuote: (...a: unknown[]) => m.quote(...a),
  guestEarlyQuote: (...a: unknown[]) => m.early(...a),
  guestPlaceOrder: (...a: unknown[]) => m.place(...a),
}));

import { act } from 'react';
import { recallGuestPick, recallGuestSelection } from '@/lib/checkout-selection';
import { removeGuestLine } from '@/lib/guest-cart/store';
import { GuestCheckout } from './guest-checkout';

const CART_KEY = 'tubu.guestCart.v1';
const PICK_KEY = 'tubu_guest_checkout_selection';
const TUBU = { kind: 'TUBU', name: 'Tubu Tree' };
const DELI = { kind: 'MERCHANT', name: 'Chợ Deli' };
type Item = { id: string; name: string; price: number; qty: number; by?: typeof TUBU; stock?: number };
const THREE: Item[] = [
  { id: 'nrc', name: 'Nước rửa chén', price: 89_000, qty: 2 },
  { id: 'ng', name: 'Nước giặt', price: 120_000, qty: 1 },
  { id: 'ls', name: 'Lau sàn', price: 70_000, qty: 3 },
];
const GA: Item = { id: 'ga', name: 'Gà ta', price: 180_000, qty: 1, by: DELI };

beforeAll(async () => {
  await import('@/components/address-location-sheet');
});

let mounted: Rendered[] = [];
const mount = async (items: Item[], gone: string[] = [], loading: string[] = []) => {
  localStorage.setItem(CART_KEY, JSON.stringify(items.map((r) => ({ variationId: r.id, slug: r.id, quantity: r.qty, addedAt: 1 }))));
  m.products = new Map(
    items.map((r) => [
      r.id,
      {
        status: 'ok',
        product: {
          id: `p-${r.id}`, slug: r.id, name: r.name, thumbnail: null, images: [], fulfiller: r.by ?? TUBU,
          variations: [{ id: r.id, sku: r.id, name: '', retailPrice: r.price, salePrice: null, stock: r.stock ?? 9 }],
        },
      },
    ]),
  );
  for (const id of gone) m.products.set(id, { status: 'missing' });
  for (const id of loading) m.products.set(id, { status: 'loading' });
  const r = render(<GuestCheckout welcomeAmount={null} />);
  mounted.push(r);
  await flush(4);
  return r.container;
};
const top = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-testid="guest-top-items"]')!;
const toggles = (c: HTMLElement) => Array.from(top(c).querySelectorAll<HTMLButtonElement>('button[aria-expanded]'));
const field = (c: HTMLElement, label: string) =>
  document.getElementById(Array.from(c.querySelectorAll('label')).find((x) => x.textContent?.trim() === label)!.htmlFor) as HTMLInputElement;
const pick = (itemIds: string[] | null) => sessionStorage.setItem(PICK_KEY, JSON.stringify({ itemIds }));
const inCart = () => (JSON.parse(localStorage.getItem(CART_KEY) ?? '[]') as { variationId: string }[]).map((l) => l.variationId);
const order = async (c: HTMLElement) => {
  typeInto(field(c, 'Họ tên người nhận'), 'An');
  typeInto(field(c, 'Số điện thoại'), '0901234567');
  chooseGeo(c, 'Tỉnh/Thành phố', '84_VN79');
  await flush(4);
  chooseGeo(c, 'Phường/Xã', '84_VN79_001');
  typeInto(field(c, 'Số nhà, tên đường'), '1 Lê Lợi');
  await new Promise((r) => setTimeout(r, 700));
  await flush(6);
  click(document.querySelector('[data-testid="guest-place-order"]')!);
  await flush(8);
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.early.mockReset().mockRejectedValue(new Error('x'));
  m.quote.mockReset().mockImplementation(async (body: { lines: { variationId: string; quantity: number }[] }) => {
    const items = body.lines.map((l) => {
      const r = [...THREE, GA].find((x) => x.id === l.variationId)!;
      return { id: `q-${r.id}`, variationId: r.id, productName: r.name, variationName: '', slug: r.id, thumbnail: null, unitPrice: r.price, quantity: l.quantity, total: r.price * l.quantity };
    });
    const subtotal = items.reduce((s, it) => s + it.total, 0);
    return { flashNotice: false, blockedPaymentMethods: {}, codMax: 900_000, subtotal, discount: 0, comboDiscount: 0, shippingFee: 30_000, total: subtotal + 30_000, items };
  });
  m.place.mockReset().mockResolvedValue({ code: 'TB1', status: 'PENDING', paymentMethod: 'COD', total: 0, codes: ['TB1'], keyAccepted: true });
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
});

describe('GuestCheckout: chỉ thanh toán món đã chọn', () => {
  it('Mua ngay một món khi giỏ có ba: chỉ món đó được liệt kê, báo giá và đặt; đặt xong hai món kia còn trong giỏ', async () => {
    pick(['ng']);
    const c = await mount(THREE);
    expect(top(c).textContent).toContain('Nước giặt');
    expect(top(c).textContent).not.toContain('Nước rửa chén');
    expect(top(c).textContent).toContain('Tạm tính120.000đ');
    expect(top(c).textContent).toContain('Đang thanh toán 1/3 sản phẩm trong giỏ.');
    await order(c);
    expect(m.place.mock.calls[0]![0]).toMatchObject({ lines: [{ variationId: 'ng', quantity: 1 }], expectedTotal: 150_000 });
    expect(m.quote.mock.calls.map(([b]) => (b as { lines: unknown[] }).lines.length)).toEqual(m.quote.mock.calls.map(() => 1));
    expect(inCart()).toEqual(['nrc', 'ls']);
    expect(sessionStorage.getItem(PICK_KEY)).toBeNull();
  });

  it.each([['chưa từng chọn', undefined], ['chọn cả giỏ', null]])('%s: đủ ba món, đặt xong giỏ trống, không có câu "Đang thanh toán"', async (_n, chosen) => {
    if (chosen === null) pick(null);
    const c = await mount(THREE);
    expect(c.textContent).not.toContain('Đang thanh toán');
    expect(c.querySelector('[data-testid="guest-left-out"]')).toBeNull();
    await order(c);
    expect((m.place.mock.calls[0]![0] as { lines: unknown[] }).lines).toHaveLength(3);
    expect(inCart()).toEqual([]);
  });

  it('thanh toán cả giỏ: nhớ các món đang thấy; tab khác đăng nhập và gộp giỏ làm giỏ khách vơi đi thì vẫn nhớ đủ', async () => {
    await mount(THREE);
    expect(recallGuestPick()).toEqual(['nrc', 'ng', 'ls']);
    expect(recallGuestSelection()).toBeNull();
    localStorage.setItem('tubu_web_session', '1');
    act(() => void removeGuestLine('nrc'));
    await flush(2);
    expect(recallGuestPick()).toEqual(['nrc', 'ng', 'ls']);
  });

  it('cả giỏ có một món hết hàng: nói rõ món đó ở lại giỏ, chỉ đặt món còn hàng', async () => {
    pick(null);
    const c = await mount(THREE.map((r) => (r.id === 'ng' ? { ...r, stock: 0 } : r)));
    expect(top(c).querySelector('[data-testid="guest-left-out"]')?.textContent).toBe('1 sản phẩm đã hết hàng, được giữ lại trong giỏ.');
    await order(c);
    expect((m.place.mock.calls[0]![0] as { lines: { variationId: string }[] }).lines.map((l) => l.variationId)).toEqual(['nrc', 'ls']);
    expect(inCart()).toEqual(['ng']);
  });

  it.each(['hết hàng', 'đã gỡ'])('chọn hai món mà một món %s: chỉ đếm món mua được, cả ở điện thoại và khung Đơn hàng', async (why) => {
    pick(['nrc', 'ng']);
    const c = await mount(THREE.map((r) => (why === 'hết hàng' && r.id === 'ng' ? { ...r, stock: 0 } : r)), why === 'đã gỡ' ? ['ng'] : []);
    expect(c.textContent!.match(/Đang thanh toán \d+\/\d+ sản phẩm/g)).toEqual(['Đang thanh toán 1/3 sản phẩm', 'Đang thanh toán 1/3 sản phẩm']);
  });

  it('món đã chọn chưa tải xong: chưa nói số món, để số không nhảy', async () => {
    pick(['nrc', 'ng']);
    const c = await mount(THREE, [], ['ng']);
    expect(c.querySelector('[data-testid="guest-checkout"]')).not.toBeNull();
    expect(c.textContent).not.toContain('Đang thanh toán');
  });

  it('chưa chọn món nào: nói cần chọn món và mời về giỏ, không tính tiền cả giỏ', async () => {
    pick([]);
    const c = await mount(THREE);
    expect(c.querySelector('[data-testid="guest-checkout"]')).toBeNull();
    expect(c.textContent).toContain('Chọn ít nhất một sản phẩm để thanh toán.');
    expect(c.querySelector('a[href="/gio-hang"]')).not.toBeNull();
    expect(m.early).not.toHaveBeenCalled();
  });

  const LOST = 'Có thể bạn đã bỏ món đó ở nơi khác';
  it.each([['cả giỏ', null], ['đúng món đó', ['ng']]])('chọn %s mà chỉ còn món hết hàng (đặt xong rồi Back): nói hết hàng, không nói khách đã bỏ món', async (_n, chosen) => {
    pick(chosen);
    const c = await mount([{ ...THREE[1]!, stock: 0 }]);
    expect(c.querySelector('[data-testid="guest-checkout"]')).toBeNull();
    expect(c.textContent).toContain('1 sản phẩm đã hết hàng, được giữ lại trong giỏ.');
    expect(c.textContent).not.toContain(LOST);
    expect(c.querySelector('a[href="/gio-hang"]')).not.toBeNull();
  });

  it('còn món hết hàng lẫn món đã gỡ: nói đủ hai lý do', async () => {
    pick(null);
    const c = await mount([{ ...THREE[0]!, stock: 0 }, { ...THREE[1]!, stock: 0 }, THREE[2]!], ['ls']);
    expect(c.textContent).toContain('2 sản phẩm đã hết hàng, được giữ lại trong giỏ.');
    expect(c.textContent).toContain('Sản phẩm đã ngừng bán');
    expect(c.textContent).not.toContain(LOST);
  });

  it('món đã chọn không còn trong giỏ: mời về giỏ, không tính tiền món khác', async () => {
    pick(['da-xoa']);
    const c = await mount(THREE);
    expect(c.querySelector('[data-testid="guest-checkout"]')).toBeNull();
    expect(c.querySelector('a[href="/gio-hang"]')).not.toBeNull();
    expect(m.early).not.toHaveBeenCalled();
  });
});

describe('GuestCheckout: giỏ có hàng Tubu và hàng Chợ Deli', () => {
  it('báo "2 kiện giao riêng"; món Tubu đang gập nằm dưới tên Tubu Tree, không nằm dưới tên Chợ Deli', async () => {
    const c = await mount([...THREE, GA]);
    expect(top(c).querySelector('[data-testid="parcel-summary"]')?.textContent).toBe('2 kiện giao riêng');
    const [first, second] = Array.from(top(c).querySelectorAll('section'));
    expect(first!.textContent).toContain('Tubu Tree');
    expect(first!.textContent).toContain('và 2 món nữa330.000đ');
    expect(second!.textContent).toContain('Chợ Deli');
    expect(second!.textContent).toContain('Gà ta');
    expect(second!.textContent).not.toContain('món nữa');
    expect(toggles(c)).toHaveLength(1);
    click(toggles(c)[0]!);
    expect(first!.textContent).toContain('Lau sàn');
    expect(toggles(c)[0]!.textContent).toBe('Thu gọn');
  });

  it('khung Đơn hàng ở máy tính: nhiều kiện thì hiện đủ món của mọi kiện và cũng báo số kiện', async () => {
    const many = Array.from({ length: 6 }, (_, i): Item => ({ id: `t${i}`, name: `Món Tubu ${i}`, price: 10_000, qty: 1 }));
    const c = await mount([...many, GA]);
    const list = c.querySelector('[aria-label="Sản phẩm trong đơn"]')!;
    expect(list.textContent).toContain('Chợ Deli');
    expect(list.textContent).toContain('Gà ta');
    expect(list.querySelector('button')).toBeNull();
    expect(c.querySelector('[data-testid="guest-parcel-summary"]')?.textContent).toBe('2 kiện giao riêng');
  });

  it('giỏ toàn hàng Tubu: không báo tách đơn', async () => {
    const c = await mount(THREE);
    expect(c.querySelector('[data-testid="parcel-summary"]')).toBeNull();
    expect(c.querySelector('[data-testid="guest-parcel-summary"]')).toBeNull();
  });
});
