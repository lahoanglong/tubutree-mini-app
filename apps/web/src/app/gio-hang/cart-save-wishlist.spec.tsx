// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

// tubu-w105: bỏ món khỏi giỏ nhưng giữ lại để mua sau (nút "Lưu yêu thích" ở thanh Hoàn tác, kiểu sàn).

const state = vi.hoisted(() => ({
  cart: null as unknown,
  removed: [] as string[],
  added: [] as unknown[],
  save: vi.fn<(add: unknown, line: unknown) => Promise<boolean>>(),
  status: 'authenticated' as string,
}));
vi.mock('@/lib/auth-context', () => ({ useOptionalAuth: () => null, useAuth: () => ({ user: { id: 'u' }, status: state.status, initialized: true }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/gio-hang' }));
vi.mock('@tubutree/app-core/commerce/cart-save', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tubutree/app-core/commerce/cart-save')>()),
  saveRemovedLine: (add: unknown, line: unknown) => state.save(add, line),
}));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  getCart: async () => state.cart,
  getMyCoupons: async () => [],
  getCouponPreviews: async () => [],
  getCartSelection: async () => {
    throw new Error('chưa mock');
  },
  applyCoupon: async () => state.cart,
  removeCoupon: async () => state.cart,
  updateCartItem: async () => state.cart,
  removeCartItem: async (id: string) => {
    state.removed.push(id);
    return state.cart;
  },
  addToCart: async (variationId: string, quantity: number) => {
    state.added.push({ variationId, quantity });
    return state.cart;
  },
}));

import CartPage from './cart-page';

const line = (over: Record<string, unknown> = {}) => ({
  id: 'i1', variationId: 'v1', productId: 'p1', productName: 'Dầu gội bồ kết', variationName: '500ml', slug: 'dau-goi', thumbnail: null,
  unitPrice: 150000, quantity: 2, stock: 5, total: 300000, ...over,
});
const cartOf = (items: unknown[]) => ({ items, couponCode: null, subtotal: 300000, discount: 0, freeship: false, freeshipThreshold: 500000, itemCount: 2 });

let mounted: Rendered[] = [];
const mount = async () => {
  const r = render(<CartPage />);
  mounted.push(r);
  await flush(6);
  return r;
};
const removeBtn = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('button[aria-label="Xoá Dầu gội bồ kết khỏi giỏ hàng"]');
const saveBtn = (c: HTMLElement) => c.querySelector<HTMLButtonElement>('[data-testid="cart-save-wishlist"]');
const undoBtn = (c: HTMLElement) => [...c.querySelectorAll('button')].find((b) => b.textContent === 'Hoàn tác');

beforeEach(() => {
  sessionStorage.clear();
  state.removed = [];
  state.added = [];
  state.status = 'authenticated';
  state.cart = cartOf([line()]);
  state.save.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('/gio-hang — Lưu yêu thích ở thanh Hoàn tác', () => {
  it('có nút cạnh Hoàn tác; bấm thì lưu đúng món, đóng thanh Hoàn tác và báo đã lưu; giỏ không bị thêm lại món', async () => {
    const { container } = await mount();
    click(removeBtn(container));
    await flush();
    expect(saveBtn(container)?.textContent).toBe('Lưu yêu thích');
    expect(undoBtn(container)).toBeDefined();
    click(saveBtn(container));
    await flush();
    expect(state.save).toHaveBeenCalledTimes(1);
    expect(state.save.mock.calls[0]![1]).toMatchObject({ productId: 'p1', variationId: 'v1' });
    expect(undoBtn(container)).toBeUndefined();
    expect(container.querySelector('[data-testid="cart-save-note"]')?.textContent).toBe('Đã lưu vào yêu thích');
    expect(state.removed).toEqual(['i1']);
    expect(state.added).toEqual([]);
  });

  it('lưu không được: báo lỗi, không đổi giỏ', async () => {
    state.save.mockResolvedValue(false);
    const { container } = await mount();
    click(removeBtn(container));
    await flush();
    click(saveBtn(container));
    await flush();
    expect(container.querySelector('[data-testid="cart-save-note"]')?.textContent).toBe('Chưa lưu được. Bạn thử lại nhé.');
    expect(state.added).toEqual([]);
  });

  it('chạm đúp "Lưu yêu thích" chỉ lưu một lần', async () => {
    const { container } = await mount();
    click(removeBtn(container));
    await flush();
    const btn = saveBtn(container)!;
    click(btn);
    click(btn);
    await flush();
    expect(state.save).toHaveBeenCalledTimes(1);
  });

  it('dòng không có mã sản phẩm (API cũ) thì không có nút, vẫn có Hoàn tác', async () => {
    state.cart = cartOf([line({ productId: undefined })]);
    const { container } = await mount();
    click(removeBtn(container));
    await flush();
    expect(saveBtn(container)).toBeNull();
    expect(undoBtn(container)).toBeDefined();
  });
});
