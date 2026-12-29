// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseGeo, click, flush, render, typeInto, type Rendered } from '@/test-utils/dom';

// Mở thanh toán là thấy món đang mua và tạm tính trước biểu mẫu; lời mời đăng nhập đứng sau biểu mẫu. Tiền gửi đi vẫn là số của máy chủ.

type Row = { id: string; name: string; price: number; qty: number; fulfiller?: { kind: string; storefrontId: string | null; name: string } };
const m = vi.hoisted(() => ({ rows: [] as unknown[], settled: true, quote: vi.fn(), early: vi.fn(), place: vi.fn() }));
vi.mock('@/lib/meta-track', () => ({ trackMeta: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/thanh-toan' }));
vi.mock('@/lib/geo-client', () => ({
  getProvinces: async () => [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }],
  getCommunes: async () => [{ code: '84_VN79_001', name: 'Bến Nghé' }],
}));
vi.mock('@/lib/use-flash-sales', () => ({ useRunningFlash: () => ({ flash: [], now: 0 }) }));
vi.mock('@/lib/guest-cart/use-guest-cart', () => ({
  useGuestCartLines: () => (m.rows as Row[]).map((r) => ({ variationId: r.id, slug: r.id, quantity: r.qty, addedAt: 1 })),
}));
vi.mock('@/lib/guest-cart/products', () => ({ useGuestCartProducts: () => new Map() }));
vi.mock('@/lib/guest-cart/view', () => ({
  guestCartView: () => {
    const rows = (m.rows as Row[]).map((r) => ({
      variationId: r.id, slug: r.id, quantity: r.qty, sku: r.id, state: m.settled ? 'ok' : 'loading', productName: r.name, variationName: '', thumbnail: `/${r.id}.jpg`,
      unitPrice: r.price, compareAt: null, isFlash: false, total: r.price * r.qty, stock: 9, maxQty: 9, tubu: true, blockedText: null, fulfiller: r.fulfiller,
    }));
    return { rows, subtotal: m.settled ? rows.reduce((s, r) => s + r.total, 0) : 0, tubuSubtotal: 0, hasMerchant: false, settled: m.settled };
  },
}));
vi.mock('@/lib/guest-checkout/min-fill', () => ({ waitMinFill: async () => undefined }));
vi.mock('@/lib/guest-checkout/api', () => ({
  guestQuote: (...a: unknown[]) => m.quote(...a),
  guestEarlyQuote: (...a: unknown[]) => m.early(...a),
  guestPlaceOrder: (...a: unknown[]) => m.place(...a),
}));

import { GuestCheckout } from './guest-checkout';

beforeAll(async () => {
  await import('@/components/address-location-sheet');
});

const ONE: Row[] = [{ id: 'nrc', name: 'Nước rửa chén bồ hòn', price: 89_000, qty: 2 }];
const THREE: Row[] = [...ONE, { id: 'ng', name: 'Nước giặt', price: 120_000, qty: 1 }, { id: 'ls', name: 'Lau sàn', price: 70_000, qty: 3 }];
const LOGIN = '[data-testid="guest-login-link"]';

let mounted: Rendered[] = [];
const mount = async (rows: Row[], settled = true) => {
  m.rows = rows;
  m.settled = settled;
  const r = render(<GuestCheckout welcomeAmount={30_000} />);
  mounted.push(r);
  await flush(4);
  return r.container;
};
const settle = async () => {
  await new Promise((r) => setTimeout(r, 700));
  await flush(6);
};
const top = (c: HTMLElement) => {
  const el = c.querySelector<HTMLElement>('[data-testid="guest-top-items"]');
  if (!el) throw new Error('không thấy khối món ở đầu trang');
  return el;
};
const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
const field = (c: HTMLElement, label: string) =>
  document.getElementById(Array.from(c.querySelectorAll('label')).find((x) => x.textContent?.trim() === label)!.htmlFor) as HTMLInputElement;
const toggle = (c: HTMLElement) => top(c).querySelector<HTMLButtonElement>('button[aria-expanded]');

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  m.early.mockReset().mockRejectedValue(new Error('x'));
  m.quote.mockReset();
  m.place.mockReset().mockImplementation(() => new Promise(() => undefined));
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
});

describe('GuestCheckout: đầu trang thấy món và tiền', () => {
  it('một món: ảnh, tên, số lượng, tạm tính đứng trước ô đầu tiên của biểu mẫu; không có dòng gập', async () => {
    const c = await mount(ONE);
    expect(before(top(c), field(c, 'Họ tên người nhận'))).toBe(true);
    expect(top(c).querySelector('img')).not.toBeNull();
    expect(top(c).textContent).toContain('Nước rửa chén bồ hòn');
    expect(top(c).textContent).toContain('89.000đ × 2');
    expect(top(c).textContent).toContain('Tạm tính178.000đ');
    expect(toggle(c)).toBeNull();
  });

  it('lời mời đăng nhập đứng sau cách trả tiền, chỉ có một', async () => {
    const c = await mount(ONE);
    expect(c.querySelectorAll(LOGIN)).toHaveLength(1);
    expect(before(c.querySelector('[role="radiogroup"]')!, c.querySelector(LOGIN)!)).toBe(true);
  });

  it('nhiều món: hiện một món và dòng "và 2 món nữa" kèm tiền phần ẩn; bấm thì mở đủ, bấm lại thì gọn', async () => {
    const c = await mount(THREE);
    expect(top(c).textContent).toContain('Nước rửa chén bồ hòn');
    expect(top(c).textContent).not.toContain('Nước giặt');
    expect(toggle(c)!.textContent).toBe('và 2 món nữa330.000đ');
    expect(top(c).textContent).toContain('Tạm tính508.000đ');
    click(toggle(c)!);
    expect(top(c).textContent).toContain('Nước giặt');
    expect(top(c).textContent).toContain('Lau sàn');
    expect(toggle(c)!.textContent).toBe('Thu gọn');
    click(toggle(c)!);
    expect(top(c).textContent).not.toContain('Lau sàn');
  });

  it('danh sách món không lặp ở cuối trang: khung Đơn hàng chỉ liệt kê món từ khổ máy tính', async () => {
    const c = await mount(ONE);
    expect(c.querySelectorAll('img')).toHaveLength(1);
    expect(top(c).querySelector('img')).not.toBeNull();
    expect(c.querySelector('[aria-label="Sản phẩm trong đơn"]')!.closest('.max-lg\\:hidden')).not.toBeNull();
  });

  it('giá chưa tải xong: giữ chỗ, không ghi "Tạm tính 0đ" ở đầu trang', async () => {
    const c = await mount(ONE, false);
    expect(top(c).textContent).not.toContain('0đ');
  });

  it('giỏ hoa và hàng Tubu: khối đầu trang giống hệt trước và sau báo giá, để ô khách đang gõ không bị đẩy đi', async () => {
    const tubu = { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' };
    const flower = { kind: 'MERCHANT', storefrontId: 's9', name: 'La Vie Est Belle' };
    const rows: Row[] = [
      { id: 'lveb-bo-hong', name: 'Bó hồng', price: 350_000, qty: 1, fulfiller: { ...flower, storefrontId: flower.name } },
      { id: 'nrc', name: 'Nước rửa chén bồ hòn', price: 89_000, qty: 1, fulfiller: tubu },
    ];
    m.quote.mockResolvedValue({
      flashNotice: false, blockedPaymentMethods: {}, codMax: 900_000, subtotal: 439_000, discount: 0, comboDiscount: 0, shippingFee: 30_000, total: 469_000,
      items: rows.map((r) => ({
        id: `q-${r.id}`, variationId: r.id, productName: r.name, variationName: '', slug: r.id, thumbnail: `/${r.id}.jpg`, unitPrice: r.price, quantity: 1, total: r.price,
        ...(r.id === 'lveb-bo-hong' ? { flowerLine: true } : {}),
      })),
      shipments: [{ itemIds: ['q-nrc'], fulfiller: tubu, shippingFee: 30_000 }, { itemIds: ['q-lveb-bo-hong'], fulfiller: flower, shippingFee: 0 }],
    });
    const c = await mount(rows);
    const early = top(c).textContent;
    expect(top(c).querySelectorAll('[data-testid="parcel-head"]')).toHaveLength(2);
    typeInto(field(c, 'Họ tên người nhận'), 'An');
    typeInto(field(c, 'Số điện thoại'), '0901234567');
    chooseGeo(c, 'Tỉnh/Thành phố', '84_VN79');
    await flush(4);
    chooseGeo(c, 'Phường/Xã', '84_VN79_001');
    typeInto(field(c, 'Số nhà, tên đường'), '1');
    await settle();
    expect(m.quote).toHaveBeenCalled();
    expect(top(c).textContent).toBe(early);
  });

  it('sau khi có báo giá: kiện đang gập vẫn còn tên nơi giao; đơn gửi đi đủ dòng, đúng tổng của máy chủ', async () => {
    const tubu = { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' };
    const deli = { kind: 'MERCHANT', storefrontId: 's1', name: 'Chợ Deli' };
    const items = THREE.map((r, i) => ({
      id: `q-${r.id}`, variationId: r.id, productName: r.name, variationName: '', slug: r.id, thumbnail: null, unitPrice: r.price, quantity: r.qty, total: r.price * r.qty,
      fulfiller: i === 2 ? deli : tubu,
    }));
    m.quote.mockResolvedValue({
      flashNotice: false, blockedPaymentMethods: {}, codMax: 900_000, subtotal: 508_000, discount: 0, comboDiscount: 0, shippingFee: 30_000, total: 538_000, items,
      shipments: [{ itemIds: ['q-nrc', 'q-ng'], fulfiller: tubu, shippingFee: 0 }, { itemIds: ['q-ls'], fulfiller: deli, shippingFee: 30_000 }],
    });
    const c = await mount(THREE);
    typeInto(field(c, 'Họ tên người nhận'), 'An');
    typeInto(field(c, 'Số điện thoại'), '0901234567');
    chooseGeo(c, 'Tỉnh/Thành phố', '84_VN79');
    await flush(4);
    chooseGeo(c, 'Phường/Xã', '84_VN79_001');
    typeInto(field(c, 'Số nhà, tên đường'), '1 Lê Lợi');
    await settle();
    click(document.querySelector('[data-testid="guest-place-order"]')!);
    await flush(4);
    const body = m.place.mock.calls[0]![0] as { lines: unknown; expectedTotal: number };
    expect(body.lines).toEqual(THREE.map((r) => ({ variationId: r.id, quantity: r.qty })));
    expect(body.expectedTotal).toBe(538_000);
    expect(top(c).querySelectorAll('[data-testid="parcel-head"]')).toHaveLength(2);
    // Mỗi kiện hiện món đầu của nó; món gập nằm trong đúng kiện.
    expect(top(c).textContent).toContain('Lau sàn');
    expect(top(c).textContent).not.toContain('Nước giặt');
    expect(top(c).textContent).toContain('Tạm tính508.000đ');
  });
});
