import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeWebCart } from '@tubutree/app-core/commerce/web-cart-link';
import { cartLineStock } from '@tubutree/shared-types';

const mocks = vi.hoisted(() => ({ storage: {} as Record<string, string>, hang: false, getCart: vi.fn(), addToCart: vi.fn() }));
vi.mock('zmp-sdk/apis', () => ({
  getStorage: async ({ keys }: { keys: string[] }) => (mocks.hang ? new Promise(() => {}) : Object.fromEntries(keys.filter((k) => k in mocks.storage).map((k) => [k, mocks.storage[k]]))),
  setStorage: async ({ data }: { data: Record<string, string> }) => (mocks.hang ? new Promise(() => {}) : void Object.assign(mocks.storage, data)),
}));
vi.mock('./shop-api', () => ({ getCart: () => mocks.getCart(), addToCart: (...a: unknown[]) => mocks.addToCart(...a) }));

import { HttpError } from './http';
import { WEB_CART_DONE_KEY, importWebCart } from './web-cart';

const NOW = Date.UTC(2026, 11, 23, 3, 0, 0);
const DAY = 86_400_000;
const raw = (...lines: [string, number][]) => encodeWebCart(lines.map(([variationId, quantity]) => ({ variationId, quantity, addedAt: NOW })), NOW)!;
/** Link khách bấm hôm sau từ cùng giỏ web (món vẫn là món bỏ vào giỏ lúc NOW). */
const rawLater = (...lines: [string, number][]) => encodeWebCart(lines.map(([variationId, quantity]) => ({ variationId, quantity, addedAt: NOW })), NOW + DAY)!;
const httpError = (status: number) => new HttpError('lỗi', undefined, { status, data: {} } as never);

/** Giỏ máy chủ giả: cộng dồn, từ chối cả lần thêm khi vượt tồn, che tồn thật (như cart.service). */
function server(initial: Record<string, number>, stock: Record<string, number> = {}) {
  const have = { ...initial };
  const view = () => ({ items: Object.entries(have).map(([variationId, quantity]) => ({ variationId, quantity, stock: cartLineStock(stock[variationId] ?? 999, quantity) })) });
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
    mocks.hang = false;
    mocks.getCart.mockReset();
    mocks.addToCart.mockReset();
  });

  it('thêm đủ món, ghi nguồn web_cart; mở lại cùng link thì không thêm nữa', async () => {
    const have = server({});
    await expect(importWebCart(raw(['a', 2], ['b', 1]), NOW)).resolves.toEqual({ moved: 2, short: 0 });
    expect(have).toEqual({ a: 2, b: 1 });
    expect(mocks.addToCart).toHaveBeenCalledWith('a', 2, 'web_cart');
    await expect(importWebCart(raw(['a', 2], ['b', 1]), NOW)).resolves.toBeNull();
    expect(have).toEqual({ a: 2, b: 1 });
  });

  it('đã mua hoặc đã xoá món rồi bấm lại từ cùng giỏ web (link mới, hôm sau): không đưa món cũ vào lại', async () => {
    const have = server({});
    await importWebCart(raw(['a', 2]), NOW);
    delete have.a;
    await expect(importWebCart(rawLater(['a', 2]), NOW + DAY)).resolves.toBeNull();
    await expect(importWebCart(raw(['a', 2]), NOW + 1000)).resolves.toBeNull();
    expect(have).toEqual({});
  });

  it('thêm món mới trên web sau khi đã chuyển: chỉ món mới sang', async () => {
    const have = server({});
    await importWebCart(raw(['a', 2]), NOW);
    delete have.a;
    await expect(importWebCart(rawLater(['a', 2], ['c', 1]), NOW + DAY)).resolves.toEqual({ moved: 1, short: 0 });
    expect(have).toEqual({ c: 1 });
  });

  it('món hết hàng chưa vào được: lần bấm sau vẫn thử lại', async () => {
    const stock: Record<string, number> = { b: 0 };
    const have = server({}, stock);
    await expect(importWebCart(raw(['b', 1]), NOW)).resolves.toEqual({ moved: 0, short: 1 });
    stock.b = 5;
    await expect(importWebCart(rawLater(['b', 1]), NOW + DAY)).resolves.toEqual({ moved: 1, short: 0 });
    expect(have).toEqual({ b: 1 });
  });

  it('hai link đến gần như cùng lúc: chạy lần lượt, không gấp đôi', async () => {
    const have = server({});
    await Promise.all([importWebCart(raw(['a', 2]), NOW), importWebCart(raw(['a', 3]), NOW)]);
    expect(have).toEqual({ a: 3 });
  });

  it('món đã có trong giỏ: lấy số lớn hơn, không cộng dồn thành gấp đôi; món đã đủ không tính là đã chuyển', async () => {
    const have = server({ a: 3, b: 1 });
    await expect(importWebCart(raw(['a', 2], ['b', 4]), NOW)).resolves.toEqual({ moved: 1, short: 0 });
    expect(have).toEqual({ a: 3, b: 4 });
  });

  it('tồn trên 20 bị máy chủ che số: kéo về 20 thay vì chỉ thêm một món', async () => {
    const have = server({}, { a: 30 });
    await expect(importWebCart(raw(['a', 35]), NOW)).resolves.toEqual({ moved: 1, short: 1 });
    expect(have).toEqual({ a: 20 });
  });

  it('không đủ tồn: thêm tới mức còn; hết hàng: bỏ món đó, món khác vẫn vào; đếm riêng món thiếu', async () => {
    const have = server({}, { a: 3, b: 0 });
    await expect(importWebCart(raw(['a', 5], ['b', 1], ['c', 1]), NOW)).resolves.toEqual({ moved: 2, short: 2 });
    expect(have).toEqual({ a: 3, c: 1 });
  });

  it('mất mạng giữa chừng: ném lỗi, chỉ đánh dấu món đã vào, lần sau làm nốt mà không nhân đôi', async () => {
    const have = server({});
    const real = mocks.addToCart.getMockImplementation()!;
    mocks.addToCart.mockImplementationOnce(real).mockImplementationOnce(async () => {
      throw httpError(503);
    });
    const progress = { moved: new Set<string>(), short: new Set<string>() };
    await expect(importWebCart(raw(['a', 2], ['b', 1]), NOW, progress)).rejects.toBeTruthy();
    expect(mocks.storage[WEB_CART_DONE_KEY]).toMatch(/^a\.2\./);
    expect(mocks.storage[WEB_CART_DONE_KEY]).not.toContain('b.1');
    await expect(importWebCart(raw(['a', 2], ['b', 1]), NOW, progress)).resolves.toEqual({ moved: 2, short: 0 });
    expect(have).toEqual({ a: 2, b: 1 });
  });

  it('bộ nhớ Zalo không trả lời: món vẫn vào giỏ, có kết quả, link sau không bị kẹt', async () => {
    vi.useFakeTimers();
    try {
      const have = server({});
      mocks.hang = true;
      const first = importWebCart(raw(['a', 2]), NOW);
      const second = importWebCart(raw(['b', 1]), NOW);
      await vi.advanceTimersByTimeAsync(5_000);
      await expect(Promise.race([first, Promise.resolve('treo')])).resolves.toEqual({ moved: 1, short: 0 });
      await expect(Promise.race([second, Promise.resolve('treo')])).resolves.toEqual({ moved: 1, short: 0 });
      expect(have).toEqual({ a: 2, b: 1 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('chuỗi hỏng hoặc quá hạn: bỏ qua, không gọi máy chủ', async () => {
    await expect(importWebCart('rác', NOW)).resolves.toBeNull();
    await expect(importWebCart(raw(['a', 1]), NOW + 2 * 86_400_000)).resolves.toBeNull();
    expect(mocks.getCart).not.toHaveBeenCalled();
  });
});
