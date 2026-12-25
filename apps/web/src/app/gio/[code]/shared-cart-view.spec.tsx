// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CartShareLineDTO } from '@tubutree/shared-types';
import { click, flush, render, type Rendered } from '@/test-utils/dom';
import { smallTouchTargets, unnamedControls } from '@/test-utils/a11y';

const mocks = vi.hoisted(() => ({ phase: 'guest', guestCart: { enabled: true, pending: false }, post: vi.fn(), push: vi.fn(), invalidate: vi.fn(), toGuest: vi.fn(), note: vi.fn(), source: vi.fn() }));
vi.mock('@/lib/auth-phase', () => ({ useAuthPhase: () => mocks.phase }));
vi.mock('@/lib/guest-cart/flag', () => ({ useGuestCartFlag: () => mocks.guestCart }));
vi.mock('@/lib/core-http', () => ({ coreHttp: { post: mocks.post } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }), usePathname: () => '/gio/ABCDEFGH23' }));
vi.mock('@tanstack/react-query', async (orig) => ({ ...(await orig<object>()), useQueryClient: () => ({ invalidateQueries: mocks.invalidate }) }));
vi.mock('@/lib/cart-share', () => ({ addSharedToGuestCart: mocks.toGuest, captureCartShareSource: mocks.source }));
vi.mock('@/lib/guest-cart/reorder', () => ({ saveGuestReorderNote: mocks.note }));

import { SharedCartView } from './shared-cart-view';

const line = (id: string, over: Partial<CartShareLineDTO> = {}): CartShareLineDTO => ({
  variationId: id, slug: `mon-${id}`, productName: `Món ${id}`, variationName: 'Chai 1L', thumbnail: null, quantity: 2, available: 2, price: 50_000, listPrice: 50_000, status: 'OK', ...over,
});
const ITEMS = [line('a'), line('b', { status: 'OUT_OF_STOCK', available: 0 })];
let mounted: Rendered | null = null;
const mount = (items = ITEMS) => {
  mounted = render(<SharedCartView code="ABCDEFGH23" items={items} />);
  return mounted.container;
};
const cta = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('[data-testid="shared-cart-add"]')!;
const press = async (c: HTMLElement) => {
  click(cta(c));
  await flush(8);
};

beforeEach(() => {
  mocks.phase = 'guest';
  mocks.guestCart = { enabled: true, pending: false };
  for (const m of [mocks.post, mocks.push, mocks.invalidate, mocks.toGuest, mocks.note, mocks.source]) m.mockReset();
  mocks.toGuest.mockReturnValue({ kind: 'added', note: null });
  mocks.post.mockResolvedValue({ inCart: 1, skipped: 1 });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});

describe('SharedCartView', () => {
  it('liệt kê đủ món, món hết ghi rõ, tạm tính không gồm món hết, ghi nguồn một lần', () => {
    const c = mount();
    const rows = [...c.querySelectorAll('[data-testid="shared-cart-line"]')];
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual(['OK', 'OUT_OF_STOCK']);
    expect(rows[1]!.textContent).toContain('Hết hàng');
    expect(c.querySelector('[data-testid="shared-cart-total"]')!.textContent).toBe('100.000đ');
    expect(unnamedControls(c)).toEqual([]);
    expect(smallTouchTargets(c)).toEqual([]);
    expect(mocks.source).toHaveBeenCalledTimes(1);
    expect(mocks.source).toHaveBeenCalledWith('ABCDEFGH23');
  });

  it('đã đăng nhập: một chạm đưa vào giỏ tài khoản rồi sang giỏ', async () => {
    mocks.phase = 'authenticated';
    const c = mount();
    await press(c);
    expect(mocks.post).toHaveBeenCalledWith('/cart/shared/ABCDEFGH23', {});
    expect(mocks.invalidate).toHaveBeenCalledWith({ queryKey: ['cart'] });
    expect(mocks.push).toHaveBeenCalledWith('/gio-hang');
  });

  it('chưa đăng nhập: vào giỏ khách, món không vào được để lại lời báo cho trang giỏ', async () => {
    const note = { skipped: [{ name: 'Món z', reason: 'NOT_ADDED' }] };
    mocks.toGuest.mockReturnValue({ kind: 'added', note });
    const c = mount();
    await press(c);
    expect(mocks.toGuest).toHaveBeenCalledWith(ITEMS);
    expect(mocks.note).toHaveBeenCalledWith(note);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith('/gio-hang');
  });

  it.each([
    ['giỏ khách tắt', () => void (mocks.guestCart = { enabled: false, pending: false })],
    ['trình duyệt chặn lưu', () => void mocks.toGuest.mockReturnValue({ kind: 'storage' })],
  ])('%s: sang đăng nhập rồi quay lại đúng link', async (_n, arrange) => {
    arrange();
    const c = mount();
    await press(c);
    expect(mocks.push).toHaveBeenCalledWith('/dang-nhap?returnTo=%2Fgio%2FABCDEFGH23');
  });

  it('lỗi máy chủ: báo ngay trên trang, không rời trang', async () => {
    mocks.phase = 'authenticated';
    mocks.post.mockRejectedValue(new Error('x'));
    const c = mount();
    await press(c);
    expect(c.querySelector('[role="alert"]')!.textContent).not.toBe('');
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('mọi món đều hết: không có nút thêm, có lối xem sản phẩm', () => {
    const c = mount([line('b', { status: 'OUT_OF_STOCK', available: 0 })]);
    expect(cta(c)).toBeNull();
    expect(c.querySelector('a[href="/san-pham"]')).not.toBeNull();
  });
});
