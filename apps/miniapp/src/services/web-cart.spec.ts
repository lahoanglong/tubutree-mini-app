import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeWebCart } from '@tubutree/app-core/commerce/web-cart-link';

const mocks = vi.hoisted(() => ({ storage: {} as Record<string, string>, getCart: vi.fn(), addToCart: vi.fn() }));
vi.mock('zmp-sdk/apis', () => ({
  getStorage: async ({ keys }: { keys: string[] }) => Object.fromEntries(keys.filter((k) => k in mocks.storage).map((k) => [k, mocks.storage[k]])),
  setStorage: async ({ data }: { data: Record<string, string> }) => void Object.assign(mocks.storage, data),
}));
vi.mock('./shop-api', () => ({ getCart: () => mocks.getCart(), addToCart: (...a: unknown[]) => mocks.addToCart(...a) }));

import { HttpError } from './http';
import { WEB_CART_DONE_KEY, importWebCart } from './web-cart';

const NOW = Date.UTC(2026, 11, 23, 3, 0, 0);
const raw = (...lines: [string, number][]) => encodeWebCart(lines.map(([variationId, quantity]) => ({ variationId, quantity })), NOW)!;
const httpError = (status: number) => new HttpError('lỗi', undefined, { status, data: {} } as never);

/** Giỏ máy chủ giả: cộng dồn, từ chối cả lần thêm khi vượt tồn (như cart.service). */
function server(initial: Record<string, number>, stock: Record<string, number> = {}) {
  const have = { ...initial };
  const view = () => ({ items: Object.entries(have).map(([variationId, quantity]) => ({ variationId, quantity, stock: stock[variationId] ?? 999 })) });
  mocks.getCart.mockImplementation(async () => view());
  mocks.addToCart.mockImplementation(async (id: string, qty: number) => {
    if ((have[id] ?? 0) + qty > (stock[id] ?? 999)) throw httpError(400);
    have[id] = (have[id] ?? 0) + qty;
    return view();
  });
  return have;
}

describe('importWebCart: đưa giỏ khách từ web vào giỏ tài khoản', () => {
  beforeEach(() => {
    mocks.storage = {};
    mocks.getCart.mockReset();
    mocks.addToCart.mockReset();
  });

  it('thêm đủ món, ghi nguồn web_cart; mở lại cùng link thì không thêm nữa', async () => {
    const have = server({});
    await expect(importWebCart(raw(['a', 2], ['b', 1]), NOW)).resolves.toEqual({ moved: 2, short: 0 });
    expect(have).toEqual({ a: 2, b: 1 });
    expect(mocks.addToCart).toHaveBeenCalledWith('a', 2, 'web_cart');
    expect(mocks.storage[WEB_CART_DONE_KEY]).toBe(String(NOW));
    await expect(importWebCart(raw(['a', 2], ['b', 1]), NOW)).resolves.toBeNull();
    expect(have).toEqual({ a: 2, b: 1 });
  });

  it('món đã có trong giỏ: lấy số lớn hơn, không cộng dồn thành gấp đôi', async () => {
    const have = server({ a: 3, b: 1 });
    await importWebCart(raw(['a', 2], ['b', 4]), NOW);
    expect(have).toEqual({ a: 3, b: 4 });
  });

  it('không đủ tồn: thêm tới mức còn; hết hàng: bỏ món đó, món khác vẫn vào; đếm riêng món thiếu', async () => {
    const have = server({}, { a: 3, b: 0 });
    await expect(importWebCart(raw(['a', 5], ['b', 1], ['c', 1]), NOW)).resolves.toEqual({ moved: 2, short: 2 });
    expect(have).toEqual({ a: 3, c: 1 });
  });

  it('mất mạng giữa chừng: ném lỗi, không đánh dấu xong, lần sau làm nốt mà không nhân đôi', async () => {
    const have = server({});
    const real = mocks.addToCart.getMockImplementation()!;
    mocks.addToCart.mockImplementationOnce(real).mockImplementationOnce(async () => {
      throw httpError(503);
    });
    await expect(importWebCart(raw(['a', 2], ['b', 1]), NOW)).rejects.toBeTruthy();
    expect(mocks.storage[WEB_CART_DONE_KEY]).toBeUndefined();
    await importWebCart(raw(['a', 2], ['b', 1]), NOW);
    expect(have).toEqual({ a: 2, b: 1 });
  });

  it('chuỗi hỏng hoặc quá hạn: bỏ qua, không gọi máy chủ', async () => {
    await expect(importWebCart('rác', NOW)).resolves.toBeNull();
    await expect(importWebCart(raw(['a', 1]), NOW + 2 * 86_400_000)).resolves.toBeNull();
    expect(mocks.getCart).not.toHaveBeenCalled();
  });
});
