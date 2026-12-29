// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { unnamedControls } from '@/test-utils/a11y';

// Chép ý nghĩa reorder-sheet.spec của Mini App: chọn dòng + số lượng, dòng hết hàng khoá, tổng tạm tính, lỗi giữ lựa chọn, chạm đúp một request.
const mocks = vi.hoisted(() => ({ post: vi.fn(), push: vi.fn(), getCart: vi.fn(), phase: 'guest' }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { post: mocks.post } }));
vi.mock('@/lib/cart-key', () => ({ cartStorefrontSlug: () => null, useCartKey: () => ['cart', null] }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/shop-client')>()), getCart: mocks.getCart }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));

import { ReorderSheet } from './reorder-sheet';
import { itemReorderTarget, lineFromOrderItem, orderReorderTarget, type ReorderLine, type ReorderTarget } from './reorder-types';
import type { OrderItemView, PurchasedItem } from '@tubutree/app-core/api/orders';

const CART = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 199000, itemCount: 2 };
const line = (key: string, name: string, over: Partial<ReorderLine> = {}): ReorderLine => ({
  key, variationId: `v-${key}`, productName: name, variationName: 'Chanh', thumbnail: null, unitPrice: 50000,
  defaultQuantity: 2, maxQuantity: 5, available: true, notices: [], ...over,
});
const ORDER: ReorderTarget = {
  kind: 'order',
  orderCode: 'TUBU1',
  lines: [line('a', 'Nước rửa chén'), line('b', 'Xà phòng', { available: false, maxQuantity: 0, notices: [{ kind: 'out', tone: 'danger', text: 'Tạm hết hàng' }] })],
};
const ITEM: ReorderTarget = { kind: 'item', line: line('a', 'Nước rửa chén', { defaultQuantity: 1 }) };
const ITEM_B: ReorderTarget = { kind: 'item', line: line('d', 'Dầu gội', { defaultQuantity: 1 }) };

let mounted: Rendered | null = null;
const mount = (props: { target: ReorderTarget | null; onClose?: () => void; navigateToCart?: boolean; source?: 'notification' }) => {
  mounted = render(<ReorderSheet target={props.target} source={props.source} onClose={props.onClose ?? (() => undefined)} navigateToCart={props.navigateToCart} />);
  return document.body;
};
const cta = () => Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => /^Thêm vào giỏ \(\d+\)$/.test(b.textContent ?? ''))!;
const plus = () => document.querySelector<HTMLButtonElement>('button[aria-label^="Tăng số lượng"]')!;
const checkbox = (name: string) => document.querySelector<HTMLInputElement>(`input[type="checkbox"][aria-label="Chọn ${name}"]`)!;

beforeEach(() => {
  mocks.post.mockReset().mockResolvedValue({ ...CART, cart: CART, results: [{ orderItemId: 'a', status: 'added', addedQuantity: 2 }] });
  mocks.push.mockReset();
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

const item = (id: string, productName: string, over: Partial<OrderItemView> = {}): OrderItemView => ({
  id, variationId: `v-${id}`, productName, productSlug: id, variationName: '', unitPrice: 60000, quantity: 1, total: 60000, backorderedQty: 0,
  stock: 50, available: true, discontinued: false, currentPrice: 60000, flashActive: false, ...over,
});
const noticesByRow = () =>
  Array.from(document.querySelectorAll('[data-testid="reorder-line"]')).map((row) => Array.from(row.querySelectorAll('[data-notice]')).map((n) => n.textContent));
const skippedNote = () => document.querySelector('[data-testid="reorder-skipped-note"]')?.textContent ?? null;

describe('ReorderSheet: phân loại đặt bằng tên món', () => {
  it('dòng không ghi lại tên món', () => {
    mount({ target: { kind: 'item', line: line('a', 'Hoa ly trắng', { variationName: 'Hoa ly trắng' }) } });
    expect(document.querySelector('[data-testid="reorder-line"]')!.textContent!.split('Hoa ly trắng')).toHaveLength(2);
  });
});

describe('ReorderSheet: câu báo từng món của đơn cũ', () => {
  it('hết hàng, ngừng bán, đã giảm số lượng, giá tăng: mỗi dòng nói rõ; đầu sheet nêu số món không thêm được', () => {
    mount({
      target: orderReorderTarget({
        code: 'TUBU2',
        items: [
          item('i1', 'Trà xanh', { stock: 0, available: false }),
          item('i2', 'Mật ong', { stock: 3, available: false, discontinued: true }),
          item('i3', 'Nước rửa chén', { quantity: 5, stock: 2, currentPrice: 65000 }),
          item('i4', 'Xà phòng', { currentPrice: 50000 }),
        ],
      }),
    });
    expect(skippedNote()).toBe('2 món hết hàng hoặc ngừng bán sẽ không được thêm vào giỏ.');
    expect(noticesByRow()).toEqual([
      ['Tạm hết hàng'],
      ['Ngừng bán'],
      ['Không đủ 5 như đơn trước, đã giảm số lượng', 'Giá tăng so với đơn trước (60.000đ)'],
      ['Giá giảm so với đơn trước (60.000đ)'],
    ]);
    expect(document.querySelector('[data-notice="priceUp"]')?.className).toContain('text-warning-fg');
    expect(document.querySelector('[data-notice="priceDown"]')?.className).toContain('text-success-fg');
    expect(document.querySelector('[data-notice="out"]')?.className).toContain('text-danger-fg');
    expect(cta().textContent).toBe('Thêm vào giỏ (3)');
  });

  it('cả đơn không còn món nào bán được: câu đầu sheet riêng, CTA (0) bị khoá', () => {
    mount({ target: orderReorderTarget({ code: 'TUBU3', items: [item('i1', 'Trà xanh', { stock: 0, available: false }), item('i2', 'Mật ong', { available: false, discontinued: true })] }) });
    expect(skippedNote()).toBe('Các món trong đơn này đều đã hết hàng hoặc ngừng bán.');
    expect(cta().textContent).toBe('Thêm vào giỏ (0)');
    expect(cta().disabled).toBe(true);
  });

  it('mọi món còn bán, giá như cũ: không có câu báo nào', () => {
    mount({ target: orderReorderTarget({ code: 'TUBU4', items: [item('i1', 'Trà xanh')] }) });
    expect(skippedNote()).toBeNull();
    expect(document.querySelector('[data-notice]')).toBeNull();
  });
});

describe('ReorderSheet', () => {
  it('target=null → không hiện gì', () => {
    mount({ target: null });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('khung hình đầu đã có dòng được chọn và CTA đúng số lượng; dòng hết hàng mờ, khoá, không tính vào CTA; tạm tính theo dòng chọn', () => {
    mount({ target: ORDER });
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Từ đơn TUBU1');
    expect(cta().textContent).toBe('Thêm vào giỏ (2)');
    expect(checkbox('Nước rửa chén').checked).toBe(true);
    expect(checkbox('Xà phòng').checked).toBe(false);
    expect(checkbox('Xà phòng').disabled).toBe(true);
    expect(document.body.textContent).toContain('Tạm hết hàng');
    expect(document.querySelector('[data-sheet-footer]')?.textContent).toContain('100.000đ');
    expect(document.querySelector('[data-sheet-footer]')?.textContent).toContain('Giá theo hiện tại, xem chính xác ở giỏ hàng.');
  });

  it('bỏ chọn hết → CTA "(0)" bị vô hiệu', () => {
    mount({ target: ORDER });
    click(checkbox('Nước rửa chén'));
    expect(cta().textContent).toBe('Thêm vào giỏ (0)');
    expect(cta().disabled).toBe(true);
  });

  it('+ số lượng cập nhật CTA; gửi đúng dòng khả dụng; thành công → đóng sheet và sang giỏ', async () => {
    const onClose = vi.fn();
    mount({ target: ORDER, onClose, navigateToCart: true });
    click(plus());
    expect(cta().textContent).toBe('Thêm vào giỏ (3)');
    click(cta());
    await flush(6);
    expect(mocks.post).toHaveBeenCalledWith('/orders/TUBU1/repurchase', { items: [{ orderItemId: 'a', quantity: 3 }], addSource: 'repurchase' }, { headers: { 'Idempotency-Key': expect.any(String) } });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('lỗi mạng → KHÔNG đóng, giữ nguyên lựa chọn, báo lỗi để bấm lại', async () => {
    mocks.post.mockRejectedValueOnce(new Error('Mất kết nối'));
    const onClose = vi.fn();
    mount({ target: ORDER, onClose });
    click(plus());
    click(cta());
    await flush(6);
    expect(onClose).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Mất kết nối');
    expect(cta().textContent).toBe('Thêm vào giỏ (3)');
    expect(checkbox('Nước rửa chén').checked).toBe(true);
  });

  it('có dòng không thêm được → ở lại, nêu lý do và có lối "Xem giỏ"; không thêm được món nào → báo, không đóng', async () => {
    mocks.post.mockResolvedValueOnce({
      ...CART,
      cart: CART,
      results: [{ orderItemId: 'a', status: 'partial', reason: 'EXCEEDS_STOCK', addedQuantity: 1 }],
    });
    const onClose = vi.fn();
    mount({ target: ORDER, onClose, navigateToCart: true });
    click(cta());
    await flush(6);
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    const status = document.querySelector('[role="status"]')!;
    expect(status.textContent).toContain('Chưa thêm đủ');
    expect(status.textContent).toContain('Nước rửa chén (chỉ thêm được 1)');
    expect(status.querySelector('a[href="/gio-hang"]')?.textContent).toBe('Xem giỏ');
  });

  it('thêm đủ nhưng giá đã đổi → ở lại, nêu giá cũ → giá mới và có lối "Xem giỏ"; không đóng, không tự sang giỏ', async () => {
    mocks.post.mockResolvedValueOnce({
      ...CART,
      cart: CART,
      results: [{ orderItemId: 'a', status: 'added', addedQuantity: 2, priceChange: { from: 50000, to: 60000 } }],
    });
    const onClose = vi.fn();
    mount({ target: ORDER, onClose, navigateToCart: true });
    click(cta());
    await flush(6);
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
    const status = document.querySelector('[role="status"]')!;
    expect(status.textContent).toContain('Giá đã đổi');
    expect(status.textContent).toContain('Nước rửa chén');
    expect(status.querySelector('a[href="/gio-hang"]')?.textContent).toBe('Xem giỏ');
  });

  it('đã thêm một phần rồi: CTA khoá, chạm lần hai không gửi lại (khỏi nhân đôi số lượng dòng đã thêm)', async () => {
    mocks.post.mockResolvedValueOnce({
      ...CART,
      cart: CART,
      results: [{ orderItemId: 'a', status: 'partial', reason: 'EXCEEDS_STOCK', addedQuantity: 1 }],
    });
    mount({ target: ORDER });
    click(cta());
    await flush(6);
    expect(cta().disabled).toBe(true);
    click(cta());
    await flush(4);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it('không thêm được món nào (addedUnits = 0) → vẫn cho thử lại', async () => {
    mocks.post.mockResolvedValueOnce({
      ...CART,
      cart: CART,
      results: [{ orderItemId: 'a', status: 'out_of_stock', reason: 'OUT_OF_STOCK', addedQuantity: 0 }],
    });
    mount({ target: ORDER });
    click(cta());
    await flush(6);
    expect(cta().disabled).toBe(false);
  });

  it('chạm đúp CTA → chỉ MỘT request', async () => {
    let release: (v: unknown) => void = () => undefined;
    mocks.post.mockReturnValue(new Promise((r) => (release = r)));
    mount({ target: ITEM });
    act(() => {
      cta().click();
      cta().click();
    });
    await act(async () => {
      release({ ...CART });
    });
    await flush(4);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith('/cart/items', { variationId: 'v-a', quantity: 1, addSource: 'repurchase' }, { headers: { 'Idempotency-Key': expect.any(String) } });
  });

  it('đổi target khi đang mở: lựa chọn của target mới có ngay, không lấy của target cũ', async () => {
    function Host() {
      const [t, setT] = useState<ReorderTarget | null>(ORDER);
      return (
        <>
          <button type="button" data-testid="swap" onClick={() => setT(ITEM_B)}>swap</button>
          <ReorderSheet target={t} onClose={() => setT(null)} />
        </>
      );
    }
    mounted = render(<Host />);
    await flush();
    click(mounted.container.querySelector('[data-testid="swap"]'));
    await flush();
    expect(cta().textContent).toBe('Thêm vào giỏ (1)');
    expect(document.body.textContent).toContain('Dầu gội');
    expect(document.body.textContent).not.toContain('Nước rửa chén');
  });

  it('mở từ thông báo nhắc (source=notification): thêm một sản phẩm gửi addSource reorder_notification', async () => {
    mount({ target: ITEM, source: 'notification' });
    await act(async () => {
      cta().click();
    });
    await flush(4);
    expect(mocks.post).toHaveBeenCalledWith('/cart/items', { variationId: 'v-a', quantity: 1, addSource: 'reorder_notification' }, { headers: { 'Idempotency-Key': expect.any(String) } });
  });

  it('mọi điều khiển có tên truy cập', () => {
    mount({ target: ORDER });
    expect(unnamedControls(document.body)).toEqual([]);
  });
});

describe('ReorderSheet — truy cập (A11Y-06/08)', () => {
  it('nút số lượng của mỗi dòng mang tên sản phẩm nên không trùng tên', () => {
    mount({ target: { kind: 'order', orderCode: 'T', lines: [line('a', 'Nước rửa chén'), line('c', 'Dầu gội')] } });
    const names = Array.from(document.querySelectorAll('button[aria-label$="Nước rửa chén"], button[aria-label$="Dầu gội"]')).map((b) => b.getAttribute('aria-label'));
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBeGreaterThanOrEqual(4);
  });

  it('dòng hết hàng chỉ mờ ảnh, chữ không bị opacity (đủ tương phản)', () => {
    mount({ target: ORDER });
    const rows = document.querySelectorAll<HTMLElement>('[data-testid="reorder-line"]');
    expect(rows[1]!.className).not.toContain('opacity');
    expect(rows[1]!.querySelector('.opacity-50')).not.toBeNull();
    expect(rows[1]!.querySelector('.opacity-50')!.textContent).toBe('');
  });
});

// Giá trên sheet phải là giá giỏ sẽ tính: Giờ vàng còn suất của chính khách → giá Giờ vàng cho cả dòng khi số lượng không vượt suất,
// vượt thì cả dòng giá đang bán (cùng luật priceFlashLine ở API). Bộ chọn số lượng không lộ tồn trên 20.
describe('ReorderSheet: giá hiệu lực khớp giỏ và trần tồn', () => {
  const row = () => document.querySelector<HTMLElement>('[data-testid="reorder-line"]')!;
  const priceOf = () => row().querySelector('p.font-bold')?.textContent;
  const noticesOf = () => Array.from(row().querySelectorAll('[data-notice]')).map((n) => n.textContent);
  const plusOf = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="Tăng số lượng ${name}"]`)!;
  const footer = () => document.querySelector('[data-sheet-footer]')?.textContent ?? '';

  it('còn suất Giờ vàng: dòng và tạm tính theo giá Giờ vàng; vượt số suất thì cả dòng về giá đang bán, như giỏ', () => {
    mount({ target: orderReorderTarget({ code: 'TUBU5', items: [item('i1', 'Trà xanh', { quantity: 2, flashActive: true, flashPrice: 40000, flashAllowance: 3 })] }) });
    expect(priceOf()).toBe('40.000đ');
    expect(footer()).toContain('80.000đ');
    expect(noticesOf()).toEqual(['Giá giảm so với đơn trước (60.000đ)']);
    click(plusOf('Trà xanh'));
    click(plusOf('Trà xanh'));
    expect(priceOf()).toBe('60.000đ');
    expect(footer()).toContain('240.000đ');
    expect(noticesOf()).toEqual([]);
  });

  it('khách đã dùng hết suất Giờ vàng: giá đang bán, không báo giảm giá', () => {
    mount({ target: orderReorderTarget({ code: 'TUBU6', items: [item('i1', 'Trà xanh', { flashActive: true, flashPrice: 40000, flashAllowance: 0 })] }) });
    expect(priceOf()).toBe('60.000đ');
    expect(noticesOf()).toEqual([]);
  });

  it('đơn trước mua giá Giờ vàng, nay hết suất: giá đang bán và báo tăng so với giá đã trả', () => {
    mount({ target: orderReorderTarget({ code: 'TUBU7', items: [item('i1', 'Trà xanh', { unitPrice: 40000, flashSaleItemId: 'fi1', flashActive: true, flashPrice: null, flashAllowance: null })] }) });
    expect(priceOf()).toBe('60.000đ');
    expect(noticesOf()).toEqual(['Giá tăng so với đơn trước (40.000đ)']);
  });

  it('API cũ chỉ có cờ flashActive: giữ giá đang bán và không so giá', () => {
    mount({ target: orderReorderTarget({ code: 'TUBU8', items: [item('i1', 'Trà xanh', { flashActive: true, currentPrice: 70000 })] }) });
    expect(priceOf()).toBe('70.000đ');
    expect(noticesOf()).toEqual([]);
  });

  it('Mua lại một sản phẩm đã mua: giá Giờ vàng theo số lượng chọn', () => {
    const purchased: PurchasedItem = {
      variationId: 'v9', productId: 'p9', slug: 's9', productName: 'Dầu gội', variationName: '', brand: 'Tubu', thumbnail: null, price: 60000, salePrice: null,
      stock: 50, inStock: true, timesBought: 2, lastPurchasedAt: '2026-10-01T00:00:00.000Z', flashPrice: 45000, flashAllowance: 2,
    };
    mount({ target: itemReorderTarget(purchased) });
    expect(priceOf()).toBe('45.000đ');
    click(plusOf('Dầu gội'));
    click(plusOf('Dầu gội'));
    expect(priceOf()).toBe('60.000đ');
    expect(footer()).toContain('180.000đ');
  });

  it.each([21, 99, 100_000])('tồn công khai %i (trên 20): bộ chọn không kẹp theo tồn, không nói "Chỉ còn", không in số tồn', (stock) => {
    expect(lineFromOrderItem(item('i1', 'Trà xanh', { quantity: 3, stock })).maxQuantity).toBe(99);
    mount({ target: orderReorderTarget({ code: 'TUBU9', items: [item('i1', 'Trà xanh', { quantity: 3, stock })] }) });
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/Chỉ còn|còn lại/);
    expect(text).not.toContain(String(stock));
    expect(text).not.toContain(stock.toLocaleString('vi-VN'));
    expect(plusOf('Trà xanh').disabled).toBe(false);
  });

  it.each([1, 12, 20])('tồn %i (từ 1 đến 20): trần của bộ chọn đúng bằng tồn', (stock) => {
    expect(lineFromOrderItem(item('i1', 'Trà xanh', { quantity: 1, stock })).maxQuantity).toBe(stock);
  });
});

// Giỏ gộp số lượng cùng biến thể rồi mới so với số suất Giờ vàng: sheet phải tính cả phần đã có sẵn trong giỏ, nếu không tấm Mua lại
// hiện giá Giờ vàng còn giỏ tính giá đang bán cho cả dòng.
describe('ReorderSheet: giá theo số lượng đã có trong giỏ', () => {
  const flashItem = (id = 'i1', over: Partial<OrderItemView> = {}) =>
    item(id, 'Trà xanh', { quantity: 2, flashActive: true, flashPrice: 40000, flashAllowance: 3, ...over });
  const rows = () => Array.from(document.querySelectorAll<HTMLElement>('[data-testid="reorder-line"]'));
  const priceOf = (r: HTMLElement) => r.querySelector('p.font-bold')?.textContent;
  const footer = () => document.querySelector('[data-sheet-footer]')?.textContent ?? '';

  beforeEach(() => {
    mocks.phase = 'authenticated';
    mocks.getCart.mockReset().mockResolvedValue({ ...CART, items: [] });
    mocks.post.mockReset();
  });
  afterEach(() => {
    mocks.phase = 'guest';
  });

  it('giỏ đã có 2 món cùng biến thể, thêm 2: tổng 4 vượt suất 3 → dòng và tạm tính về giá đang bán như giỏ sẽ tính', async () => {
    mocks.getCart.mockResolvedValue({ ...CART, items: [{ id: 'c1', variationId: 'v-i1', quantity: 2 }] });
    mount({ target: orderReorderTarget({ code: 'TUBU10', items: [flashItem()] }) });
    await flush();
    expect(priceOf(rows()[0]!)).toBe('60.000đ');
    expect(footer()).toContain('120.000đ');
  });

  it('giỏ chưa có món đó: vẫn giá Giờ vàng', async () => {
    mocks.getCart.mockResolvedValue({ ...CART, items: [{ id: 'c9', variationId: 'v-khac', quantity: 9 }] });
    mount({ target: orderReorderTarget({ code: 'TUBU10', items: [flashItem()] }) });
    await flush();
    expect(mocks.getCart).toHaveBeenCalled();
    expect(priceOf(rows()[0]!)).toBe('40.000đ');
    expect(footer()).toContain('80.000đ');
  });

  it('tải giỏ lỗi: giữ giá theo số lượng của sheet, không chặn khách', async () => {
    mocks.getCart.mockRejectedValue(new Error('Network Error'));
    mount({ target: orderReorderTarget({ code: 'TUBU10', items: [flashItem()] }) });
    await flush();
    expect(priceOf(rows()[0]!)).toBe('40.000đ');
    expect(cta().disabled).toBe(false);
  });

  it('chỉ tải giỏ khi sheet mở và đã đăng nhập', async () => {
    mount({ target: null });
    await flush();
    mounted?.unmount();
    mocks.phase = 'guest';
    mount({ target: orderReorderTarget({ code: 'TUBU10', items: [flashItem()] }) });
    await flush();
    expect(mocks.getCart).not.toHaveBeenCalled();
    expect(cta().disabled).toBe(false);
    expect(cta().getAttribute('aria-busy')).toBeNull();
  });

  it('giỏ chưa tải xong: nút Thêm khoá và chạm không gửi gì; giỏ về thì mở khoá, giá tính lại theo số lượng gộp, bấm gửi đúng một lần', async () => {
    let resolveCart!: (cart: unknown) => void;
    mocks.getCart.mockReturnValue(new Promise((r) => { resolveCart = r; }));
    mocks.post.mockResolvedValue({ ...CART, cart: CART, results: [{ orderItemId: 'i1', status: 'added', addedQuantity: 2 }] });
    const onClose = vi.fn();
    mount({ target: orderReorderTarget({ code: 'TUBU13', items: [flashItem()] }), onClose });
    await flush();
    expect(mocks.getCart).toHaveBeenCalledTimes(1);

    expect(cta().disabled).toBe(true);
    expect(cta().getAttribute('aria-busy')).toBe('true');
    click(cta());
    await flush();
    expect(mocks.post).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    resolveCart({ ...CART, items: [{ id: 'c1', variationId: 'v-i1', quantity: 2 }] });
    await flush();
    expect(priceOf(rows()[0]!)).toBe('60.000đ');
    expect(footer()).toContain('120.000đ');
    expect(cta().disabled).toBe(false);
    expect(cta().getAttribute('aria-busy')).toBeNull();
    click(cta());
    await flush(10);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('đơn có hai dòng cùng biến thể: giỏ gộp 2 + 2 = 4 > 3 nên cả hai dòng tính giá đang bán', async () => {
    mount({ target: orderReorderTarget({ code: 'TUBU11', items: [flashItem('i1', { variationId: 'v-same' }), flashItem('i2', { variationId: 'v-same' })] }) });
    await flush();
    expect(rows().map(priceOf)).toEqual(['60.000đ', '60.000đ']);
    expect(footer()).toContain('240.000đ');
  });

  it('thêm xong giỏ tải lại có phần vừa thêm: giá trên sheet không nhảy (số liệu giỏ đóng băng từ lúc bấm thêm)', async () => {
    mocks.getCart.mockResolvedValueOnce({ ...CART, items: [] }).mockResolvedValue({ ...CART, items: [{ id: 'c1', variationId: 'v-i1', quantity: 2 }] });
    mocks.post.mockResolvedValue({ ...CART, cart: CART, results: [{ orderItemId: 'i1', status: 'added', addedQuantity: 2 }] });
    const onClose = vi.fn();
    mount({ target: orderReorderTarget({ code: 'TUBU12', items: [flashItem()] }), onClose });
    await flush();
    expect(mocks.getCart).toHaveBeenCalledTimes(1);
    click(cta());
    await flush(10);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.getCart).toHaveBeenCalledTimes(2);
    expect(priceOf(rows()[0]!)).toBe('40.000đ');
    expect(footer()).toContain('80.000đ');
  });
});

const CHEAPER = { standing: 50000, flashPrice: null, flashAllowance: null, paidPrice: 60000, comparable: true };
const MANY: ReorderTarget = {
  kind: 'order',
  orderCode: 'TUBU8',
  lines: [
    line('a', 'Nước rửa chén'),
    line('b', 'Dầu gội', { defaultQuantity: 1 }),
    line('c', 'Xà phòng', { available: false, maxQuantity: 0, notices: [{ kind: 'out', tone: 'danger', text: 'Tạm hết hàng' }] }),
  ],
};
const toggleAll = () => document.querySelector<HTMLInputElement>('[data-testid="reorder-toggle-all"]');

describe('ReorderSheet: Chọn tất cả', () => {
  it('từ 2 dòng còn hàng: ô "Chọn tất cả (2)" đang tick, nhãn bọc ô nên chạm cả hàng, cao tối thiểu 44px', () => {
    mount({ target: MANY });
    const box = toggleAll()!;
    expect(box).not.toBeNull();
    expect(box.checked).toBe(true);
    const label = box.closest('label')!;
    expect(label.textContent).toBe('Chọn tất cả (2)');
    expect(label.className).toContain('min-h-11');
  });

  it('chỉ 1 dòng còn hàng hay mua lại một sản phẩm: không có ô', () => {
    mount({ target: ORDER });
    expect(toggleAll()).toBeNull();
    mounted?.unmount();
    mount({ target: ITEM });
    expect(toggleAll()).toBeNull();
  });

  it('bấm khi tất cả đang chọn → bỏ chọn hết, CTA (0) bị khoá; bấm lại → chọn lại dòng còn hàng, dòng hết hàng vẫn khoá và không chọn', () => {
    mount({ target: MANY });
    expect(cta().textContent).toBe('Thêm vào giỏ (3)');
    click(toggleAll()!);
    expect(toggleAll()!.checked).toBe(false);
    expect(checkbox('Nước rửa chén').checked).toBe(false);
    expect(checkbox('Dầu gội').checked).toBe(false);
    expect(cta().textContent).toBe('Thêm vào giỏ (0)');
    expect(cta().disabled).toBe(true);
    click(toggleAll()!);
    expect(checkbox('Nước rửa chén').checked).toBe(true);
    expect(checkbox('Dầu gội').checked).toBe(true);
    expect(checkbox('Xà phòng').checked).toBe(false);
    expect(checkbox('Xà phòng').disabled).toBe(true);
    expect(cta().textContent).toBe('Thêm vào giỏ (3)');
  });

  it('bỏ tick một dòng → ô hết tick; bấm → chọn đủ lại và giữ số lượng đã chỉnh', () => {
    mount({ target: MANY });
    click(plus());
    click(checkbox('Dầu gội'));
    expect(toggleAll()!.checked).toBe(false);
    expect(cta().textContent).toBe('Thêm vào giỏ (3)');
    click(toggleAll()!);
    expect(toggleAll()!.checked).toBe(true);
    expect(cta().textContent).toBe('Thêm vào giỏ (4)');
  });
});

describe('ReorderSheet: tiết kiệm so với lúc mua trước và số tabular', () => {
  const SAVE: ReorderTarget = { kind: 'order', orderCode: 'TUBU9', lines: [line('a', 'Nước rửa chén', { pricing: CHEAPER })] };
  const note = () => document.querySelector<HTMLElement>('[data-testid="reorder-savings-note"]');

  it('món đang chọn rẻ hơn lúc mua: ngay dưới Tạm tính có câu tiết kiệm, màu xanh, số tabular', () => {
    mount({ target: SAVE });
    const n = note()!;
    expect(n.textContent).toBe('Tiết kiệm 20.000đ so với lúc mua trước');
    expect(n.className).toContain('text-success-fg');
    expect(n.className).toContain('tabular-nums');
    expect(n.previousElementSibling?.textContent).toContain('Tạm tính');
  });

  it('đổi số lượng cập nhật số tiền; bỏ chọn hết thì ẩn câu', () => {
    mount({ target: SAVE });
    click(plus());
    expect(note()!.textContent).toBe('Tiết kiệm 30.000đ so với lúc mua trước');
    click(checkbox('Nước rửa chén'));
    expect(note()).toBeNull();
  });

  it('giá không rẻ đi (không so được hay đắt lên): không có câu', () => {
    mount({ target: ORDER });
    expect(note()).toBeNull();
    mounted?.unmount();
    mount({ target: { kind: 'order', orderCode: 'TUBU10', lines: [line('a', 'Nước rửa chén', { pricing: { ...CHEAPER, paidPrice: 40000 } })] } });
    expect(note()).toBeNull();
  });

  it('đơn giá và tạm tính đều có tabular-nums để số không nhảy khi đổi số lượng', () => {
    mount({ target: SAVE });
    expect(document.querySelector('[data-testid="reorder-line"] p.font-bold')!.className).toContain('tabular-nums');
    const subtotal = Array.from(document.querySelectorAll('[data-sheet-footer] span')).find((s) => s.textContent === '100.000đ')!;
    expect(subtotal.className).toContain('tabular-nums');
  });
});

describe('ReorderSheet: dấu "một phần", câu giá có số tabular, tiết kiệm theo tổng', () => {
  const DEARER = { standing: 50000, flashPrice: null, flashAllowance: null, paidPrice: 40000, comparable: true };
  const MIXED: ReorderTarget = {
    kind: 'order',
    orderCode: 'TUBU11',
    lines: [line('a', 'Nước rửa chén', { pricing: CHEAPER }), line('b', 'Dầu gội', { defaultQuantity: 1, pricing: DEARER })],
  };
  const note = () => document.querySelector<HTMLElement>('[data-testid="reorder-savings-note"]');

  it('Chọn tất cả ở trạng thái một phần khi chỉ chọn một số dòng còn hàng; chọn đủ hay bỏ hết thì bỏ dấu', () => {
    mount({ target: MANY });
    expect(toggleAll()!.indeterminate).toBe(false);
    click(checkbox('Dầu gội'));
    expect(toggleAll()!.indeterminate).toBe(true);
    expect(toggleAll()!.checked).toBe(false);
    click(checkbox('Nước rửa chén'));
    expect(toggleAll()!.indeterminate).toBe(false);
    click(toggleAll()!);
    expect(toggleAll()!.indeterminate).toBe(false);
    expect(toggleAll()!.checked).toBe(true);
  });

  it('câu giá đổi ("Giá giảm so với đơn trước (…)") có tabular-nums như các số tiền khác', () => {
    mount({ target: { kind: 'order', orderCode: 'TUBU12', lines: [line('a', 'Nước rửa chén', { pricing: CHEAPER })] } });
    expect(document.querySelector('[data-notice="priceDown"]')!.className).toContain('tabular-nums');
  });

  it('một dòng rẻ đi, một dòng đắt lên: tiết kiệm là phần tổng rẻ hơn lần trước; tổng không rẻ hơn thì không có câu', () => {
    mount({ target: MIXED });
    expect(note()!.textContent).toBe('Tiết kiệm 10.000đ so với lúc mua trước');
    click(document.querySelectorAll<HTMLButtonElement>('button[aria-label^="Tăng số lượng"]')[1]!);
    expect(note()).toBeNull();
  });
});

describe('ReorderSheet web: phân loại không có tên', () => {
  const rows = (names: string[]) => {
    mount({ target: orderReorderTarget({ code: 'TUBU9', items: names.map((n, i) => item(`i${i}`, 'Nước rửa chén', { variationName: n })) }) });
    return Array.from(document.querySelectorAll('[data-testid="reorder-line"]')) as HTMLElement[];
  };
  const paragraphs = (row: HTMLElement) => Array.from(row.querySelectorAll('p')).map((p) => p.textContent);

  it('có tên: hiện dòng phân loại dưới tên sản phẩm', () => {
    expect(paragraphs(rows(['Chanh'])[0]!)).toContain('Chanh');
  });

  it('tên trống hoặc toàn khoảng trắng: không dựng dòng phân loại (không dòng chữ trống)', () => {
    const [empty, blank] = rows(['', '   ']);
    for (const row of [empty!, blank!]) {
      expect(paragraphs(row).filter((t) => (t ?? '').trim() === '')).toEqual([]);
      expect(row.querySelectorAll('p.text-xs')).toHaveLength(0);
    }
  });
});
