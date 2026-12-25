import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HttpClient } from '../http';
import { addCartItemsBatch, addToCart } from './cart';
import { CART_KEY_HOLD_MS, resetCartAddKeys } from './cart-add-key';

const cartWith = (...ids: string[]) => ({ items: ids.map((variationId) => ({ variationId, quantity: 1 })) });
const timeout = () => new Error('timeout');
const post = vi.fn();
const http = { post } as unknown as HttpClient;
const keys = () => post.mock.calls.map((c) => (c[2] as { headers: Record<string, string> }).headers['Idempotency-Key']);

beforeEach(() => {
  vi.useRealTimers();
  post.mockReset();
  resetCartAddKeys();
});

describe('Idempotency-Key của thêm vào giỏ', () => {
  it('hết giờ chờ rồi bấm lại: gửi đúng khoá cũ; xong rồi bấm tiếp là khoá mới', async () => {
    post.mockRejectedValueOnce(timeout()).mockResolvedValue(cartWith('v1'));
    await expect(addToCart(http, 'v1', 1)).rejects.toThrow('timeout');
    await addToCart(http, 'v1', 1);
    await addToCart(http, 'v1', 1);
    const [a, b, c] = keys();
    expect(a).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });

  it('5xx, 401, 429 giữ khoá; máy chủ từ chối hẳn (400, 404, 409, 422) thì lần sau khoá mới', async () => {
    for (const [status, kept] of [[500, true], [503, true], [401, true], [429, true], [400, false], [404, false], [409, false], [422, false]] as const) {
      post.mockReset();
      resetCartAddKeys();
      post.mockRejectedValueOnce(Object.assign(new Error('x'), { status })).mockResolvedValue(cartWith('v1'));
      await expect(addToCart(http, 'v1', 1)).rejects.toThrow();
      await addToCart(http, 'v1', 1);
      const [a, b] = keys();
      expect(b === a, String(status)).toBe(kept);
    }
  });

  it('đổi món hay số lượng là lần thêm khác, khoá khác', async () => {
    post.mockRejectedValueOnce(timeout()).mockResolvedValue(cartWith('v1', 'v2'));
    await expect(addToCart(http, 'v1', 1)).rejects.toThrow();
    await addToCart(http, 'v1', 2);
    await addToCart(http, 'v2', 1);
    expect(new Set(keys()).size).toBe(3);
  });

  it('hai lần bấm cùng lúc đang chờ trả lời là hai khoá', async () => {
    post.mockResolvedValue(cartWith('v1'));
    await Promise.all([addToCart(http, 'v1', 1), addToCart(http, 'v1', 1)]);
    expect(new Set(keys()).size).toBe(2);
  });

  it('quá hạn giữ thì khoá mới; mỗi lần thử lại tính hạn từ đầu', async () => {
    vi.useFakeTimers();
    post.mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout()).mockRejectedValueOnce(timeout()).mockResolvedValue(cartWith('v1'));
    await expect(addToCart(http, 'v1', 1)).rejects.toThrow();
    vi.advanceTimersByTime(CART_KEY_HOLD_MS - 1);
    await expect(addToCart(http, 'v1', 1)).rejects.toThrow();
    vi.advanceTimersByTime(CART_KEY_HOLD_MS - 1);
    await expect(addToCart(http, 'v1', 1)).rejects.toThrow();
    vi.advanceTimersByTime(CART_KEY_HOLD_MS + 1);
    await addToCart(http, 'v1', 1);
    const [a, b, c, d] = keys();
    expect([b, c]).toEqual([a, a]);
    expect(d).not.toBe(a);
  });

  it('lần trước đã vào giỏ rồi khách xoá món (hay đặt đơn xong): bấm thêm lại vẫn phải vào giỏ', async () => {
    post.mockRejectedValueOnce(timeout()).mockResolvedValueOnce(cartWith('khac')).mockResolvedValueOnce(cartWith('khac', 'v1'));
    await expect(addToCart(http, 'v1', 1)).rejects.toThrow();
    expect(await addToCart(http, 'v1', 1)).toEqual(cartWith('khac', 'v1'));
    const [a, b, c] = keys();
    expect(b).toBe(a);
    expect(c).not.toBe(a);
    expect(post).toHaveBeenCalledTimes(3);
  });

  it('thêm cả bộ: cùng luật, thứ tự món không đổi khoá', async () => {
    const x = { variationId: 'v1', quantity: 1 };
    const y = { variationId: 'v2', quantity: 2 };
    post.mockRejectedValueOnce(timeout()).mockResolvedValue(cartWith('v1', 'v2'));
    await expect(addCartItemsBatch(http, [x, y], 'pdp')).rejects.toThrow();
    await addCartItemsBatch(http, [y, x], 'pdp');
    const [a, b] = keys();
    expect(b).toBe(a);
  });
});
