// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, remount, render, typeInto, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// R2-BUYERWEB-8: danh sách đơn chỉ có mã đơn, số sản phẩm và ngày; khách nhiều đơn không nhận ra đơn nào là đơn nào.

const state = vi.hoisted(() => ({
  calls: [] as { page: number; filter: Record<string, string>; cursor?: string }[],
  orders: [] as Record<string, unknown>[],
  fail: false,
  gate: null as Promise<void> | null,
  /** Trang trả theo thứ tự gọi khi test muốn phân trang bằng con trỏ; rỗng = một trang như cũ. */
  keyset: [] as { data: Record<string, unknown>[]; nextCursor: string | null }[],
  push: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: state.push, replace: vi.fn() }) }));
vi.mock('@/lib/cart-key', () => ({ cartStorefrontSlug: () => null, cartKey: () => ['cart', null], useCartKey: () => ['cart', null] }));
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({
    user: { id: 'u', fullName: 'An', referralCode: 'AN1', pointsBalance: 0, walletBalance: 0 },
    status: 'authenticated',
    initialized: true,
    sessionUnavailable: false,
    logout: vi.fn(),
  }),
}));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getMe: async () => ({ pointsBalance: 0, walletBalance: 0 }),
  fetchOrdersPage: async (page: number, filter: Record<string, string> = {}, cursor?: string) => {
    state.calls.push({ page, filter, ...(cursor ? { cursor } : {}) });
    if (state.gate) await state.gate;
    if (state.fail) throw new Error('boom');
    const k = state.keyset[state.calls.length - 1];
    if (k) return { data: k.data, meta: { page, limit: 20, total: 1, nextCursor: k.nextCursor } };
    return { data: state.orders, meta: { page, limit: 20, total: state.orders.length } };
  },
}));

import { OrdersSection } from './orders-section';

const item = (name: string, thumbnail: string | null = null, quantity = 1) => ({
  productName: name, variationName: '500ml', unitPrice: 100000, quantity, total: 100000 * quantity, thumbnail,
});
const order = (code: string, items: ReturnType<typeof item>[]) => ({
  code, status: 'DELIVERED', subtotal: 1, discount: 0, shippingFee: 0, total: 250000, paymentMethod: 'COD', createdAt: '2026-10-01T00:00:00Z', items,
});

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<OrdersSection />);
  mounted.push(r);
  await flush(6);
  return r.container;
};

beforeEach(() => {
  // Tab đang chọn nằm ở query (useShallowTab): jsdom giữ URL giữa các ca, ca sau phải bắt đầu từ URL trần.
  window.history.replaceState(null, '', '/');
  state.calls = [];
  state.orders = [];
  state.keyset = [];
  state.fail = false;
  state.gate = null;
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('danh sách đơn — tên và ảnh sản phẩm', () => {
  it('hiện tên + ảnh nhỏ của tối đa 2 sản phẩm đầu và đếm số còn lại', async () => {
    state.orders = [
      order('TB-1', [item('Dầu gội bưởi', 'https://img.test/a.jpg', 2), item('Nước rửa chén', null), item('Xà phòng'), item('Bàn chải')]),
    ];
    const c = await mount();
    const li = c.querySelector('li')!;
    expect(li.textContent).toContain('Dầu gội bưởi');
    expect(li.textContent).toContain('×2');
    expect(li.textContent).toContain('Nước rửa chén');
    expect(li.textContent).not.toContain('Xà phòng');
    expect(li.textContent).toContain('và 2 sản phẩm khác');
    const img = li.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('https://img.test/a.jpg');
    expect(img.getAttribute('alt')).toBe('');
  });

  it('đơn một sản phẩm: không có dòng "và … khác"', async () => {
    state.orders = [order('TB-2', [item('Mật ong')])];
    const c = await mount();
    expect(c.textContent).toContain('Mật ong');
    expect(c.textContent).not.toContain('sản phẩm khác');
  });
});

describe('danh sách đơn — ô tìm kiếm', () => {
  it('gửi từ khoá cho API cùng bộ lọc trạng thái đang chọn và có nút Xoá tìm kiếm', async () => {
    state.orders = [order('TB-1', [item('Dầu gội bưởi')])];
    const c = await mount();
    click(byText(c, 'button', 'Đã giao'));
    await flush(4);
    typeInto(c.querySelector('input[type="search"]'), '  dau goi ');
    click(byText(c, 'button', 'Tìm'));
    await flush(6);
    expect(state.calls.at(-1)).toEqual({ page: 1, filter: { status: 'DELIVERED', q: 'dau goi' } });
    expect(c.textContent).toContain('Kết quả cho “dau goi”');
    click(byText(c, 'button', 'Xoá tìm kiếm'));
    await flush(6);
    expect(state.calls.at(-1)).toEqual({ page: 1, filter: { status: 'DELIVERED' } });
    expect((c.querySelector('input[type="search"]') as HTMLInputElement).value).toBe('');
  });

  it('mã đơn dán từ Zalo (ký tự vô hình, dấu cách cứng) → q đã sạch; tên sản phẩm gộp khoảng trắng, giữ hoa/thường', async () => {
    state.orders = [order('TUBU-777', [item('Nước rửa chén')])];
    const c = await mount();
    typeInto(c.querySelector('input[type="search"]'), '\u200B\u202ATUBU-777\u202C\u00A0\uFEFF');
    click(byText(c, 'button', 'Tìm'));
    await flush(6);
    expect(state.calls.at(-1)).toEqual({ page: 1, filter: { q: 'TUBU-777' } });
    expect(c.textContent).toContain('Kết quả cho “TUBU-777”');
    typeInto(c.querySelector('input[type="search"]'), '  Nước\u00A0\u00A0Rửa \n Chén\u200B Hữu Cơ ');
    click(byText(c, 'button', 'Tìm'));
    await flush(6);
    expect(state.calls.at(-1)).toEqual({ page: 1, filter: { q: 'Nước Rửa Chén Hữu Cơ' } });
  });

  it('không khớp đơn nào: câu báo riêng, không nói "chưa có đơn hàng nào"', async () => {
    const c = await mount();
    typeInto(c.querySelector('input[type="search"]'), 'zzz');
    click(byText(c, 'button', 'Tìm'));
    await flush(6);
    expect(c.textContent).toContain('Không tìm thấy đơn nào khớp “zzz”');
    expect(c.textContent).not.toContain('Bạn chưa có đơn hàng nào');
  });

  it('chưa có đơn nào (tab Tất cả, không tìm): có lối "Bắt đầu mua" sang /san-pham; khi có tìm kiếm không khớp thì không có lối này', async () => {
    const c = await mount();
    expect(c.textContent).toContain('Bạn chưa có đơn hàng nào.');
    const cta = c.querySelector<HTMLAnchorElement>('a[href="/san-pham"]');
    expect(cta?.textContent).toBe('Bắt đầu mua');
    typeInto(c.querySelector('input[type="search"]'), 'zzz');
    click(byText(c, 'button', 'Tìm'));
    await flush(6);
    expect(c.querySelector('a[href="/san-pham"]')).toBeNull();
  });

  it('ô tìm có nhãn, nút đủ vùng chạm', async () => {
    const c = await mount();
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
  });
});

describe('danh sách đơn — bố cục máy tính (tubu-w3-04)', () => {
  it('từ xl hai cột thẻ đơn; thẻ là cột dọc, hàng "Xem chi tiết" dồn đáy để hai thẻ cùng hàng thẳng nút; khung chờ tải cùng lưới', async () => {
    state.orders = [
      { ...order('TB-1', [item('Dầu gội')]), status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentDeadline: new Date(Date.now() + 3_600_000).toISOString() },
      order('TB-2', [item('Xà phòng')]),
    ];
    const c = await mount();
    const ul = c.querySelector('ul')!;
    expect(ul.className.split(/\s+/)).toEqual(expect.arrayContaining(['grid', 'gap-3', 'xl:grid-cols-2']));
    expect(ul.className).not.toMatch(/\bspace-y-/);
    for (const li of Array.from(ul.children)) {
      expect(li.className).toMatch(/\bflex\b/);
      expect(li.className).toMatch(/\bflex-col\b/);
    }
    const detailRow = c.querySelector('a[aria-label="Xem chi tiết đơn TB-2"]')!.parentElement!;
    expect(detailRow.className).toMatch(/\bmt-auto\b/);
  });

  it('đang tải: khung chờ dùng cùng lưới hai cột từ xl', async () => {
    state.gate = new Promise(() => {});
    const c = await mount();
    const busy = c.querySelector('[role="status"][aria-busy="true"]')!;
    expect(busy.className).toMatch(/\bxl:grid-cols-2\b/);
  });
});

describe('danh sách đơn — nút Thanh toán', () => {
  it('đơn chuyển khoản chờ tiền dẫn tới trang chuyển khoản như onPay của Mini App, đơn khác về chi tiết', async () => {
    state.orders = [
      { ...order('TB/1?', [item('Dầu gội')]), status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentDeadline: new Date(Date.now() + 3_600_000).toISOString() },
      { ...order('TB-2', [item('Xà phòng')]), status: 'PENDING_PAYMENT', paymentMethod: 'COD' },
      { ...order('TB-3', [item('Bàn chải')]), status: 'PAID', paymentMethod: 'BANK_TRANSFER' },
    ];
    const c = await mount();
    const pay = c.querySelector('a[aria-label="Thanh toán đơn TB/1?"]');
    expect(pay?.getAttribute('href')).toBe('/thanh-toan/chuyen-khoan/TB%2F1%3F');
    expect(c.querySelector('a[aria-label="Xem chi tiết đơn TB/1?"]')?.getAttribute('href')).toBe('/tai-khoan/don-hang/TB%2F1%3F');
    expect(c.querySelector('a[aria-label^="Thanh toán đơn TB-2"]')).toBeNull();
    expect(c.querySelector('a[aria-label^="Thanh toán đơn TB-3"]')).toBeNull();
    expect(c.querySelector('a[aria-label="Xem chi tiết đơn TB-3"]')?.getAttribute('href')).toBe('/tai-khoan/don-hang/TB-3');
  });

  it('đơn chuyển khoản quá hạn hoặc Tubu đang xử lý tay: không mời trả, về link Xem chi tiết như canPayOrderNow của Mini App', async () => {
    const past = new Date(Date.now() - 3_600_000).toISOString();
    const future = new Date(Date.now() + 3_600_000).toISOString();
    state.orders = [
      { ...order('TB-4', [item('Dầu gội')]), status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentDeadline: past },
      { ...order('TB-5', [item('Xà phòng')]), status: 'PENDING_PAYMENT', paymentMethod: 'BANK_TRANSFER', paymentDeadline: future, manualHandling: true },
    ];
    const c = await mount();
    for (const code of ['TB-4', 'TB-5']) {
      expect(c.querySelector(`a[aria-label="Thanh toán đơn ${code}"]`)).toBeNull();
      expect(c.querySelector(`a[aria-label="Xem chi tiết đơn ${code}"]`)?.getAttribute('href')).toBe(`/tai-khoan/don-hang/${code}`);
    }
  });

  it('đơn còn hạn ghi "Thanh toán ngay" và in hạn như thẻ đơn Mini App', async () => {
    state.orders = [
      { ...order('TB-6', [item('Dầu gội')]), status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', paymentMethod: 'BANK_TRANSFER', paymentDeadline: new Date(Date.now() + 3_600_000).toISOString() },
    ];
    const c = await mount();
    expect(c.querySelector('a[aria-label="Thanh toán đơn TB-6"]')?.textContent).toBe('Thanh toán ngay');
    expect(c.querySelector('li')!.textContent).toMatch(/Hạn \d/);
  });
});

describe('danh sách đơn — phân trang bằng con trỏ keyset', () => {
  it('API trả nextCursor: "Xem thêm" gửi con trỏ đó, dù tổng/limit báo đã hết trang kiểu offset', async () => {
    state.keyset = [
      { data: [order('TB-1', [item('A')])], nextCursor: 'CUR1' },
      { data: [order('TB-2', [item('B')])], nextCursor: null },
    ];
    const c = await mount();
    click(byText(c, 'button', 'Xem thêm đơn cũ hơn')!);
    await flush(6);
    expect(state.calls[1]).toMatchObject({ page: 2, cursor: 'CUR1' });
    expect(c.textContent).toContain('TB-2');
    expect(byText(c, 'button', 'Xem thêm đơn cũ hơn')).toBeNull();
  });

  it('"Xem thêm đơn cũ hơn": chạm đúp cùng khung hình chỉ tải trang kế một lần, nút báo aria-busy + aria-disabled (không disabled) tới khi trang về', async () => {
    state.keyset = [
      { data: [order('TB-1', [item('A')])], nextCursor: 'CUR1' },
      { data: [order('TB-2', [item('B')])], nextCursor: null },
    ];
    const c = await mount();
    let release!: () => void;
    state.gate = new Promise<void>((r) => (release = r));
    const more = byText(c, 'button', 'Xem thêm đơn cũ hơn') as HTMLButtonElement;
    more.focus();
    act(() => {
      more.click();
      more.click();
    });
    expect(more.getAttribute('aria-busy')).toBe('true');
    expect(more.getAttribute('aria-disabled')).toBe('true');
    await flush(3);
    expect(state.calls).toHaveLength(2);
    expect(more.getAttribute('aria-busy')).toBe('true');
    expect(more.getAttribute('aria-disabled')).toBe('true');
    expect(more.disabled).toBe(false);
    expect(document.activeElement).toBe(more);
    release();
    await flush(6);
    expect(state.calls).toHaveLength(2);
    expect(c.textContent).toContain('TB-2');
  });

  it('"Xem thêm đơn cũ hơn": dựng lại màn khi trang kế còn tải (khoá ref trống, truy vấn vẫn chạy): chạm lại không tải trang kế lần hai', async () => {
    state.keyset = [
      { data: [order('TB-1', [item('A')])], nextCursor: 'CUR1' },
      { data: [order('TB-2', [item('B')])], nextCursor: null },
    ];
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const r = render(<OrdersSection />, qc);
    mounted.push(r);
    await flush(6);
    let release!: () => void;
    state.gate = new Promise<void>((res) => (release = res));
    click(byText(r.container, 'button', 'Xem thêm đơn cũ hơn'));
    await flush(2);
    expect(state.calls).toHaveLength(2);
    remount(r, <OrdersSection />, qc);
    await flush(4);
    const more = byText(r.container, 'button', 'Đang tải…') as HTMLButtonElement;
    expect(more.getAttribute('aria-disabled')).toBe('true');
    click(more);
    await flush(2);
    expect(state.calls).toHaveLength(2);
    release();
    await flush(6);
    expect(r.container.textContent).toContain('TB-2');
    expect(state.calls).toHaveLength(2);
  });

  it('đơn lặp giữa hai trang chỉ hiện một lần', async () => {
    state.keyset = [
      { data: [order('TB-1', [item('A')])], nextCursor: 'CUR1' },
      { data: [order('TB-1', [item('A')]), order('TB-2', [item('B')])], nextCursor: null },
    ];
    const c = await mount();
    click(byText(c, 'button', 'Xem thêm đơn cũ hơn')!);
    await flush(6);
    expect(c.textContent?.match(/TB-1/g)).toHaveLength(1);
  });
});

// W46B: thẻ đơn ở khối đơn của Tài khoản (desktop) có "Mua lại" như thẻ đơn của Mini App, dùng chung sheet và luồng với chi tiết đơn.
describe('danh sách đơn — nút Mua lại', () => {
  const lineItem = { id: 'i-1', variationId: 'v-1', productName: 'Dầu gội bưởi', variationName: '500ml', unitPrice: 100000, quantity: 1, total: 100000, thumbnail: null, stock: 9, available: true };
  const orderOf = (code: string, status: string) => ({ ...order(code, [lineItem as unknown as ReturnType<typeof item>]), id: `id-${code}`, status });
  const fetched: { path: string; body: unknown }[] = [];
  const reorderLabels = (c: HTMLElement) =>
    Array.from(c.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') ?? '').filter((l) => l.startsWith('Mua lại đơn '));

  beforeEach(() => {
    fetched.length = 0;
    state.push.mockReset();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const path = new URL(url).pathname.replace(/^\/api/, '');
        fetched.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
        if (path.endsWith('/repurchase')) return json({ items: [], results: [{ orderItemId: 'i-1', status: 'added', addedQuantity: 1 }] });
        return json({});
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('chỉ đơn đã xong (đã giao, đã huỷ, đã hoàn) có "Mua lại", nhãn nêu mã đơn; đơn còn đang chạy thì không', async () => {
    state.orders = [
      orderOf('TB-1', 'DELIVERED'), orderOf('TB-2', 'CANCELLED'), orderOf('TB-3', 'RETURNED'),
      orderOf('TB-4', 'PENDING_PAYMENT'), orderOf('TB-5', 'CONFIRMED'), orderOf('TB-6', 'PACKED'), orderOf('TB-7', 'SHIPPING'),
    ];
    const c = await mount();
    expect(reorderLabels(c)).toEqual(['Mua lại đơn TB-1', 'Mua lại đơn TB-2', 'Mua lại đơn TB-3']);
    expect(byText(c, 'button', 'Mua lại')).not.toBeNull();
  });

  it('"Đánh giá (n SP)" chỉ ở đơn đã giao còn món chờ đánh giá: mở chi tiết đơn kèm ?review=1, đủ vùng chạm, đứng cùng hàng với Xem chi tiết và Mua lại (tubu-w134)', async () => {
    state.orders = [
      { ...orderOf('TB-1', 'DELIVERED'), pendingReviewCount: 2 },
      { ...orderOf('TB-2', 'DELIVERED'), pendingReviewCount: 0 },
      { ...orderOf('TB-3', 'CANCELLED'), pendingReviewCount: 3 },
      orderOf('TB-4', 'DELIVERED'),
    ];
    const c = await mount();
    const links = Array.from(c.querySelectorAll<HTMLAnchorElement>('a[data-testid="order-review"]'));
    expect(links.map((a) => a.getAttribute('aria-label'))).toEqual(['Đánh giá (2 SP) của đơn TB-1']);
    expect(links[0]!.textContent).toBe('Đánh giá (2 SP)');
    expect(links[0]!.getAttribute('href')).toMatch(/TB-1\?review=1$/);
    expect(links[0]!.parentElement).toBe(c.querySelector('a[aria-label="Xem chi tiết đơn TB-1"]')!.parentElement);
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
  });

  it('nút có tên, đủ vùng chạm 44px, đứng cạnh liên kết "Xem chi tiết" của cùng thẻ', async () => {
    state.orders = [orderOf('TB-1', 'DELIVERED')];
    const c = await mount();
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
    const button = c.querySelector('button[aria-label="Mua lại đơn TB-1"]')!;
    const detail = c.querySelector('a[aria-label="Xem chi tiết đơn TB-1"]')!;
    expect(button.parentElement).toBe(detail.parentElement);
  });

  it('chưa bấm thì chưa dựng sheet và không gọi API nào; bấm mở sheet đúng đơn với dòng đã mua', async () => {
    state.orders = [orderOf('TB-1', 'DELIVERED')];
    const c = await mount();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(fetched).toEqual([]);
    click(c.querySelector('button[aria-label="Mua lại đơn TB-1"]'));
    await flush(6);
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.textContent).toContain('Từ đơn TB-1');
    expect(document.body.textContent).toContain('Dầu gội bưởi');
  });

  it('"Thêm vào giỏ" gửi repurchase đúng body như chi tiết đơn rồi chuyển sang giỏ', async () => {
    state.orders = [orderOf('TB-1', 'DELIVERED')];
    const c = await mount();
    click(c.querySelector('button[aria-label="Mua lại đơn TB-1"]'));
    await flush(6);
    click(byText(document.body, 'button', 'Thêm vào giỏ (1)'));
    await flush(8);
    expect(fetched.find((f) => f.path === '/orders/TB-1/repurchase')?.body).toEqual({ items: [{ orderItemId: 'i-1', quantity: 1 }], addSource: 'repurchase' });
    expect(state.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('mở đơn thứ nhất, đổi số lượng, đóng rồi mở đơn thứ hai: sheet theo đơn mới và số lượng mặc định, không giữ lựa chọn cũ', async () => {
    state.orders = [orderOf('TB-1', 'DELIVERED'), orderOf('TB-2', 'DELIVERED')];
    const c = await mount();
    click(c.querySelector('button[aria-label="Mua lại đơn TB-1"]'));
    await flush(6);
    expect(document.body.textContent).toContain('Từ đơn TB-1');
    click(document.querySelector('button[aria-label^="Tăng số lượng"]'));
    await flush(2);
    expect(byText(document.body, 'button', 'Thêm vào giỏ (2)')).not.toBeNull();
    click(document.querySelector('button[aria-label="Đóng"]'));
    await flush(4);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    click(c.querySelector('button[aria-label="Mua lại đơn TB-2"]'));
    await flush(6);
    expect(document.body.textContent).toContain('Từ đơn TB-2');
    expect(document.body.textContent).not.toContain('Từ đơn TB-1');
    expect(byText(document.body, 'button', 'Thêm vào giỏ (1)')).not.toBeNull();
    expect(byText(document.body, 'button', 'Thêm vào giỏ (2)')).toBeNull();
  });
});

describe('danh sách đơn — "Thử lại" khoá chạm đúp (W78B)', () => {
  // Khối lỗi chỉ hiện khi chưa có đơn nào. Lần đầu lỗi thì query chưa có `data` và `refetch()` thứ hai dùng chung promise của lượt đầu, nên
  // đếm số lần gọi không phân biệt có khoá hay không (và thẻ lỗi bị thay bằng khung chờ ngay). Trường hợp phân biệt được: đã tải được trang
  // rỗng rồi lần tải lại lỗi: khối lỗi hiện kèm `data` cũ, `refetch()` thứ hai huỷ lượt đầu và gọi lại API, nút ở nguyên chỗ để báo bận.
  it('đã tải trang rỗng rồi tải lại lỗi: "Thử lại" chạm đúp cùng khung hình chỉ gọi API thêm một lần, nút báo bận tới khi xong', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const r = render(<OrdersSection />, client);
    mounted.push(r);
    await flush(6);
    const c = r.container;
    expect(state.calls).toHaveLength(1);
    state.fail = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['orders'] });
    });
    await flush(2);
    expect(c.textContent).toContain('Không tải được danh sách đơn hàng.');
    const before = state.calls.length;
    let release!: () => void;
    state.fail = false;
    state.orders = [order('TB-9', [item('Mật ong')])];
    state.gate = new Promise<void>((res) => (release = res));
    const retry = byText(c, 'button', 'Thử lại') as HTMLButtonElement;
    act(() => {
      retry.click();
      retry.click();
    });
    await flush(3);
    expect(state.calls).toHaveLength(before + 1);
    expect(retry.isConnected).toBe(true);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.disabled).toBe(false);
    release();
    await flush(6);
    expect(c.textContent).toContain('TB-9');
    expect(state.calls).toHaveLength(before + 1);
  });

  it('lần đầu lỗi: "Thử lại" tải lại được một lần (thẻ lỗi bị thay bằng khung chờ ngay nên không quan sát được trạng thái bận)', async () => {
    state.fail = true;
    const c = await mount();
    expect(c.textContent).toContain('Không tải được danh sách đơn hàng.');
    state.fail = false;
    state.orders = [order('TB-9', [item('Mật ong')])];
    click(byText(c, 'button', 'Thử lại'));
    await flush(6);
    expect(c.textContent).toContain('TB-9');
    expect(state.calls).toHaveLength(2);
  });
});
