// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { headingProblems, smallTouchTargets, unnamedControls } from '@/test-utils/a11y';
import { waitFor } from '@/test-utils/render-hook';

// Chép ý notifications-page.spec.tsx (Mini App): một h1 ở mọi trạng thái, không gọi API khi chưa có phiên, thử lại, dấu chưa đọc,
// chạm tin thì đánh dấu đã đọc và mở chi tiết, nút hành động theo template, "Đọc tất cả".

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'u1' } as Record<string, unknown> | null, status: 'authenticated' as string, initialized: true, sessionUnavailable: false, retrySession: vi.fn() },
  get: vi.fn(),
  post: vi.fn(),
  push: vi.fn(),
  fetchOrder: vi.fn(),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/cart-key', () => ({ cartStorefrontSlug: () => null, useCartKey: () => ['cart', null] }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post } }));
// Sheet Mua lại khoá nút Thêm vào giỏ tới khi giỏ tải xong. `getCart` đi qua `apiFetch` (fetch thật, không qua `coreHttp`), nên không mock thì lúc nút mở khoá tuỳ máy nhanh hay chậm.
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  fetchOrder: (code: string) => mocks.fetchOrder(code),
  getCart: async () => ({ items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 199000, itemCount: 0 }),
}));

import NotificationsPage from './page';
import { TubuQueryClient } from '@/lib/query-client';

const SENT_AT = new Date(Date.now() - 5 * 60_000).toISOString();
const ORDER_UNREAD = {
  id: 'n1',
  templateCode: 'ORDER_PACKED',
  payload: { body: 'Đơn TT001 đã được xác nhận', data: { order_code: 'TT001' } },
  status: 'SENT',
  sentAt: SENT_AT,
};
const POINTS_READ = { id: 'n2', templateCode: 'POINTS_EARNED', payload: { body: 'Bạn nhận thêm 50 điểm Xanh' }, status: 'READ', sentAt: SENT_AT };
const REMINDER = {
  id: 'n3',
  templateCode: 'REORDER_REMINDER',
  payload: { body: 'Dầu gội sắp hết', data: { product_slug: 'dau-goi', variation_id: 'v1' } },
  status: 'SENT',
  sentAt: SENT_AT,
};
const OPS = { id: 'n4', templateCode: 'OPS_GOMDON_ALERT', payload: { body: 'Gomdon lỗi', data: { order_code: 'KHAC1' } }, status: 'SENT', sentAt: SENT_AT };

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<NotificationsPage />, new TubuQueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }));
  mounted.push(r);
  await flush(6);
  return r;
};
// Số chưa đọc lấy từ `/me/summary` (cùng nguồn với chuông và thanh đáy); các ca đếm lần nạp danh sách chỉ tính đường dẫn danh sách.
const summaryOf = (unreadNotifications: number) => ({
  orders: { pending_payment: 0, processing: 0, shipping: 0, delivered: 0, closed: 0, active: 0 },
  unreadNotifications,
  activeSubscriptions: 0,
});
const listCalls = () => mocks.get.mock.calls.filter(([p]) => p === '/me/notifications');
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const rowOf = (c: HTMLElement, text: string) => byText(c, 'button', text) as HTMLElement;
const openRow = async (c: HTMLElement, text: string) => {
  click(rowOf(c, text));
  await flush(4);
  return dialog()!;
};

beforeEach(() => {
  mocks.auth.user = { id: 'u1' };
  mocks.auth.status = 'authenticated';
  mocks.auth.initialized = true;
  mocks.auth.sessionUnavailable = false;
  mocks.get.mockReset().mockResolvedValue([ORDER_UNREAD, POINTS_READ]);
  mocks.post.mockReset().mockResolvedValue({ ok: true, count: 1 });
  mocks.push.mockReset();
  mocks.fetchOrder.mockReset();
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/tai-khoan/thong-bao: ngày giờ của tin', () => {
  it('tin dưới 7 ngày: ngày giờ kèm "(… trước)"; tin cũ hơn 7 ngày: chỉ ngày giờ, không lặp ngày trong ngoặc', async () => {
    const old = { ...ORDER_UNREAD, id: 'n9', payload: { body: 'Tin cũ đã lâu', data: {} }, sentAt: new Date(Date.now() - 30 * 86_400_000).toISOString() };
    mocks.get.mockResolvedValue([ORDER_UNREAD, old]);
    const c = await mount();
    const recent = (await openRow(c.container, 'Đơn TT001 đã được xác nhận')).textContent ?? '';
    expect(recent).toMatch(/\d{2}:\d{2} \d{2}\/\d{2}\/\d{4} \(\d+ phút trước\)/);
    const older = (await openRow(c.container, 'Tin cũ đã lâu')).textContent ?? '';
    expect(older).toMatch(/\d{2}:\d{2} \d{2}\/\d{2}\/\d{4}/);
    expect(older).not.toMatch(/(\d{2}\/\d{2}\/\d{4}) \(\1\)/);
  });
});

describe('/tai-khoan/thong-bao: khung trang', () => {
  it('đúng một h1 "Thông báo" ở mọi trạng thái: đang tải, có tin, trống, lỗi', async () => {
    mocks.get.mockReturnValue(new Promise(() => undefined));
    const loading = await mount();
    expect(Array.from(loading.container.querySelectorAll('h1')).map((h) => h.textContent)).toEqual(['Thông báo']);
    expect(loading.container.querySelectorAll('[data-skeleton]').length).toBeGreaterThan(0);
    // Dấu để CSS ẩn chân trang gọn khi khung chờ thấp hơn nội dung (HIEUNANG-04).
    expect(loading.container.querySelector('[aria-busy="true"] [data-skeleton]')).not.toBeNull();

    mocks.get.mockResolvedValue([ORDER_UNREAD]);
    const list = await mount();
    expect(list.container.textContent).toContain('Đơn TT001 đã được xác nhận');
    expect(headingProblems(list.container)).toEqual([]);

    mocks.get.mockResolvedValue([]);
    const empty = await mount();
    expect(empty.container.textContent).toContain('Chưa có thông báo nào');
    expect(empty.container.textContent).toContain('Cập nhật đơn hàng và ưu đãi sẽ hiện ở đây.');
    click(byText(empty.container, 'button', 'Mua sắm ngay')!);
    expect(mocks.push).toHaveBeenCalledWith('/san-pham');
    expect(headingProblems(empty.container)).toEqual([]);

    mocks.get.mockRejectedValue(new Error('boom'));
    const error = await mount();
    expect(byText(error.container, 'button', 'Thử lại')).not.toBeNull();
    expect(headingProblems(error.container)).toEqual([]);
  });

  it('khung chờ phiên, khung chờ danh sách và danh sách nằm trong khối thân flow-root: lề trên mt-4 của con không gộp ra ngoài, khối không tụt 16px khi đổi khung (CLS)', async () => {
    const body = (el: Element | null) => el?.parentElement?.className.split(/\s+/) ?? [];
    mocks.auth.status = 'idle';
    mocks.auth.initialized = false;
    const restoring = await mount();
    expect(body(restoring.container.querySelector('[role="status"][aria-busy="true"]'))).toContain('flow-root');

    mocks.auth.status = 'authenticated';
    mocks.auth.initialized = true;
    mocks.get.mockReturnValue(new Promise(() => undefined));
    const waiting = await mount();
    const skeleton = waiting.container.querySelector('[aria-busy="true"]:not([role])');
    expect(skeleton?.className).toContain('mt-4');
    expect(body(skeleton)).toContain('flow-root');

    mocks.get.mockResolvedValue([ORDER_UNREAD]);
    const list = await mount();
    expect(body(list.container.querySelector('ul'))).toContain('flow-root');
  });

  it('đang khôi phục phiên: chưa gọi API (mở từ liên kết thông báo)', async () => {
    mocks.auth.status = 'idle';
    mocks.auth.initialized = false;
    await mount();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('khách chưa đăng nhập: lời mời đăng nhập quay lại đúng trang, không gọi API', async () => {
    mocks.auth.status = 'idle';
    mocks.auth.user = null;
    const { container } = await mount();
    expect(container.querySelector('a[href*="/dang-nhap"]')?.getAttribute('href')).toContain(encodeURIComponent('/tai-khoan/thong-bao'));
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('mất kết nối lúc khôi phục phiên: nói đúng chuyện đó, không mời đăng nhập', async () => {
    mocks.auth.status = 'idle';
    mocks.auth.sessionUnavailable = true;
    const { container } = await mount();
    expect(container.textContent).toContain('Không kết nối được với Tubu Tree');
    expect(container.querySelector('a[href*="/dang-nhap"]')).toBeNull();
  });

  it('lỗi tải: "Thử lại" gọi lại API', async () => {
    mocks.get.mockRejectedValueOnce(new Error('boom')).mockResolvedValue([POINTS_READ]);
    const { container } = await mount();
    click(byText(container, 'button', 'Thử lại'));
    await flush(6);
    expect(listCalls()).toHaveLength(2);
    expect(container.textContent).toContain('Bạn nhận thêm 50 điểm Xanh');
  });

  it('mỗi tin là một nút; chỉ tin chưa đọc có dấu "chưa đọc"; không lỗi a11y', async () => {
    const { container } = await mount();
    expect(rowOf(container, 'Đơn TT001 đã được xác nhận').querySelector('[aria-label="chưa đọc"]')).not.toBeNull();
    expect(rowOf(container, 'Bạn nhận thêm 50 điểm Xanh').querySelector('[aria-label="chưa đọc"]')).toBeNull();
    expect(unnamedControls(container)).toEqual([]);
    expect(smallTouchTargets(container)).toEqual([]);
  });

  it('danh sách và tin hiển thị tiêu đề nhóm và thời gian tương đối', async () => {
    const { container } = await mount();
    expect(rowOf(container, 'Đơn TT001 đã được xác nhận').textContent).toContain('Cập nhật đơn hàng');
    expect(rowOf(container, 'Đơn TT001 đã được xác nhận').textContent).toContain('5 phút trước');
  });
});

describe('/tai-khoan/thong-bao: chi tiết', () => {
  it('chạm tin chưa đọc: đánh dấu đã đọc (POST đúng đường dẫn) và mở chi tiết', async () => {
    const { container } = await mount();
    const d = await openRow(container, 'Đơn TT001 đã được xác nhận');
    expect(mocks.post).toHaveBeenCalledWith('/me/notifications/n1/read');
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(d.querySelector('h2')?.textContent).toBe('Chi tiết thông báo');
    expect(d.textContent).toContain('Cập nhật đơn hàng');
    expect(d.textContent).toContain('Đơn TT001 đã được xác nhận');
  });

  it('tin có payload.card: dòng vẽ thẻ (tiêu đề + con số lớn), không lặp câu chữ; không phát sinh request ngoài danh sách', async () => {
    mocks.get.mockResolvedValue([
      { id: 'n7', templateCode: 'EXTERNAL_POINTS_PENDING', payload: { body: 'Bạn có 300 điểm đang chờ cộng', data: {}, card: { kind: 'points', state: 'pending', title: 'Điểm Xanh đang chờ cộng', points: '300', expectedDate: '2026-12-09' } }, status: 'SENT', sentAt: SENT_AT },
      POINTS_READ,
    ]);
    const { container } = await mount();
    const card = container.querySelector('[data-testid="notification-card"]');
    expect(card?.textContent).toContain('300 điểm');
    expect(card?.textContent).toContain('Dự kiến cộng ngày 09/12/2026');
    expect(container.textContent).toContain('Điểm Xanh đang chờ cộng');
    expect(container.textContent).not.toContain('Bạn có 300 điểm đang chờ cộng');
    expect(container.querySelectorAll('[data-testid="notification-card"]')).toHaveLength(1);
    expect(container.textContent).toContain('Bạn nhận thêm 50 điểm Xanh');
    expect(container.querySelector('li img')).toBeNull();
    expect(mocks.get.mock.calls.every(([p]) => typeof p === 'string' && !/image|cloudinary/i.test(p))).toBe(true);
  });

  it('tin huỷ có thẻ (cờ notify.cards_enabled bật): chạm một lần là tới đơn, câu hoàn tiền vẫn đọc được ở danh sách', async () => {
    const body = 'Đơn TB1 đã huỷ. Tubu hoàn 50.000đ vào Ví Tubu.';
    mocks.get.mockResolvedValue([
      { id: 'n9', templateCode: 'ORDER_CANCELLED', payload: { body, data: { order_code: 'TB1' }, card: { kind: 'order', state: 'cancelled', title: 'Đơn đã huỷ', orderCode: 'TB1' } }, status: 'SENT', sentAt: SENT_AT },
    ]);
    const { container } = await mount();
    expect(container.textContent).toContain(body);
    click(byText(container, 'span', 'Đơn đã huỷ')!.closest('button')!);
    await flush(3);
    expect(mocks.push).toHaveBeenCalledWith(expect.stringContaining('TB1'));
  });

  it('card hỏng (sai khuôn): dòng vẽ câu chữ như cũ', async () => {
    mocks.get.mockResolvedValue([
      { id: 'n8', templateCode: 'EXTERNAL_POINTS_PENDING', payload: { body: 'Bạn có 300 điểm đang chờ cộng', data: {}, card: { kind: 'points', state: 'pending', title: 'T', points: '<b>' } }, status: 'SENT', sentAt: SENT_AT },
    ]);
    const { container } = await mount();
    expect(container.querySelector('[data-testid="notification-card"]')).toBeNull();
    expect(container.textContent).toContain('Bạn có 300 điểm đang chờ cộng');
  });

  it('chạm tin "Tubu Tree trả lời bạn": đánh dấu đã đọc và vào thẳng trang chat web, không mở chi tiết', async () => {
    mocks.get.mockResolvedValue([
      { id: 'n5', templateCode: 'SUPPORT_CHAT_REPLY', payload: { body: 'Tubu Tree đã trả lời bạn: Dạ shop kiểm tra ạ', data: { route: '/chat' } }, status: 'SENT', sentAt: SENT_AT },
    ]);
    const { container } = await mount();
    click(rowOf(container, 'Dạ shop kiểm tra ạ'));
    await flush(4);
    expect(mocks.post).toHaveBeenCalledWith('/me/notifications/n5/read');
    expect(mocks.push).toHaveBeenCalledWith('/ho-tro/chat');
    expect(dialog()).toBeNull();
  });

  it('đánh dấu đã đọc xong: sửa thẳng cache danh sách (không nạp lại), chỉ làm mới summary', async () => {
    const { container } = await mount();
    expect(rowOf(container, 'Đơn TT001 đã được xác nhận').querySelector('[aria-label="chưa đọc"]')).not.toBeNull();
    await openRow(container, 'Đơn TT001 đã được xác nhận');
    // Máy chủ giả vẫn trả tin ở trạng thái chưa đọc: dấu chỉ có thể tắt nhờ sửa cache, không phải nhờ nạp lại.
    expect(listCalls()).toHaveLength(1);
    expect(rowOf(container, 'Đơn TT001 đã được xác nhận').querySelector('[aria-label="chưa đọc"]')).toBeNull();
    expect(mocks.get.mock.calls.filter(([p]) => p === '/me/summary')).toHaveLength(2);
    expect(mocks.get.mock.calls.filter(([p]) => p === '/me/notifications/unread-count')).toHaveLength(0);
  });

  it('chạm tin đã đọc: không gọi đánh dấu đã đọc', async () => {
    const { container } = await mount();
    await openRow(container, 'Bạn nhận thêm 50 điểm Xanh');
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('nút Đóng trong chi tiết đóng hộp thoại', async () => {
    const { container } = await mount();
    const d = await openRow(container, 'Đơn TT001 đã được xác nhận');
    click(d.querySelector('button[aria-label="Đóng"]'));
    await flush(2);
    expect(dialog()).toBeNull();
  });

  it('tin đơn hàng: nút "Xem chi tiết đơn hàng" là link tới route web của đơn, bấm thì đóng chi tiết', async () => {
    const { container } = await mount();
    const d = await openRow(container, 'Đơn TT001 đã được xác nhận');
    const link = byText(d, 'a', 'Xem chi tiết đơn hàng')!;
    expect(link.getAttribute('href')).toBe('/tai-khoan/don-hang/TT001');
    click(link);
    await flush(2);
    expect(dialog()).toBeNull();
  });

  it('tin không có nút (chỉ điểm): chi tiết không có link hành động', async () => {
    mocks.get.mockResolvedValue([OPS]);
    const { container } = await mount();
    const d = await openRow(container, 'Gomdon lỗi');
    expect(d.querySelector('a')).toBeNull();
  });
});

describe('/tai-khoan/thong-bao: nhắc mua lại (REORDER_REMINDER)', () => {
  const PURCHASED = {
    variationId: 'v1', productId: 'p1', slug: 'dau-goi', productName: 'Dầu gội', variationName: '500ml', brand: 'Tubu', thumbnail: null,
    price: 90000, salePrice: null, stock: 5, inStock: true, timesBought: 3, lastPurchasedAt: '2026-09-01T00:00:00Z',
  };
  const CART = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 199000, itemCount: 1 };
  const route = (items: unknown[] | Error) =>
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/me/purchased-items') {
        if (items instanceof Error) throw items;
        return { items, nextCursor: null };
      }
      return [REMINDER];
    });
  const open = async () => {
    const { container } = await mount();
    const d = await openRow(container, 'Dầu gội sắp hết');
    return { container, d, cta: byText(d, 'button', 'Mua lại ngay') as HTMLElement };
  };
  const lookups = () => mocks.get.mock.calls.filter(([p]) => p === '/me/purchased-items');

  it('nút "Mua lại ngay" là nút (không phải liên kết cứng) vì phải tra sản phẩm trước', async () => {
    route([PURCHASED]);
    const { d, cta } = await open();
    expect(cta).not.toBeNull();
    expect(byText(d, 'a', 'Mua lại ngay')).toBeNull();
  });

  it('còn mua được: tra đúng variation, đóng chi tiết, mở sheet 1 sản phẩm; thêm vào giỏ gửi addSource reorder_notification', async () => {
    route([PURCHASED]);
    mocks.post.mockResolvedValue(CART);
    const { cta } = await open();
    click(cta);
    // Tra cứu xong mới đóng chi tiết và mở sheet; nút "Thêm vào giỏ" của sheet `disabled` cho tới khi giỏ tải xong (`cartReady`) nên bấm sớm là bấm vào nút khoá và không gửi gì.
    // Máy chậm thì `flush` cố định chưa đủ nhịp: chờ đúng trạng thái cuối (chi tiết đã đóng, nút mở khoá, hết aria-busy) rồi mới bấm.
    const addButton = () => byText(dialog() ?? document.body, 'button', 'Thêm vào giỏ (1)') as HTMLButtonElement | null;
    await waitFor(() => {
      expect(dialog()?.textContent).not.toContain('Chi tiết thông báo');
      expect(addButton()).not.toBeNull();
      expect(addButton()!.disabled).toBe(false);
      expect(addButton()!.getAttribute('aria-busy')).toBeNull();
    });
    expect(lookups()).toHaveLength(1);
    expect(lookups()[0]![1]).toEqual({ query: { variationId: 'v1', limit: 1 } });
    expect(dialog()?.textContent).toContain('Dầu gội');
    click(addButton());
    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/cart/items', { variationId: 'v1', quantity: 1, addSource: 'reorder_notification' }, { headers: { 'Idempotency-Key': expect.any(String) } }),
    );
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('API trả sản phẩm khác (bỏ qua bộ lọc) → không mở sheet sai SP, điều hướng dự phòng', async () => {
    route([{ ...PURCHASED, variationId: 'v-other' }]);
    const { cta } = await open();
    click(cta);
    await flush(6);
    expect(mocks.push).toHaveBeenCalledWith('/san-pham/dau-goi');
    expect(document.body.textContent).not.toContain('Thêm vào giỏ');
  });

  it('hết hàng, lỗi tra cứu hoặc thiếu variation_id → điều hướng dự phòng', async () => {
    route([{ ...PURCHASED, stock: 0, inStock: false }]);
    click((await open()).cta);
    await flush(6);
    expect(mocks.push).toHaveBeenLastCalledWith('/san-pham/dau-goi');

    mocks.push.mockReset();
    route(new Error('404'));
    click((await open()).cta);
    await flush(6);
    expect(mocks.push).toHaveBeenLastCalledWith('/san-pham/dau-goi');

    mocks.push.mockReset();
    mocks.get.mockReset().mockResolvedValue([{ ...REMINDER, id: 'n5', payload: { body: 'Dầu gội sắp hết', data: { product_slug: 'dau-goi' } } }]);
    click((await open()).cta);
    await flush(6);
    expect(lookups()).toHaveLength(0);
    expect(mocks.push).toHaveBeenLastCalledWith('/san-pham/dau-goi');
  });

  it('chạm đúp "Mua lại ngay" ngay trong một nhịp render → chỉ một lần tra cứu', async () => {
    route([PURCHASED]);
    const { cta } = await open();
    act(() => {
      cta.click();
      cta.click();
    });
    await flush(6);
    expect(lookups()).toHaveLength(1);
  });

  it('đang tra cứu: nút hiện vòng xoay; đóng chi tiết trước khi tra xong → không mở sheet, không điều hướng', async () => {
    let resolve!: (v: unknown) => void;
    const pending = new Promise((r) => {
      resolve = r;
    });
    mocks.get.mockImplementation(async (path: string) => (path === '/me/purchased-items' ? pending : [REMINDER]));
    const { cta } = await open();
    click(cta);
    await flush(2);
    expect(cta.querySelector('svg.animate-spin')).not.toBeNull();
    expect(cta.getAttribute('aria-disabled')).toBe('true');
    expect(cta.getAttribute('aria-busy')).toBe('true');
    expect(cta.hasAttribute('disabled')).toBe(false);
    const close = dialog()!.querySelector<HTMLElement>('button[aria-label*="Đóng"], button[aria-label*="đóng"]');
    expect(close).not.toBeNull();
    click(close!);
    await flush(4);
    await act(async () => {
      resolve({ items: [PURCHASED], nextCursor: null });
    });
    await flush(6);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('Thêm vào giỏ');
  });

  it('thêm đủ từ thông báo: sheet đóng và trang báo "Đã thêm 1 món vào giỏ" kèm lối vào giỏ', async () => {
    route([PURCHASED]);
    mocks.post.mockResolvedValue(CART);
    const { container, cta } = await open();
    const live = container.querySelector('[role="status"]');
    expect(live).not.toBeNull();
    expect(live?.textContent).toBe('');
    click(cta);
    await flush(6);
    click(byText(dialog()!, 'button', 'Thêm vào giỏ (1)'));
    await flush(6);
    expect(dialog()).toBeNull();
    const status = container.querySelector('[role="status"]');
    expect(status).toBe(live);
    expect(status?.className).toContain('fixed');
    expect(status?.textContent).toContain('Đã thêm 1 món vào giỏ');
    expect(status?.querySelector('a')?.getAttribute('href')).toBe('/gio-hang');
  });
});

describe('/tai-khoan/thong-bao: tin "Đã giao" kèm lời mời đánh giá (ORDER_DELIVERED_REVIEW)', () => {
  const REVIEW_MULTI = {
    id: 'n10',
    templateCode: 'ORDER_DELIVERED_REVIEW',
    payload: { body: 'Đơn TT002 đã giao, bạn thấy hàng thế nào?', data: { order_code: 'TT002' } },
    status: 'SENT',
    sentAt: SENT_AT,
  };
  const REVIEW_ONE = {
    ...REVIEW_MULTI,
    id: 'n11',
    payload: { body: 'Đơn TT002 đã giao, bạn thấy Dầu gội thế nào?', data: { order_code: 'TT002', order_id: 'o-2', product_slug: 'dau-goi' } },
  };
  const DELIVERED = {
    ...REVIEW_MULTI,
    id: 'n12',
    templateCode: 'ORDER_DELIVERED',
    payload: { body: 'Đơn TT002 đã giao thành công', data: { order_code: 'TT002' } },
  };
  const CART = { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 199000, itemCount: 3 };
  const line = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    variationId: `v-${id}`,
    productName: `SP ${id}`,
    productSlug: `sp-${id}`,
    variationName: '',
    unitPrice: 60000,
    quantity: 1,
    total: 60000,
    backorderedQty: 0,
    flashActive: false,
    stock: 9,
    available: true,
    ...over,
  });
  const ORDER = { id: 'o-2', code: 'TT002', status: 'DELIVERED', items: [line('oi1', { quantity: 2, total: 120000 }), line('oi2')] };
  const repurchaseCalls = () => mocks.post.mock.calls.filter(([p]) => typeof p === 'string' && p.endsWith('/repurchase'));
  const open = async (n: Record<string, unknown>) => {
    mocks.get.mockResolvedValue([n]);
    const { container } = await mount();
    const d = await openRow(container, String((n.payload as { body: string }).body));
    return { container, d, cta: byText(d, 'button', 'Mua lại đơn này') as HTMLElement };
  };

  it('nhiều món chờ đánh giá: nút chính "Viết đánh giá" là link về chi tiết đơn kèm ?review=1', async () => {
    const { d } = await open(REVIEW_MULTI);
    const link = byText(d, 'a', 'Viết đánh giá')!;
    expect(link.getAttribute('href')).toBe('/tai-khoan/don-hang/TT002?review=1');
    click(link);
    await flush(2);
    expect(dialog()).toBeNull();
  });

  it('một món chờ đánh giá (có product_slug + order_id): "Viết đánh giá" mở thẳng form đánh giá của món đó', async () => {
    const { d } = await open(REVIEW_ONE);
    expect(byText(d, 'a', 'Viết đánh giá')!.getAttribute('href')).toBe('/san-pham/dau-goi?danh-gia=o-2#danh-gia');
  });

  it('"Mua lại đơn này": tra đơn rồi gửi mọi dòng (orderItemId + số lượng cũ) một lần, xong thì sang giỏ', async () => {
    mocks.fetchOrder.mockResolvedValue(ORDER);
    mocks.post.mockImplementation(async (path: string) =>
      path.endsWith('/repurchase')
        ? {
            ...CART,
            cart: CART,
            results: [
              { orderItemId: 'oi1', status: 'added', addedQuantity: 2 },
              { orderItemId: 'oi2', status: 'added', addedQuantity: 1 },
            ],
          }
        : { ok: true, count: 1 },
    );
    const { cta } = await open(REVIEW_MULTI);
    click(cta);
    await flush(8);
    expect(mocks.fetchOrder).toHaveBeenCalledTimes(1);
    expect(mocks.fetchOrder).toHaveBeenCalledWith('TT002');
    expect(repurchaseCalls()).toHaveLength(1);
    expect(repurchaseCalls()[0]).toEqual([
      '/orders/TT002/repurchase',
      {
        items: [
          { orderItemId: 'oi1', quantity: 2 },
          { orderItemId: 'oi2', quantity: 1 },
        ],
        addSource: 'repurchase',
      },
      { headers: { 'Idempotency-Key': expect.any(String) } },
    ]);
    expect(mocks.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('tra đơn lỗi: báo lỗi ngay trong chi tiết (role=alert), không gửi mua lại, không sang giỏ', async () => {
    mocks.fetchOrder.mockRejectedValue(new Error('boom'));
    const { d, cta } = await open(REVIEW_MULTI);
    click(cta);
    await flush(8);
    expect(repurchaseCalls()).toHaveLength(0);
    expect(mocks.push).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
    expect(d.querySelector('[role="alert"]')?.textContent).toContain('Có chút trục trặc');
    expect(cta.getAttribute('aria-busy')).toBeNull();
  });

  it('chạm đúp "Mua lại đơn này" ngay trong một nhịp render → chỉ một lần tra đơn', async () => {
    mocks.fetchOrder.mockResolvedValue(ORDER);
    mocks.post.mockResolvedValue({ ...CART, cart: CART, results: [] });
    const { cta } = await open(REVIEW_MULTI);
    act(() => {
      cta.click();
      cta.click();
    });
    await flush(8);
    expect(mocks.fetchOrder).toHaveBeenCalledTimes(1);
  });

  it('tin nhắc đánh giá (REVIEW_REQUEST): không có nút "Mua lại đơn này"', async () => {
    const request = await open({
      ...DELIVERED,
      id: 'n13',
      templateCode: 'REVIEW_REQUEST',
      payload: { body: 'Mời bạn đánh giá đơn TT002', data: { order_code: 'TT002' } },
    });
    expect(request.cta).toBeNull();
    expect(mocks.fetchOrder).not.toHaveBeenCalled();
  });
});

describe('/tai-khoan/thong-bao: Đọc tất cả', () => {
  it('có tin chưa đọc: bấm gọi API một lần, mọi tin chuyển sang đã đọc trong cache, không nạp lại danh sách', async () => {
    const { container } = await mount();
    expect(container.querySelectorAll('[aria-label="chưa đọc"]')).toHaveLength(1);
    click(byText(container, 'button', 'Đọc tất cả'));
    await flush(6);
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith('/me/notifications/read-all');
    expect(listCalls()).toHaveLength(1);
    expect(container.querySelectorAll('[aria-label="chưa đọc"]')).toHaveLength(0);
  });

  it('không còn tin chưa đọc hoặc danh sách trống: ẩn nút', async () => {
    mocks.get.mockResolvedValue([POINTS_READ]);
    const read = await mount();
    expect(byText(read.container, 'button', 'Đọc tất cả')).toBeNull();
    mocks.get.mockResolvedValue([]);
    const empty = await mount();
    expect(byText(empty.container, 'button', 'Đọc tất cả')).toBeNull();
  });
});

describe('/tai-khoan/thong-bao: E-84 tải thêm tin', () => {
  const rows = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `p${from + i}`, templateCode: 'POINTS_EARNED', payload: { body: `Tin số ${from + i}` }, status: 'READ',
      sentAt: new Date(Date.UTC(2026, 9, 28, 3, 0, 0) - (from + i) * 1000).toISOString(),
    }));

  it('trang đầu xin 20 tin; đủ 20 thì có "Xem thêm", bấm nạp trang 2 theo con trỏ của tin cuối, hết thì ẩn nút', async () => {
    const first = rows(0, 20);
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/me/summary') return summaryOf(0);
      return listCalls().length === 1 ? first : rows(20, 5);
    });
    const { container } = await mount();
    expect(listCalls()[0]).toEqual(['/me/notifications', { query: { limit: 20 } }]);
    expect(container.textContent).toContain('Tin số 0');
    click(byText(container, 'button', 'Xem thêm'));
    await flush(6);
    expect(listCalls()[1]).toEqual(['/me/notifications', { query: { before: first[19]!.sentAt, beforeId: 'p19', limit: 20 } }]);
    expect(container.textContent).toContain('Tin số 24');
    expect(container.textContent).toContain('Tin số 0');
    expect(byText(container, 'button', 'Xem thêm')).toBeNull();
  });

  it('trang đầu ít hơn 20 tin: không có "Xem thêm"', async () => {
    mocks.get.mockResolvedValue(rows(0, 3));
    const { container } = await mount();
    expect(byText(container, 'button', 'Xem thêm')).toBeNull();
  });
});

describe('/tai-khoan/thong-bao: nút theo loại tin (E-4, E-5, E-32, E-81, E-90)', () => {
  const tin = (templateCode: string, body: string, data?: Record<string, string>) => ({ id: `t-${templateCode}`, templateCode, payload: { body, data }, status: 'READ', sentAt: SENT_AT });
  const linkOf = async (item: ReturnType<typeof tin>, label: string) => {
    mocks.get.mockResolvedValue([item]);
    const { container } = await mount();
    const d = await openRow(container, item.payload.body);
    return { d, link: byText(d, 'a', label) };
  };

  it('tin cho chủ gian hàng: "Mở đơn cần xử lý" tới /merchant?tab=fulfil, không có nút xem đơn', async () => {
    const { d, link } = await linkOf(tin('MERCHANT_ORDER_NEW', 'Gian hàng của bạn có đơn mới TB1', { order_code: 'TB1' }), 'Mở đơn cần xử lý');
    expect(link?.getAttribute('href')).toBe('/merchant?tab=fulfil');
    expect(byText(d, 'a', 'Xem chi tiết đơn hàng')).toBeNull();
    expect(d.textContent).toContain('Gian hàng đối tác');
  });

  it('tin hoa hồng: tiêu đề "Hoa hồng CTV", "Xem hoa hồng" giữ ?tab=commission sang /ctv', async () => {
    const { link } = await linkOf(tin('COMMISSION_NEW', 'Có đơn mới từ link của bạn'), 'Xem hoa hồng');
    expect(link?.getAttribute('href')).toBe('/ctv?tab=commission');
  });

  it('tin hạng: "Xem cách giữ hạng" tới trang Điểm Xanh', async () => {
    const { d, link } = await linkOf(tin('TIER_DROP_NOTICE', 'Hạng Vàng của bạn được giữ đến 30/11'), 'Xem cách giữ hạng');
    expect(link?.getAttribute('href')).toBe('/tai-khoan/diem-xanh');
    expect(d.textContent).toContain('Hạng thành viên');
  });

  it('tin mời đánh giá có order_id: "Viết đánh giá" mở thẳng form (tham số danh-gia), tiêu đề "Mời đánh giá"', async () => {
    const { d, link } = await linkOf(tin('REVIEW_REQUEST', 'Đơn TT001 đã đến tay bạn.', { order_code: 'TT001', order_id: 'o1', product_slug: 'sua-tam' }), 'Viết đánh giá');
    expect(link?.getAttribute('href')).toBe('/san-pham/sua-tam?danh-gia=o1#danh-gia');
    expect(d.textContent).toContain('Mời đánh giá');
    expect(byText(d, 'a', 'Xem chi tiết đơn hàng')).toBeNull();
  });

  it('tin mời đánh giá cũ (thiếu order_id): "Viết đánh giá" về chi tiết đơn', async () => {
    const { link } = await linkOf(tin('REVIEW_REQUEST', 'Đơn TT001 đã đến tay bạn.', { order_code: 'TT001', product_slug: 'sua-tam' }), 'Viết đánh giá');
    expect(link?.getAttribute('href')).toBe('/tai-khoan/don-hang/TT001');
  });

  it('mua chung thành công có product_slug: "Dùng mã, mua ngay" mở sản phẩm', async () => {
    const { link } = await linkOf(tin('GROUP_BUY_SUCCESS', 'Nhóm mua chung đã đủ người!', { product_slug: 'nuoc-rua-chen' }), 'Dùng mã, mua ngay');
    expect(link?.getAttribute('href')).toBe('/san-pham/nuoc-rua-chen');
  });

  it('cảnh báo cầu nối Zalo: "Mở Chat CSKH" tới tab Chat CSKH của trang quản trị', async () => {
    const { link } = await linkOf(tin('OPS_ZALO_BRIDGE_DOWN', 'Cầu nối Zalo mất kết nối'), 'Mở Chat CSKH');
    expect(link?.getAttribute('href')).toBe('/admin?tab=supportChat');
  });
});

describe('/tai-khoan/thong-bao: đếm chưa đọc của cả hộp thư và lỗi "Xem thêm"', () => {
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `p${i}`, templateCode: 'POINTS_EARNED', payload: { body: `Tin số ${i}` }, status: 'READ',
      sentAt: new Date(Date.UTC(2026, 9, 28, 3, 0, 0) - i * 1000).toISOString(),
    }));
  const route = (count: number | null, extra?: (path: string) => unknown) =>
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/me/summary') {
        if (count === null) throw new Error('chưa có');
        return summaryOf(count);
      }
      return extra?.(path) ?? rows(20);
    });

  it('20 tin trang đầu đều đã đọc nhưng máy chủ báo còn 3 tin chưa đọc: vẫn có "Đọc tất cả", bấm thì gọi đọc hết', async () => {
    route(3);
    const { container } = await mount();
    click(byText(container, 'button', 'Đọc tất cả'));
    await flush(6);
    expect(mocks.post).toHaveBeenCalledWith('/me/notifications/read-all');
  });

  it('đọc một tin: summary được làm mới và số về 0 ngay (nút "Đọc tất cả" biến mất)', async () => {
    let unread = 1;
    mocks.get.mockImplementation(async (path: string) => (path === '/me/summary' ? summaryOf(unread) : [ORDER_UNREAD, POINTS_READ]));
    mocks.post.mockImplementation(async () => {
      unread = 0;
      return { ok: true };
    });
    const { container } = await mount();
    expect(byText(container, 'button', 'Đọc tất cả')).not.toBeNull();
    click(rowOf(container, 'Đơn TT001 đã được xác nhận'));
    await flush(8);
    expect(mocks.post).toHaveBeenCalledWith('/me/notifications/n1/read');
    expect(byText(container, 'button', 'Đọc tất cả')).toBeNull();
  });

  it('summary lỗi: không hiện số sai, lùi về đếm trong danh sách đã tải', async () => {
    route(null);
    const allRead = await mount();
    expect(allRead.container.textContent).toContain('Tin số 0');
    expect(byText(allRead.container, 'button', 'Đọc tất cả')).toBeNull();
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/me/summary') throw new Error('chưa có');
      return [ORDER_UNREAD, POINTS_READ];
    });
    const withUnread = await mount();
    expect(byText(withUnread.container, 'button', 'Đọc tất cả')).not.toBeNull();
  });

  it('summary trong cache còn tươi (Trang chủ vừa tải, staleTime 10 giây) vẫn tải lại khi mở trang: tin mới chưa đọc hiện "Đọc tất cả"', async () => {
    mocks.get.mockImplementation(async (path: string) => (path === '/me/summary' ? summaryOf(1) : [ORDER_UNREAD, POINTS_READ]));
    const qc = new TubuQueryClient({ defaultOptions: { queries: { retry: false, staleTime: 10_000 }, mutations: { retry: false } } });
    qc.setQueryData(['me-summary'], summaryOf(0));
    const r = render(<NotificationsPage />, qc);
    mounted.push(r);
    await flush(8);
    expect(mocks.get.mock.calls.filter(([p]) => p === '/me/summary')).toHaveLength(1);
    expect(byText(r.container, 'button', 'Đọc tất cả')).not.toBeNull();
  });

  it('máy chủ báo 0 chưa đọc: ẩn nút', async () => {
    route(0);
    const { container } = await mount();
    expect(container.textContent).toContain('Tin số 0');
    expect(byText(container, 'button', 'Đọc tất cả')).toBeNull();
  });

  it('"Xem thêm" lỗi: báo bằng role=alert, giữ danh sách và nút để thử lại', async () => {
    let listCalls = 0;
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/me/summary') return summaryOf(0);
      listCalls += 1;
      if (listCalls === 1) return rows(20);
      throw new Error('mạng');
    });
    const { container } = await mount();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    click(byText(container, 'button', 'Xem thêm'));
    await flush(6);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Không tải thêm được thông báo. Bạn thử lại nhé.');
    expect(container.textContent).toContain('Tin số 0');
    expect(byText(container, 'button', 'Xem thêm')).not.toBeNull();
  });
});

describe('/tai-khoan/thong-bao: F10 đánh dấu đã đọc không nạp lại mọi trang đã cuộn', () => {
  const page = (from: number, unreadAt?: number) =>
    Array.from({ length: 20 }, (_, i) => ({
      id: `q${from + i}`,
      templateCode: 'POINTS_EARNED',
      payload: { body: `Tin số ${from + i}` },
      status: from + i === unreadAt ? 'SENT' : 'READ',
      sentAt: new Date(Date.UTC(2026, 9, 28, 3, 0, 0) - (from + i) * 1000).toISOString(),
    }));
  let unread = 1;
  const dots = (c: HTMLElement) => c.querySelectorAll('[aria-label="chưa đọc"]');
  const summaryCalls = () => mocks.get.mock.calls.filter(([p]) => p === '/me/summary');

  beforeEach(() => {
    unread = 1;
    mocks.post.mockImplementation(async () => {
      unread = 0;
      return { ok: true, count: 1 };
    });
    mocks.get.mockImplementation(async (path: string, opts?: { query?: { beforeId?: string } }) => {
      if (path === '/me/summary') return summaryOf(unread);
      const beforeId = opts?.query?.beforeId;
      if (!beforeId) return page(0);
      return beforeId === 'q19' ? page(20) : page(40, 45);
    });
  });

  async function scrollThreePages() {
    const r = await mount();
    click(byText(r.container, 'button', 'Xem thêm'));
    await flush(6);
    expect(r.container.textContent).toContain('Tin số 20');
    click(byText(r.container, 'button', 'Xem thêm'));
    await flush(6);
    expect(r.container.textContent).toContain('Tin số 45');
    // Chỉ đếm lời gọi từ lúc khách đọc tin trở đi.
    mocks.get.mockClear();
    return r;
  }

  it('đọc một tin ở trang 3: không gọi lại /me/notifications, tin chuyển sang đã đọc, summary làm mới', async () => {
    const { container } = await scrollThreePages();
    expect(dots(container)).toHaveLength(1);
    click(rowOf(container, 'Tin số 45'));
    await flush(8);
    expect(mocks.post).toHaveBeenCalledWith('/me/notifications/q45/read');
    expect(listCalls()).toHaveLength(0);
    expect(summaryCalls()).toHaveLength(1);
    expect(mocks.get.mock.calls).toHaveLength(1);
    expect(dots(container)).toHaveLength(0);
    expect(byText(container, 'button', 'Đọc tất cả')).toBeNull();
  });

  it('"Đọc tất cả" sau khi cuộn ba trang: không gọi lại /me/notifications, mọi dấu chưa đọc tắt', async () => {
    const { container } = await scrollThreePages();
    click(byText(container, 'button', 'Đọc tất cả'));
    await flush(8);
    expect(mocks.post).toHaveBeenCalledWith('/me/notifications/read-all');
    expect(listCalls()).toHaveLength(0);
    expect(summaryCalls()).toHaveLength(1);
    expect(dots(container)).toHaveLength(0);
  });

  it('lệnh đọc một tin hỏng: nạp lại danh sách để khớp máy chủ, không báo lỗi', async () => {
    mocks.post.mockRejectedValue(new Error('mạng'));
    mocks.get.mockImplementation(async (path: string) => (path === '/me/summary' ? summaryOf(1) : [ORDER_UNREAD, POINTS_READ]));
    const { container } = await mount();
    click(rowOf(container, 'Đơn TT001 đã được xác nhận'));
    await flush(8);
    expect(listCalls()).toHaveLength(2);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('lệnh "Đọc tất cả" hỏng: nạp lại danh sách để khớp máy chủ, tin vẫn chưa đọc', async () => {
    mocks.post.mockRejectedValue(new Error('mạng'));
    mocks.get.mockImplementation(async (path: string) => (path === '/me/summary' ? summaryOf(1) : [ORDER_UNREAD, POINTS_READ]));
    const { container } = await mount();
    click(byText(container, 'button', 'Đọc tất cả'));
    await flush(8);
    expect(listCalls()).toHaveLength(2);
    expect(dots(container)).toHaveLength(1);
  });
});

describe('/tai-khoan/thong-bao: F10 đọc tin lúc đang nạp thêm trang', () => {
  it('có lần nạp đang chạy khi lệnh đọc xong thì danh sách được nạp lại, bản cũ không ghi đè tin vừa đọc', async () => {
    const first = Array.from({ length: 20 }, (_, i) => ({
      id: `r${i}`,
      templateCode: i === 0 ? 'ORDER_CONFIRMED' : 'POINTS_EARNED',
      payload: { body: `Tin r${i}`, ...(i === 0 ? { data: { order_code: 'TT009' } } : {}) },
      status: i === 0 ? 'SENT' : 'READ',
      sentAt: new Date(Date.UTC(2026, 9, 28, 3, 0, 0) - i * 1000).toISOString(),
    }));
    let release: (v: unknown[]) => void = () => undefined;
    let firstPageCalls = 0;
    mocks.get.mockImplementation((path: string, opts?: { query?: { beforeId?: string } }) => {
      if (path === '/me/summary') return Promise.resolve(summaryOf(1));
      if (opts?.query?.beforeId) return new Promise((r) => (release = r));
      firstPageCalls += 1;
      return Promise.resolve(firstPageCalls === 1 ? first : first.map((n) => ({ ...n, status: 'READ' })));
    });
    const { container } = await mount();
    click(byText(container, 'button', 'Xem thêm'));
    click(rowOf(container, 'Tin r0'));
    await flush(8);
    expect(mocks.post).toHaveBeenCalledWith('/me/notifications/r0/read');
    expect(firstPageCalls).toBeGreaterThanOrEqual(2);
    expect(container.querySelectorAll('[aria-label="chưa đọc"]')).toHaveLength(0);
    release([]);
    await flush(4);
  });
});

describe('/tai-khoan/thong-bao: khoá đồng bộ chạm đúp (W78B)', () => {
  // Hai cú bấm trong cùng một `act`: React chưa kịp vẽ lại giữa chúng nên state `isPending` còn cũ, chỉ ref đồng bộ mới chặn được.
  const twice = (...els: HTMLElement[]) =>
    act(() => {
      for (const el of els) el.click();
    });
  const posts = (path: string) => mocks.post.mock.calls.filter(([p]) => p === path);

  it('chạm đúp cùng một tin chưa đọc trong một khung hình: chỉ một lệnh đọc', async () => {
    const { container } = await mount();
    const row = rowOf(container, 'Đơn TT001 đã được xác nhận');
    twice(row, row);
    await flush(8);
    expect(posts('/me/notifications/n1/read')).toHaveLength(1);
  });

  it('hai tin chưa đọc khác nhau chạm cùng khung hình: đọc song song, mỗi tin một lệnh', async () => {
    mocks.get.mockResolvedValue([ORDER_UNREAD, OPS]);
    const { container } = await mount();
    twice(rowOf(container, 'Đơn TT001 đã được xác nhận'), rowOf(container, 'Gomdon lỗi'));
    await flush(8);
    expect(posts('/me/notifications/n1/read')).toHaveLength(1);
    expect(posts('/me/notifications/n4/read')).toHaveLength(1);
  });

  it('"Đọc tất cả" chạm đúp trong một khung hình: chỉ một lệnh; nút bận giữ focus (aria-busy + aria-disabled, không disabled)', async () => {
    let release!: () => void;
    mocks.post.mockReturnValue(new Promise((r) => (release = () => r({ ok: true, count: 1 }))));
    const { container } = await mount();
    const all = byText(container, 'button', 'Đọc tất cả') as HTMLButtonElement;
    twice(all, all);
    await flush(3);
    expect(posts('/me/notifications/read-all')).toHaveLength(1);
    expect(all.getAttribute('aria-busy')).toBe('true');
    expect(all.getAttribute('aria-disabled')).toBe('true');
    expect(all.disabled).toBe(false);
    release();
    await flush(8);
    expect(posts('/me/notifications/read-all')).toHaveLength(1);
  });

  it('"Đọc tất cả" xong nhưng số chưa đọc mới chưa về: nút còn theo số cũ nhưng vẫn khoá, không gửi lệnh thứ hai; số về thì nút biến mất', async () => {
    let unread = 1;
    let releaseSummary!: () => void;
    let gate: Promise<void> | null = null;
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/me/summary') {
        await gate;
        return summaryOf(unread);
      }
      return [ORDER_UNREAD, POINTS_READ];
    });
    mocks.post.mockImplementation(async () => {
      unread = 0;
      return { ok: true, count: 1 };
    });
    const { container } = await mount();
    gate = new Promise<void>((r) => (releaseSummary = r));
    const all = byText(container, 'button', 'Đọc tất cả') as HTMLButtonElement;
    click(all);
    await flush(6);
    expect(posts('/me/notifications/read-all')).toHaveLength(1);
    expect(byText(container, 'button', 'Đọc tất cả')).toBe(all);
    expect(all.getAttribute('aria-busy')).toBe('true');
    click(all);
    await flush(4);
    expect(posts('/me/notifications/read-all')).toHaveLength(1);
    releaseSummary();
    await flush(8);
    expect(byText(container, 'button', 'Đọc tất cả')).toBeNull();
    expect(posts('/me/notifications/read-all')).toHaveLength(1);
  });

  it('"Đọc tất cả" lỗi: nhả khoá, bấm lại gửi lệnh lần hai', async () => {
    mocks.post.mockRejectedValueOnce(new Error('mạng')).mockResolvedValue({ ok: true, count: 1 });
    const { container } = await mount();
    click(byText(container, 'button', 'Đọc tất cả'));
    await flush(8);
    expect(posts('/me/notifications/read-all')).toHaveLength(1);
    const again = byText(container, 'button', 'Đọc tất cả') as HTMLButtonElement;
    expect(again.hasAttribute('aria-busy')).toBe(false);
    click(again);
    await flush(8);
    expect(posts('/me/notifications/read-all')).toHaveLength(2);
  });

  it('"Thử lại" ở màn lỗi tải trả refetch cho nút: chạm đúp cùng khung hình chỉ tải lại một lần, nút báo bận tới khi xong', async () => {
    let release!: (v: unknown) => void;
    mocks.get.mockRejectedValueOnce(new Error('boom')).mockImplementation(async () => new Promise((r) => (release = r)));
    const { container } = await mount();
    const retry = byText(container, 'button', 'Thử lại') as HTMLButtonElement;
    twice(retry, retry);
    await flush(3);
    expect(listCalls()).toHaveLength(2);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    release([POINTS_READ]);
    await flush(8);
    expect(container.textContent).toContain('Bạn nhận thêm 50 điểm Xanh');
    expect(listCalls()).toHaveLength(2);
  });
});

describe('/tai-khoan/thong-bao: "Xem thêm" khoá đồng bộ', () => {
  const rows = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `p${from + i}`, templateCode: 'POINTS_EARNED', payload: { body: `Tin số ${from + i}` }, status: 'READ',
      sentAt: new Date(Date.UTC(2026, 9, 28, 3, 0, 0) - (from + i) * 1000).toISOString(),
    }));
  const serve = (page2: Promise<unknown> | (() => Promise<unknown>)) => {
    mocks.get.mockImplementation(async (path: string) => {
      if (path === '/me/summary') return summaryOf(0);
      return listCalls().length === 1 ? rows(0, 20) : typeof page2 === 'function' ? page2() : page2;
    });
  };
  const more = (c: HTMLElement) => byText(c, 'button', /Xem thêm|Đang tải/) as HTMLButtonElement;

  it('hai cú bấm cùng khung hình chỉ nạp trang 2 một lần; nút báo aria-busy không `disabled` tới khi xong', async () => {
    let finish!: (v: unknown) => void;
    serve(new Promise((resolve) => { finish = resolve; }));
    const { container } = await mount();
    const b = more(container);
    await act(async () => {
      click(b);
      click(b);
    });
    expect(listCalls()).toHaveLength(2);
    expect(b.getAttribute('aria-busy')).toBe('true');
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(b.disabled).toBe(false);

    await act(async () => finish(rows(20, 5)));
    await flush(4);
    expect(container.textContent).toContain('Tin số 24');
    expect(listCalls()).toHaveLength(2);
  });

  it('cú bấm thứ hai cách cú đầu một microtask vẫn chưa vẽ lại: vẫn một lần nạp', async () => {
    serve(new Promise(() => undefined));
    const { container } = await mount();
    const b = more(container);
    await act(async () => {
      click(b);
      await Promise.resolve();
      click(b);
    });
    expect(listCalls()).toHaveLength(2);
  });

  it('mở lại trang lúc trang 2 còn đang nạp (khoá của lần dựng trước đã mất): "Xem thêm" báo khoá và bấm không nạp chồng', async () => {
    let finish!: (v: unknown) => void;
    serve(new Promise((resolve) => { finish = resolve; }));
    const client = new TubuQueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const first = render(<NotificationsPage />, client);
    await flush(6);
    click(more(first.container));
    await flush(2);
    expect(listCalls()).toHaveLength(2);
    first.unmount();

    const second = render(<NotificationsPage />, client);
    mounted.push(second);
    await flush(4);
    const b = more(second.container);
    expect(b.getAttribute('aria-disabled')).toBe('true');
    click(b);
    await flush(2);
    expect(listCalls()).toHaveLength(2);
    await act(async () => finish(rows(20, 5)));
    await flush(4);
    expect(second.container.textContent).toContain('Tin số 24');
  });

  it('nạp lỗi: nhả khoá, bấm lại nạp tiếp được', async () => {
    let n = 0;
    serve(() => (n++ === 0 ? Promise.reject(new Error('mạng')) : Promise.resolve(rows(20, 5))));
    const { container } = await mount();
    click(more(container));
    await flush(6);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(more(container).getAttribute('aria-busy')).toBeNull();
    click(more(container));
    await flush(6);
    expect(container.textContent).toContain('Tin số 24');
    expect(listCalls()).toHaveLength(3);
  });
});
