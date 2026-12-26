// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byText, click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

// mv-order: thông báo (kiểu điện thoại giống Mini App).

// Chép ý notifications-page.spec.tsx (Mini App): một h1 ở mọi trạng thái, không gọi API khi chưa có phiên, thử lại, dấu chưa đọc,
// chạm tin thì đánh dấu đã đọc và mở chi tiết, nút hành động theo template, "Đọc tất cả".

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'u1' } as Record<string, unknown> | null, status: 'authenticated' as string, initialized: true, sessionUnavailable: false, retrySession: vi.fn() },
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  push: vi.fn(),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/cart-key', () => ({ cartStorefrontSlug: () => null, useCartKey: () => ['cart', null] }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { get: mocks.get, post: mocks.post, delete: mocks.del } }));

import NotificationsPage from './page';

const SENT_AT = new Date(Date.now() - 5 * 60_000).toISOString();
const ORDER_UNREAD = {
  id: 'n1',
  templateCode: 'ORDER_CONFIRMED',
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
  const r = render(<NotificationsPage />);
  mounted.push(r);
  await flush(6);
  return r;
};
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
  mocks.del.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('thông báo như Mini App (điện thoại)', () => {
  it('"Đọc tất cả" chữ xanh không gạch chân trong dải tiêu đề; ô icon nền sage', async () => {
    const { container } = await mount();
    const readAll = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Đọc tất cả'))!;
    expect(readAll.closest('[data-page-bleed]')).not.toBeNull();
    // So từng lớp, không so chuỗi con: hai lớp dính nhau vẫn chứa chuỗi con mà Tailwind không sinh luật nào.
    const classes = readAll.className.split(/\s+/);
    expect(classes).toContain('max-md:no-underline');
    expect(classes).toContain('max-md:text-[color:var(--color-text-brand)]');
    expect(classes).toContain('-my-2.5');
    const tile = container.querySelector('li button span')!;
    expect(tile.className).toContain('max-md:bg-[var(--color-bg-subtle)]');
  });

  it('thẻ "Đánh giá món đã mua" (W146): API trả thẻ thì nằm trên danh sách và mỗi món là liên kết tới form đánh giá; cờ tắt hoặc API cũ thì không có thẻ', async () => {
    const CARD = {
      orderId: 'o1',
      orderCode: 'TB2345',
      deliveredAt: '2026-12-01T03:00:00.000Z',
      items: [{ productId: 'p1', slug: 'nuoc-rua-chen', name: 'Nước rửa chén', variationName: '500ml', thumbnail: null }],
      more: 0,
    };
    mocks.get.mockImplementation((path: string) => (path === '/me/review-reminder' ? Promise.resolve({ card: CARD }) : Promise.resolve([ORDER_UNREAD, POINTS_READ])));
    const on = await mount();
    const card = on.container.querySelector('[data-testid="review-reminder"]')!;
    expect(card).not.toBeNull();
    expect(card.querySelector('a')!.getAttribute('href')).toBe('/san-pham/nuoc-rua-chen?danh-gia=o1#danh-gia');
    expect(card.compareDocumentPosition(on.container.querySelector('ul')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    on.unmount();
    mounted = [];

    mocks.get.mockImplementation((path: string) => (path === '/me/review-reminder' ? Promise.resolve({ card: null }) : Promise.resolve([ORDER_UNREAD, POINTS_READ])));
    const off = await mount();
    expect(off.container.querySelector('[data-testid="review-reminder"]')).toBeNull();
    expect(off.container.textContent).toContain('Đơn TT001 đã được xác nhận');
  });
});

describe('hộp thông báo: nhóm, xoá tin đã đọc, xoá một tin (tubu-w135)', () => {
  const chip = (c: HTMLElement, label: string) =>
    Array.from(c.querySelectorAll<HTMLButtonElement>('[data-notification-groups] button')).find((b) => b.textContent === label)!;

  it('chip nhóm lọc trên các tin đã tải; nhóm trống có câu riêng; đủ vùng chạm và có tên', async () => {
    const { container } = await mount();
    expect(chip(container, 'Tất cả').getAttribute('aria-pressed')).toBe('true');
    click(chip(container, 'Điểm & thưởng'));
    await flush(2);
    expect(byText(container, 'button', 'Đơn TT001')).toBeNull();
    expect(byText(container, 'button', '50 điểm Xanh')).not.toBeNull();
    click(chip(container, 'Ưu đãi'));
    await flush(2);
    expect(container.querySelector('[data-notification-group-empty]')?.textContent).toContain('Chưa có thông báo nào trong nhóm này');
    click(chip(container, 'Tất cả'));
    await flush(2);
    expect(byText(container, 'button', 'Đơn TT001')).not.toBeNull();
    expect(unnamedControls(container)).toEqual([]);
    expect(smallTouchTargets(container)).toEqual([]);
  });

  const moreButton = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('[data-notification-groups] button[aria-label="Thêm thao tác"]');
  const clearRead = async (c: HTMLElement) => {
    click(moreButton(c)!);
    await flush(2);
    click(byText(dialog()!, 'button', 'Xoá tin đã đọc') as HTMLElement);
  };
  const clearCalls = () => mocks.post.mock.calls.filter(([p]) => p === '/me/notifications/clear-read');

  it('hàng lọc chỉ có chip và nút "Thêm thao tác": chip nằm trong một hàng cuộn ngang, không xuống dòng', async () => {
    const { container } = await mount();
    const bar = container.querySelector<HTMLElement>('[data-notification-groups]')!;
    const row = bar.querySelector<HTMLElement>('[role="group"][aria-label="Lọc thông báo theo nhóm"]')!;
    expect(row.className.split(/\s+/)).toContain('scroll-x');
    expect(Array.from(row.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['Tất cả', 'Đơn hàng', 'Ưu đãi', 'Điểm & thưởng']);
    expect(bar.outerHTML).not.toContain('flex-wrap');
    expect(byText(container, 'button', 'Xoá tin đã đọc')).toBeNull();
    expect(moreButton(container)).not.toBeNull();
  });

  it('không có tin đã đọc thì không có nút "Thêm thao tác"', async () => {
    mocks.get.mockResolvedValue([ORDER_UNREAD]);
    const { container } = await mount();
    expect(chip(container, 'Tất cả')).toBeDefined();
    expect(moreButton(container)).toBeNull();
  });

  it('"Xoá tin đã đọc": gọi /clear-read một lần, tin đã đọc biến mất, tin chưa đọc còn, menu đóng và nút ẩn, focus vào danh sách', async () => {
    const { container } = await mount();
    await clearRead(container);
    await flush(6);
    expect(clearCalls()).toHaveLength(1);
    expect(byText(container, 'button', '50 điểm Xanh')).toBeNull();
    expect(byText(container, 'button', 'Đơn TT001')).not.toBeNull();
    expect(dialog()).toBeNull();
    expect(moreButton(container)).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('ul'));
  });

  it('đóng menu lúc đang xoá: xoá xong focus vẫn vào danh sách, không rơi về đầu trang', async () => {
    let done!: (v: unknown) => void;
    mocks.post.mockReturnValue(new Promise((r) => { done = r; }));
    const { container } = await mount();
    moreButton(container)!.focus();
    await clearRead(container);
    await flush(2);
    click(dialog()!.querySelector<HTMLElement>('[aria-label="Đóng"]')!);
    await flush(2);
    expect(document.activeElement).toBe(moreButton(container));
    done({ ok: true, count: 1 });
    await flush(6);
    expect(moreButton(container)).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('ul'));
  });

  it('xoá xong rồi đọc một tin mới: nút "⋯" hiện lại nhưng menu không tự mở', async () => {
    const { container } = await mount();
    await clearRead(container);
    await flush(6);
    expect(moreButton(container)).toBeNull();
    await openRow(container, 'Đơn TT001');
    await flush(4);
    expect(moreButton(container)).not.toBeNull();
    expect(byText(document.body, 'button', 'Xoá tin đã đọc')).toBeNull();
  });

  it('đang xoá: menu còn mở, nút báo bận và bấm lại không gửi lệnh thứ hai', async () => {
    mocks.post.mockReturnValue(new Promise(() => undefined));
    const { container } = await mount();
    await clearRead(container);
    await flush(2);
    click(dialog()!.querySelector<HTMLButtonElement>('button[aria-busy="true"]')!);
    await flush(2);
    expect(clearCalls()).toHaveLength(1);
  });

  it('xoá một tin từ chi tiết: gọi DELETE đúng id, đóng chi tiết, tin rời danh sách', async () => {
    const { container } = await mount();
    const d = await openRow(container, 'Đơn TT001');
    click(byText(d, 'button', 'Xoá thông báo này') as HTMLElement);
    await flush(6);
    expect(mocks.del).toHaveBeenCalledWith('/me/notifications/n1');
    expect(dialog()).toBeNull();
    expect(byText(container, 'button', 'Đơn TT001')).toBeNull();
  });

  it('xoá một tin thất bại: chi tiết giữ mở, hiện lời báo trong chi tiết và tin còn trong danh sách; thử lại được', async () => {
    const { ApiError } = await import('@/lib/client-api');
    mocks.del.mockRejectedValueOnce(new ApiError('Máy chủ bận', 503, 'X'));
    const { container } = await mount();
    const d = await openRow(container, 'Đơn TT001');
    click(byText(d, 'button', 'Xoá thông báo này') as HTMLElement);
    await flush(6);
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector('[role="alert"]')?.textContent ?? '').not.toBe('');
    expect(byText(container, 'button', 'Đơn TT001')).not.toBeNull();
    click(byText(dialog()!, 'button', 'Xoá thông báo này') as HTMLElement);
    await flush(6);
    expect(mocks.del).toHaveBeenCalledTimes(2);
    expect(dialog()).toBeNull();
  });

  it('xoá tin thất bại rồi mở tin khác: lời báo cũ không theo sang chi tiết mới', async () => {
    const { ApiError } = await import('@/lib/client-api');
    mocks.del.mockRejectedValueOnce(new ApiError('Máy chủ bận', 503, 'X'));
    const { container } = await mount();
    const d = await openRow(container, 'Đơn TT001');
    click(byText(d, 'button', 'Xoá thông báo này') as HTMLElement);
    await flush(6);
    click(byText(dialog()!, 'button', 'Đóng') ?? (dialog()!.querySelector('[aria-label*="Đóng"]') as HTMLElement));
    await flush(4);
    const d2 = await openRow(container, '50 điểm Xanh');
    expect(d2.querySelector('[role="alert"]')).toBeNull();
  });

  it('"Xoá tin đã đọc" thất bại: tin còn nguyên, nút còn và có lời báo ngay cạnh', async () => {
    const { ApiError } = await import('@/lib/client-api');
    mocks.post.mockImplementation((path: string) => (path === '/me/notifications/clear-read' ? Promise.reject(new ApiError('Máy chủ bận', 503, 'X')) : Promise.resolve({})));
    const { container } = await mount();
    await clearRead(container);
    await flush(6);
    expect(byText(container, 'button', '50 điểm Xanh')).not.toBeNull();
    expect(dialog()).toBeNull();
    expect(moreButton(container)).not.toBeNull();
    expect(container.querySelector('[data-notification-groups] + [role="alert"]')?.textContent ?? '').not.toBe('');
  });

  it('"Xoá tin đã đọc" hết hạn mà máy chủ đã xoá xong: không còn tin đã đọc thì lời báo lỗi biến mất cùng nút', async () => {
    const { ApiError } = await import('@/lib/client-api');
    let listCalls = 0;
    mocks.get.mockImplementation((path: string) => (path === '/me/notifications' ? Promise.resolve(listCalls++ === 0 ? [ORDER_UNREAD, POINTS_READ] : [ORDER_UNREAD]) : Promise.resolve([ORDER_UNREAD, POINTS_READ])));
    mocks.post.mockRejectedValueOnce(new ApiError('Máy chủ bận', 503, 'X'));
    const { container } = await mount();
    await clearRead(container);
    await flush(8);
    expect(dialog()).toBeNull();
    expect(moreButton(container)).toBeNull();
    expect(container.querySelector('[data-notification-groups] + [role="alert"]')).toBeNull();
  });

  it('xoá tin thất bại, đóng chi tiết rồi mở lại đúng tin đó: lời báo cũ không hiện lại', async () => {
    const { ApiError } = await import('@/lib/client-api');
    mocks.del.mockRejectedValueOnce(new ApiError('Máy chủ bận', 503, 'X'));
    const { container } = await mount();
    const d = await openRow(container, 'Đơn TT001');
    click(byText(d, 'button', 'Xoá thông báo này') as HTMLElement);
    await flush(6);
    expect(dialog()!.querySelector('[role="alert"]')).not.toBeNull();
    click(byText(dialog()!, 'button', 'Đóng') ?? (dialog()!.querySelector('[aria-label*="Đóng"]') as HTMLElement));
    await flush(4);
    expect(dialog()).toBeNull();
    const again = await openRow(container, 'Đơn TT001');
    expect(again.querySelector('[role="alert"]')).toBeNull();
  });

  it('thẻ "Giỏ hàng đang chờ bạn" (W152): API trả thẻ thì nằm sau thanh lọc nhóm và trên danh sách, tên thẻ là h2, nêu số món/tên và nút tới giỏ; cờ tắt hoặc API cũ thì không có thẻ', async () => {
    const CARD = { itemCount: 3, names: ['Dầu gội', 'Nước rửa chén'], since: '2026-12-03T03:00:00.000Z' };
    mocks.get.mockImplementation((path: string) => (path === '/cart/waiting' ? Promise.resolve({ card: CARD }) : Promise.resolve([ORDER_UNREAD, POINTS_READ])));
    const on = await mount();
    const card = on.container.querySelector('[data-testid="cart-waiting"]')!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain('Giỏ còn 3 món: Dầu gội, Nước rửa chén và 1 món khác.');
    expect(card.querySelector('a')!.getAttribute('href')).toBe('/gio-hang');
    expect(card.compareDocumentPosition(on.container.querySelector('ul')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(on.container.querySelector('[data-notification-groups]')!.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(card.querySelector('h2')?.textContent).toBe('Giỏ hàng đang chờ bạn');
    on.unmount();
    mounted = [];

    mocks.get.mockImplementation((path: string) => (path === '/cart/waiting' ? Promise.resolve({ card: null }) : Promise.resolve([ORDER_UNREAD, POINTS_READ])));
    const off = await mount();
    expect(off.container.querySelector('[data-testid="cart-waiting"]')).toBeNull();
    expect(off.container.textContent).toContain('Đơn TT001 đã được xác nhận');
  });
});
