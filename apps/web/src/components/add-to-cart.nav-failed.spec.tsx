// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { flush, render, type Rendered } from '@/test-utils/dom';

/** "Mua ngay" đã thêm món vào giỏ rồi mới sang thanh toán. Trang thanh toán không mở được thì nút phải nhả, và bấm lại chỉ đi tiếp chứ không thêm lần nữa. */
const mocks = vi.hoisted(() => ({ auth: {} as { status: string; initialized: boolean; user: unknown }, config: {} as Record<string, unknown>, push: vi.fn(), addToCart: vi.fn() }));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }) }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  addToCart: mocks.addToCart,
  getProductStock: vi.fn().mockResolvedValue({ v1: 5 }),
  getActiveFlashSales: vi.fn().mockResolvedValue([]),
  getFlashAllowance: vi.fn().mockResolvedValue([]),
  getCart: vi.fn().mockResolvedValue({ items: [], itemCount: 0 }),
  getPublicConfig: () => Promise.resolve(mocks.config),
}));
vi.mock('@/lib/core-http', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/lib/core-http')>();
  return { ...orig, coreHttp: { ...orig.coreHttp, get: (path: string, opts?: unknown) => (path === '/config/public' ? Promise.resolve(mocks.config) : orig.coreHttp.get(path, opts as never)) } };
});

import { NAV_FAILED_EVENT } from '@/lib/notice';
import { readGuestCart } from '@/lib/guest-cart/store';
import AddToCart from './add-to-cart';

let r: Rendered;
const btn = (id: string) => r.container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
const press = async (id: string) => {
  await act(async () => {
    btn(id).click();
  });
  await flush(4);
};
const navFailed = () => act(() => void window.dispatchEvent(new Event(NAV_FAILED_EVENT)));
const mount = async () => {
  r = render(<AddToCart slug="dau-goi" variations={[{ id: 'v1', name: '250ml', retailPrice: 200000, salePrice: 150000, stock: 5 }]} />, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  await flush(4);
};

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mocks.push.mockReset();
  mocks.config = {};
  mocks.addToCart.mockReset().mockResolvedValue({ items: [{ id: 'l1', variationId: 'v1' }], itemCount: 1 });
  mocks.auth = { status: 'authenticated', initialized: true, user: { id: 'u1' } };
});
afterEach(() => r.unmount());

describe('Mua ngay: trang sau không mở được', () => {
  it('khách đã đăng nhập: nhả hai nút; bấm lại đi tiếp, không thêm món lần hai', async () => {
    await mount();
    await press('pdp-buy-now');
    expect(btn('pdp-buy-now').getAttribute('aria-busy')).toBe('true');
    navFailed();
    expect(btn('pdp-buy-now').getAttribute('aria-busy')).toBeNull();
    expect(btn('pdp-add-to-cart').getAttribute('aria-disabled')).toBeNull();
    await press('pdp-buy-now');
    expect(mocks.push.mock.calls).toEqual([['/thanh-toan'], ['/thanh-toan']]);
    expect(mocks.addToCart).toHaveBeenCalledTimes(1);
  });

  it('khách chưa đăng nhập: giỏ khách vẫn một món sau khi bấm lại', async () => {
    mocks.auth = { status: 'idle', initialized: true, user: null };
    mocks.config = { webGuestCartEnabled: true, webGuestCheckoutEnabled: true };
    await mount();
    await press('pdp-buy-now');
    expect(readGuestCart().map((l) => l.quantity)).toEqual([1]);
    navFailed();
    expect(btn('pdp-buy-now').getAttribute('aria-busy')).toBeNull();
    await press('pdp-buy-now');
    expect(mocks.push.mock.calls).toEqual([['/thanh-toan'], ['/thanh-toan']]);
    expect(readGuestCart().map((l) => l.quantity)).toEqual([1]);
  });

  it('sau đó bấm "Thêm vào giỏ" thì vẫn thêm thật', async () => {
    await mount();
    await press('pdp-buy-now');
    navFailed();
    await press('pdp-add-to-cart');
    expect(mocks.addToCart).toHaveBeenCalledTimes(2);
  });

  it('Back về trang trình duyệt giữ nguyên: "Mua ngay" là lượt mua mới', async () => {
    await mount();
    await press('pdp-buy-now');
    act(() => void window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })));
    expect(btn('pdp-buy-now').getAttribute('aria-busy')).toBeNull();
    await press('pdp-buy-now');
    expect(mocks.addToCart).toHaveBeenCalledTimes(2);
  });
});
