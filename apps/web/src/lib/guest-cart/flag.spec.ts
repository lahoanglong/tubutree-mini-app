import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUEST_CART_FLAG_WAIT_MS, guestCartFlagNow, guestCartOn } from './flag';

/**
 * P-T-TG-WEB-GUEST-CART: cờ web.guest_cart_enabled (flag.ts chưa có spec riêng; các spec trang chỉ mock nó). Sai cờ là khách thấy tường đăng nhập thay vì giỏ
 * khách (hoặc ngược lại). Fixture tự dựng.
 */
const KEY = ['public-config'];
const qc = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe('guestCartOn', () => {
  it('chỉ đúng boolean true mới bật; thiếu trường (API cũ), null, undefined, "true", 1, false đều tắt', () => {
    expect(guestCartOn({ webGuestCartEnabled: true })).toBe(true);
    for (const v of [false, undefined, null, 'true', 1, 0, 'false']) expect(guestCartOn({ webGuestCartEnabled: v as never })).toBe(false);
    expect(guestCartOn(null)).toBe(false);
    expect(guestCartOn(undefined)).toBe(false);
    expect(guestCartOn({} as never)).toBe(false);
  });
});

describe('guestCartFlagNow', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('có bản trong bộ nhớ đệm: dùng ngay, không hỏi máy chủ, không đặt hẹn giờ', async () => {
    const c = qc();
    const spy = vi.spyOn(c, 'ensureQueryData');
    c.setQueryData(KEY, { webGuestCartEnabled: true });
    expect(await guestCartFlagNow(c)).toBe(true);
    c.setQueryData(KEY, { webGuestCartEnabled: false });
    expect(await guestCartFlagNow(c)).toBe(false);
    c.setQueryData(KEY, { somethingElse: 1 });
    expect(await guestCartFlagNow(c)).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('chưa có bản đệm: hỏi máy chủ, trả cờ của câu trả lời, và gỡ hẹn giờ khi xong', async () => {
    const c = qc();
    vi.spyOn(c, 'ensureQueryData').mockResolvedValue({ webGuestCartEnabled: true } as never);
    expect(await guestCartFlagNow(c)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    const off = qc();
    vi.spyOn(off, 'ensureQueryData').mockResolvedValue({ webGuestCartEnabled: false } as never);
    expect(await guestCartFlagNow(off)).toBe(false);
  });

  it('hỏi máy chủ với thời hạn đệm 5 phút', async () => {
    const c = qc();
    const spy = vi.spyOn(c, 'ensureQueryData').mockResolvedValue({ webGuestCartEnabled: true } as never);
    await guestCartFlagNow(c);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ staleTime: 5 * 60_000, queryKey: KEY }));
  });

  it('máy chủ chậm quá hạn chờ: false (giữ hành vi cũ), đúng mốc 1500 ms; chưa tới hạn thì vẫn chờ', async () => {
    const c = qc();
    vi.spyOn(c, 'ensureQueryData').mockImplementation(() => new Promise(() => undefined));
    let result: boolean | undefined;
    const p = guestCartFlagNow(c).then((v) => { result = v; });
    await vi.advanceTimersByTimeAsync(GUEST_CART_FLAG_WAIT_MS - 1);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(result).toBe(false);
    expect(GUEST_CART_FLAG_WAIT_MS).toBe(1500);
  });

  it('hạn chờ tuỳ chỉnh được tôn trọng; câu trả lời về trước hạn thắng', async () => {
    const c = qc();
    vi.spyOn(c, 'ensureQueryData').mockImplementation(() => new Promise((r) => setTimeout(() => r({ webGuestCartEnabled: true } as never), 100)));
    const p = guestCartFlagNow(c, 500);
    await vi.advanceTimersByTimeAsync(100);
    expect(await p).toBe(true);
    const slow = qc();
    vi.spyOn(slow, 'ensureQueryData').mockImplementation(() => new Promise((r) => setTimeout(() => r({ webGuestCartEnabled: true } as never), 1000)));
    const q = guestCartFlagNow(slow, 200);
    await vi.advanceTimersByTimeAsync(200);
    expect(await q).toBe(false);
  });

  it('máy chủ lỗi: false, không ném, và gỡ hẹn giờ', async () => {
    const c = qc();
    vi.spyOn(c, 'ensureQueryData').mockRejectedValue(new Error('network'));
    await expect(guestCartFlagNow(c)).resolves.toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
