// @vitest-environment jsdom
import { act } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

// Khách đã đăng nhập bấm "Mua ngay", Back từ thanh toán rồi bấm lại: giỏ không được cộng đôi, món khách tự thêm giữ nguyên.

const mocks = vi.hoisted(() => ({
  auth: { status: 'authenticated' as string, initialized: true, user: { id: 'u1' } as unknown },
  push: vi.fn(),
  addToCart: vi.fn(),
  updateCartItem: vi.fn(),
  getCart: vi.fn(),
  getProductStock: vi.fn(),
  getActiveFlashSales: vi.fn(),
  getFlashAllowance: vi.fn(),
}));
vi.mock('@/lib/auth-context', () => ({ useAuth: () => mocks.auth }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push, replace: vi.fn() }) }));
vi.mock('@/lib/shop-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/shop-client')>()),
  addToCart: mocks.addToCart,
  updateCartItem: mocks.updateCartItem,
  getCart: mocks.getCart,
  getProductStock: mocks.getProductStock,
  getActiveFlashSales: mocks.getActiveFlashSales,
  getFlashAllowance: mocks.getFlashAllowance,
}));

import AddToCart from './add-to-cart';
import { resetFlashSales } from '@/lib/use-flash-sales';
import { recallCheckoutSelection } from '@/lib/checkout-selection';

const VARIATIONS = [{ id: 'v1', name: '250ml', retailPrice: 200000, salePrice: 150000, stock: 5 }];

/** Giỏ ở máy chủ: POST cộng dồn theo phân loại, PATCH đặt đúng số. */
let server: { id: string; variationId: string; quantity: number }[] = [];
let nextId = 1;
const cart = () => ({ items: server.map((l) => ({ ...l })), itemCount: server.reduce((n, l) => n + l.quantity, 0) });
const post = async (variationId: string, quantity: number) => {
  const have = server.find((l) => l.variationId === variationId);
  if (have) have.quantity += quantity;
  else server.push({ id: `line-${nextId++}`, variationId, quantity });
  return cart();
};
const patch = async (id: string, quantity: number) => {
  const line = server.find((l) => l.id === id);
  if (!line) throw Object.assign(new Error('Không tìm thấy mục giỏ hàng.'), { status: 404 });
  line.quantity = quantity;
  return cart();
};
const serverQty = () => server.find((l) => l.variationId === 'v1')?.quantity ?? 0;

let qc: QueryClient;
let mounted: Rendered[] = [];
/** Mở trang món; gọi lần nữa là Back: trang dựng lại, cache giỏ còn nguyên. */
const open = async () => {
  mounted.forEach((m) => m.unmount());
  const r = render(<AddToCart slug="dau-goi" variations={VARIATIONS} />, qc);
  mounted = [r];
  await flush();
  return r.container;
};
const press = async (c: HTMLElement, selector: string) => {
  await act(async () => {
    c.querySelector<HTMLButtonElement>(selector)!.click();
  });
  await flush();
};
const buy = (c: HTMLElement) => press(c, '[data-testid="pdp-buy-now"]');
const add = (c: HTMLElement) => press(c, '[data-testid="pdp-add-to-cart"]');
const more = (c: HTMLElement) => press(c, 'button[aria-label="Tăng số lượng"]');
const buyName = (c: HTMLElement) => c.querySelector('button[aria-label^="Mua ngay"]')!.getAttribute('aria-label');

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  server = [];
  nextId = 1;
  qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  mocks.push.mockReset();
  mocks.addToCart.mockReset().mockImplementation(post);
  mocks.updateCartItem.mockReset().mockImplementation(patch);
  mocks.getCart.mockReset().mockImplementation(async () => cart());
  mocks.getProductStock.mockReset().mockResolvedValue({ v1: 5 });
  resetFlashSales();
  mocks.getActiveFlashSales.mockReset().mockResolvedValue([]);
  mocks.getFlashAllowance.mockReset().mockRejectedValue(new Error('404'));
});
afterEach(() => {
  mounted.forEach((m) => m.unmount());
  mounted = [];
});

describe('AddToCart — khách đã đăng nhập bấm "Mua ngay" lại sau khi Back', () => {
  it('"Mua ngay", Back, "Mua ngay": giỏ vẫn 1, vẫn sang thanh toán đúng dòng đó', async () => {
    await buy(await open());
    expect(serverQty()).toBe(1);
    await buy(await open());
    expect(serverQty()).toBe(1);
    expect(mocks.push).toHaveBeenCalledTimes(2);
    expect(mocks.push).toHaveBeenLastCalledWith('/thanh-toan');
    expect(recallCheckoutSelection()).toEqual(['line-1']);
  });

  it('Back về trang món: tiền trên nút "Mua ngay" không tính hai lần phần vừa thêm', async () => {
    await buy(await open());
    expect(buyName(await open())).toBe('Mua ngay 150.000đ');
  });

  it('bấm lại với số lượng khác: theo số mới, cả tăng lẫn giảm', async () => {
    await buy(await open());
    const second = await open();
    await more(second);
    await more(second);
    await buy(second);
    expect(serverQty()).toBe(3);
    await buy(await open());
    expect(serverQty()).toBe(1);
  });

  it('khách đã tự thêm 2 từ trước: "Mua ngay" hai lần ra 3, không mất phần tự thêm', async () => {
    server = [{ id: 'own', variationId: 'v1', quantity: 2 }];
    await buy(await open());
    const again = await open();
    expect(buyName(again)).toBe('Mua ngay 450.000đ');
    await buy(again);
    expect(serverQty()).toBe(3);
  });

  it('Back rồi khách bấm "Thêm vào giỏ": phần đó là của khách, "Mua ngay" sau không thay nó', async () => {
    await buy(await open());
    await add(await open());
    expect(serverQty()).toBe(2);
    await buy(await open());
    expect(serverQty()).toBe(3);
  });

  it('khách "Thêm vào giỏ" làm tổng trùng đúng số lần "Mua ngay" trước: vẫn là món của khách', async () => {
    const first = await open();
    await more(first);
    await buy(first);
    server[0]!.quantity = 1;
    await add(await open());
    expect(serverQty()).toBe(2);
    await buy(await open());
    expect(serverQty()).toBe(3);
  });

  it('khách sửa số ở máy khác, trang còn giỏ cũ: không ghi đè số khách vừa sửa', async () => {
    await buy(await open());
    const again = await open();
    server[0]!.quantity = 4;
    await buy(again);
    expect(serverQty()).toBe(5);
  });

  it('đã đặt xong đơn, mua lại: giỏ có đúng số mới', async () => {
    await buy(await open());
    server = [];
    await buy(await open());
    expect(serverQty()).toBe(1);
  });

  it('lần đổi số mất mạng sau khi máy chủ đã nhận: bấm lại không cộng thêm', async () => {
    await buy(await open());
    const again = await open();
    await more(again);
    mocks.updateCartItem.mockImplementationOnce(async (id: string, q: number) => {
      await patch(id, q);
      throw new TypeError('Failed to fetch');
    });
    await buy(again);
    expect(mocks.push).toHaveBeenCalledTimes(1);
    await buy(again);
    expect(serverQty()).toBe(2);
    expect(mocks.push).toHaveBeenCalledTimes(2);
  });

  it('lần đầu đã lấy hết hàng: bấm lại vẫn sang thanh toán', async () => {
    mocks.getProductStock.mockResolvedValue({ v1: 1 });
    await buy(await open());
    mocks.addToCart.mockRejectedValue(new Error('Chỉ còn 1 sản phẩm.'));
    await buy(await open());
    expect(serverQty()).toBe(1);
    expect(mocks.push).toHaveBeenCalledTimes(2);
  });
});
