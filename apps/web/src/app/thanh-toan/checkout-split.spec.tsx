// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

const ADDR = {
  id: 'a1', recipient: 'An', phone: '0912345678', province: 'Hà Nội', district: '', ward: 'Ba Đình', street: '1 Phố Huế',
  provinceCode: '84_VN01', districtCode: '', wardCode: '84_VN01_00004', isDefault: true,
};
const TUBU = { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' };
const SHOP = { kind: 'MERCHANT', storefrontId: 'sf1', name: 'Mật ong Linh' };
const BLOCK_REASON = 'Đơn gồm hàng do nhiều nơi giao nên chỉ thanh toán được khi nhận hàng (COD) hoặc bằng Ví Tubu.';
const QUOTE = {
  subtotal: 300000, discount: 0, pointsUsed: 0, pointsDiscount: 0, shippingFee: 55000, total: 355000, pointsEarned: 0, pointsBalance: 0, redeemablePoints: 0,
  shipments: [
    { key: 'TUBU', fulfiller: TUBU, itemIds: ['t1'], subtotal: 100000, discount: 0, shippingFee: 30000, total: 130000 },
    { key: 'MERCHANT:sf1', fulfiller: SHOP, itemIds: ['m1'], subtotal: 200000, discount: 0, shippingFee: 25000, total: 225000 },
  ],
  blockedPaymentMethods: { BANK_TRANSFER: BLOCK_REASON },
};

const TUBU_LINE = { id: 't1', variationId: 'v1', productName: 'Dầu gội', variationName: null, slug: 'dau-goi', thumbnail: null, unitPrice: 100000, quantity: 1, stock: 5, total: 100000, fulfiller: TUBU };
const SHOP_LINE = { id: 'm1', variationId: 'v2', productName: 'Mật ong rừng', variationName: null, slug: 'mat-ong', thumbnail: null, unitPrice: 200000, quantity: 1, stock: 5, total: 200000, fulfiller: SHOP };
const m = vi.hoisted(() => ({ quote: vi.fn(), placeOrder: vi.fn(), cart: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { id: 'u' }, status: 'authenticated' }) }));
vi.mock('@/lib/geo-client', () => ({ getProvinces: async () => [], getCommunes: async () => [] }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: (...args: unknown[]) => m.cart(...args),
  getMyCoupons: async () => [],
  getAddresses: async () => [ADDR],
  checkoutQuote: (...args: unknown[]) => m.quote(...args),
  placeOrder: (...args: unknown[]) => m.placeOrder(...args),
}));

import { CHECKOUT_LINES_COLLAPSED } from '@tubutree/app-core/commerce/checkout-display';
import { DesktopLines, NO_LINE_FIX } from '@/components/checkout/checkout-lines';
import CheckoutPage from './page';

import { loadCheckoutPanels } from '@/components/checkout/checkout-panels-load';

// Ô VAT, thẻ chuyển khoản, form địa chỉ và màn đặt xong tải lười (`checkout-panels-lazy`): nạp sẵn như trình duyệt đã tải lúc rảnh, để các khối dựng ngay ở lần vẽ đầu.
beforeAll(() => loadCheckoutPanels());

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CheckoutPage />);
  mounted.push(r);
  await flush(8);
  return r;
};
const radio = (r: Rendered, label: string) =>
  [...r.container.querySelectorAll('label')].find((l) => l.textContent?.includes(label))!.querySelector('input')!;

const CART = { items: [TUBU_LINE, SHOP_LINE], couponCode: null, subtotal: 300000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 2 };

beforeEach(() => {
  m.quote.mockReset().mockResolvedValue(QUOTE);
  m.placeOrder.mockReset();
  m.cart.mockReset().mockResolvedValue(CART);
});
afterEach(() => {
  mounted.forEach((x) => x.unmount());
  mounted = [];
});

describe('/thanh-toan — tách đơn theo nơi giao (D4)', () => {
  it('tóm tắt chia theo nơi giao kèm phí giao từng kiện; đầu kiện ghi tên nơi giao, "2 kiện giao riêng" cạnh "Sản phẩm (n)" thay câu giải thích tách đơn', async () => {
    const r = await mount();
    const region = r.container.querySelector('[aria-label="Sản phẩm trong đơn"]')!;
    const heads = Array.from(region.querySelectorAll('[data-testid="parcel-head"]')).map((h) => h.textContent);
    expect(heads).toEqual([expect.stringContaining('Tubu Tree'), expect.stringContaining('Mật ong Linh')]);
    expect(region.textContent).not.toContain('Tubu Tree giao');
    expect(region.textContent).not.toContain('Mật ong Linh giao');
    expect(region.textContent).toMatch(/Phí vận chuyển\s*30\.000/);
    expect(region.textContent).toMatch(/Phí vận chuyển\s*25\.000/);
    const summary = r.container.querySelector('[data-testid="parcel-summary"]')!;
    expect(summary.textContent).toBe('2 kiện giao riêng');
    expect(summary.parentElement!.textContent).toMatch(/Sản phẩm \(\d+\)/);
    expect(r.container.textContent).not.toContain('sẽ thành 2 đơn riêng');
  });

  it('kiện lẫn hàng tươi và món đặt trước: dòng đặt trước nói "báo ngày sau" ở cả danh sách máy tính và điện thoại', async () => {
    const fresh = { ...SHOP_LINE, id: 'm1', productName: 'Rau muống', foodLine: true };
    const pre = { ...SHOP_LINE, id: 'm2', variationId: 'v3', productName: 'Bánh phở', foodLine: true, preorderLine: true };
    m.cart.mockResolvedValue({ ...CART, items: [fresh, pre], subtotal: 400000, itemCount: 2 });
    m.quote.mockResolvedValue({ ...QUOTE, subtotal: 400000, shippingFee: 25000, total: 425000, shipments: [{ ...QUOTE.shipments[1]!, itemIds: ['m1', 'm2'], subtotal: 400000, total: 425000 }] });
    const r = await mount();
    const notes = Array.from(r.container.querySelectorAll('[data-testid="parcel-line-note"]'));
    expect(notes.map((n) => n.textContent)).toEqual(['Đặt trước · báo ngày sau', 'Đặt trước · báo ngày sau']);
    for (const n of notes) expect(n.parentElement!.textContent).toContain('Bánh phở');
    expect(r.container.textContent).not.toContain('Mai giao');
  });

  it('danh sách máy tính đang gập (chưa có báo giá): món hàng tươi bị gập vẫn tính, đầu kiện không nói như thể cả kiện là món đặt trước', () => {
    const at = (n: number, preorderLine: boolean) => ({ ...SHOP_LINE, id: `g${n}`, productName: `Món ${n}`, foodLine: true, ...(preorderLine ? { preorderLine } : {}) });
    const items = [...Array.from({ length: CHECKOUT_LINES_COLLAPSED }, (_, n) => at(n, true)), at(99, false)];
    const r = render(<DesktopLines items={items as never} shipments={null} fix={NO_LINE_FIX} />);
    mounted.push(r);
    expect(r.container.querySelectorAll('[data-testid="checkout-line"]')).toHaveLength(CHECKOUT_LINES_COLLAPSED);
    expect(r.container.querySelector('[data-testid="parcel-head"]')!.textContent).toBe('Mật ong LinhChỉ TP.HCM');
    expect(r.container.querySelectorAll('[data-testid="parcel-line-note"]')).toHaveLength(CHECKOUT_LINES_COLLAPSED);
  });

  it('R5-CHECKOUT-4: giỏ chỉ hàng gian hàng tự giao (một kiện) → đầu kiện nói gian hàng nào giao, không có "1 kiện giao riêng" và không nói "1 nơi giao… 1 đơn riêng"', async () => {
    m.cart.mockResolvedValue({ ...CART, items: [SHOP_LINE], subtotal: 200000, itemCount: 1 });
    m.quote.mockResolvedValue({ ...QUOTE, subtotal: 200000, shippingFee: 25000, total: 225000, shipments: [QUOTE.shipments[1]] });
    const r = await mount();
    const region = r.container.querySelector('[aria-label="Sản phẩm trong đơn"]')!;
    expect(region.querySelector('[data-testid="parcel-head"]')!.textContent).toContain('Mật ong Linh');
    expect(region.textContent).toContain('Mật ong rừng');
    expect(r.container.querySelector('[data-testid="parcel-summary"]')).toBeNull();
    expect(r.container.textContent).not.toContain('Đơn này do Mật ong Linh giao');
    expect(r.container.textContent).not.toContain('nơi giao nên sẽ thành');
  });

  it('R5-CHECKOUT-6: giỏ đổi ở tab khác sang hàng gian hàng tự giao, máy chủ từ chối cách thanh toán (PAYMENT_METHOD_NOT_ALLOWED) → tải lại cả giỏ, kiện mới có đủ món', async () => {
    const { ApiError } = await import('@/lib/client-api');
    let changed = false;
    m.cart.mockImplementation(async () => (changed ? { ...CART, items: [SHOP_LINE], subtotal: 200000, itemCount: 1 } : { ...CART, items: [TUBU_LINE], subtotal: 100000, itemCount: 1 }));
    m.quote.mockImplementation(async () =>
      changed
        ? { ...QUOTE, subtotal: 200000, shippingFee: 25000, total: 225000, shipments: [QUOTE.shipments[1]] }
        : { ...QUOTE, subtotal: 100000, shippingFee: 30000, total: 130000, shipments: [QUOTE.shipments[0]], blockedPaymentMethods: {} },
    );
    m.placeOrder.mockRejectedValueOnce(new ApiError(BLOCK_REASON, 400, 'PAYMENT_METHOD_NOT_ALLOWED'));
    const r = await mount();
    click(radio(r, 'Chuyển khoản ngân hàng'));
    await flush(2);
    expect(radio(r, 'Chuyển khoản ngân hàng').checked).toBe(true);

    changed = true;
    click([...r.container.querySelectorAll('button')].find((b) => /^Đặt hàng/.test(b.textContent ?? ''))!);
    await flush(10);
    expect(m.placeOrder.mock.calls[0]![0]).toMatchObject({ paymentMethod: 'BANK_TRANSFER' });
    const region = r.container.querySelector('[aria-label="Sản phẩm trong đơn"]')!;
    expect(region.querySelector('[data-testid="parcel-head"]')!.textContent).toContain('Mật ong Linh');
    expect(region.textContent).toContain('Mật ong rừng');
    expect(region.textContent).not.toContain('Dầu gội');
  });

  it('R2-MERCHANT-8: giỏ tách kiện không bị khung cuộn cao cố định giấu kiện thứ ba', async () => {
    const r = await mount();
    const region = r.container.querySelector<HTMLElement>('[aria-label="Sản phẩm trong đơn"]')!;
    expect(region.className).not.toContain('max-h-');
    expect(region.className).not.toContain('overflow-auto');
    expect(region.hasAttribute('tabindex')).toBe(false);
  });

  it('chuyển khoản bị khoá kèm lý do từ BE; đặt hàng gửi COD', async () => {
    m.placeOrder.mockReturnValue(new Promise(() => undefined));
    const r = await mount();
    const bank = radio(r, 'Chuyển khoản ngân hàng');
    expect(bank.disabled).toBe(true);
    expect(r.container.querySelector(`#${bank.getAttribute('aria-describedby')}`)!.textContent).toBe(BLOCK_REASON);
    click([...r.container.querySelectorAll('button')].find((b) => /^Đặt hàng/.test(b.textContent ?? ''))!);
    await flush(4);
    expect(m.placeOrder.mock.calls[0]![0]).toMatchObject({ paymentMethod: 'COD' });
  });

  it('đặt xong: liệt kê từng đơn con với nơi giao, tổng và liên kết chi tiết', async () => {
    m.placeOrder.mockResolvedValue({
      code: 'TB1', status: 'CONFIRMED', subtotal: 100000, discount: 0, shippingFee: 30000, total: 130000, paymentMethod: 'COD', createdAt: '2026-10-14T00:00:00Z', items: [],
      splitOrders: [
        { id: 'o1', code: 'TB1', total: 130000, status: 'CONFIRMED', fulfiller: 'TUBU', fulfillerName: 'Tubu Tree' },
        { id: 'o2', code: 'TB2', total: 225000, status: 'CONFIRMED', fulfiller: 'MERCHANT', fulfillerName: 'Mật ong Linh' },
      ],
    });
    const r = await mount();
    click([...r.container.querySelectorAll('button')].find((b) => /^Đặt hàng/.test(b.textContent ?? ''))!);
    await flush(8);
    const items = [...r.container.querySelectorAll('[data-testid="order-success-desktop"] ul > li')].map((li) => li.textContent);
    expect(items).toEqual([expect.stringContaining('TB1 · Tubu Tree giao'), expect.stringContaining('TB2 · Mật ong Linh giao')]);
    expect(items[1]).toContain('225.000');
    expect(r.container.querySelector('a[href*="TB2"]')).not.toBeNull();
  });
});
