// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, remount, render, typeInto, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// Hành vi danh sách đơn trong khối "Đơn của tôi": tìm, xem thêm, thử lại. Nội dung thẻ đơn do components/orders/order-card.spec.tsx giữ.

const state = vi.hoisted(() => ({
  calls: [] as { page: number; filter: Record<string, string>; cursor?: string }[],
  orders: [] as Record<string, unknown>[],
  fail: false,
  gate: null as Promise<void> | null,
  /** Trang trả theo thứ tự gọi khi test muốn phân trang bằng con trỏ; rỗng = một trang. */
  keyset: [] as { data: Record<string, unknown>[]; nextCursor: string | null }[],
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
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

const order = (code: string, name = 'Dầu gội bưởi') => ({
  code, status: 'DELIVERED', subtotal: 1, discount: 0, shippingFee: 0, total: 250000, paymentMethod: 'COD', createdAt: '2026-10-01T00:00:00Z',
  items: [{ productName: name, variationName: '500ml', unitPrice: 100000, quantity: 1, total: 100000, thumbnail: null }],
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

describe('danh sách đơn — ô tìm kiếm', () => {
  it('gửi từ khoá cho API cùng bộ lọc trạng thái đang chọn và có nút Xoá tìm kiếm', async () => {
    state.orders = [order('TB-1')];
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
    state.orders = [order('TUBU-777')];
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

  it('không khớp đơn nào: câu báo riêng, không nói "chưa có đơn hàng nào", không mời "Bắt đầu mua"', async () => {
    const c = await mount();
    typeInto(c.querySelector('input[type="search"]'), 'zzz');
    click(byText(c, 'button', 'Tìm'));
    await flush(6);
    expect(c.textContent).toContain('Không tìm thấy đơn nào khớp “zzz”');
    expect(c.textContent).not.toContain('Bạn chưa có đơn hàng nào');
    expect(c.querySelector('a[href="/san-pham"]')).toBeNull();
  });

  it('ô tìm có nhãn, nút đủ vùng chạm', async () => {
    const c = await mount();
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
  });
});

describe('danh sách đơn — phân trang bằng con trỏ keyset', () => {
  const twoPages = () => [
    { data: [order('TB-1')], nextCursor: 'CUR1' },
    { data: [order('TB-2')], nextCursor: null },
  ];

  it('API trả nextCursor: "Xem thêm" gửi con trỏ đó, dù tổng/limit báo đã hết trang kiểu offset', async () => {
    state.keyset = twoPages();
    const c = await mount();
    click(byText(c, 'button', 'Xem thêm đơn cũ hơn'));
    await flush(6);
    expect(state.calls[1]).toMatchObject({ page: 2, cursor: 'CUR1' });
    expect(c.textContent).toContain('TB-2');
    expect(byText(c, 'button', 'Xem thêm đơn cũ hơn')).toBeNull();
  });

  it('chạm đúp cùng khung hình chỉ tải trang kế một lần, nút báo bận (không disabled, giữ focus) tới khi trang về', async () => {
    state.keyset = twoPages();
    const c = await mount();
    let release!: () => void;
    state.gate = new Promise<void>((r) => (release = r));
    const more = byText(c, 'button', 'Xem thêm đơn cũ hơn') as HTMLButtonElement;
    more.focus();
    act(() => {
      more.click();
      more.click();
    });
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

  it('dựng lại màn khi trang kế còn tải: chạm lại không tải trang kế lần hai', async () => {
    state.keyset = twoPages();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const r = render(<OrdersSection />, qc);
    mounted.push(r);
    await flush(6);
    let release!: () => void;
    state.gate = new Promise<void>((res) => (release = res));
    click(byText(r.container, 'button', 'Xem thêm đơn cũ hơn'));
    await flush(2);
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
  });

  it('đơn lặp giữa hai trang chỉ hiện một lần', async () => {
    state.keyset = [
      { data: [order('TB-1')], nextCursor: 'CUR1' },
      { data: [order('TB-1'), order('TB-2')], nextCursor: null },
    ];
    const c = await mount();
    click(byText(c, 'button', 'Xem thêm đơn cũ hơn'));
    await flush(6);
    expect(c.textContent?.match(/TB-1/g)).toHaveLength(1);
    expect(c.querySelectorAll('[data-testid="order-card"]')).toHaveLength(2);
  });
});

describe('danh sách đơn — "Thử lại" khoá chạm đúp', () => {
  // Chỉ phân biệt được có khoá hay không khi đã tải được trang rỗng rồi lần tải lại lỗi: khối lỗi hiện kèm `data` cũ,
  // `refetch()` thứ hai huỷ lượt đầu và gọi lại API, nút ở nguyên chỗ.
  it('chạm đúp cùng khung hình chỉ gọi API thêm một lần, nút báo bận tới khi xong', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const r = render(<OrdersSection />, client);
    mounted.push(r);
    await flush(6);
    const c = r.container;
    state.fail = true;
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['orders'] });
    });
    await flush(2);
    expect(c.textContent).toContain('Không tải được danh sách đơn hàng.');
    const before = state.calls.length;
    let release!: () => void;
    state.fail = false;
    state.orders = [order('TB-9')];
    state.gate = new Promise<void>((res) => (release = res));
    const retry = byText(c, 'button', 'Thử lại') as HTMLButtonElement;
    act(() => {
      retry.click();
      retry.click();
    });
    await flush(3);
    expect(state.calls).toHaveLength(before + 1);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.disabled).toBe(false);
    release();
    await flush(6);
    expect(c.textContent).toContain('TB-9');
  });
});
