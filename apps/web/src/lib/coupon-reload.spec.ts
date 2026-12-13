import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { holdForCouponReload } from './coupon-reload';

afterEach(() => vi.useRealTimers());

describe('holdForCouponReload', () => {
  it('làm mới đúng ba nhóm: xem trước mã, ví mã, báo giá', async () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries').mockResolvedValue(undefined);
    await holdForCouponReload(qc, Promise.resolve());
    expect(spy.mock.calls.map((c) => (c[0] as { queryKey: string[] }).queryKey[0]).sort()).toEqual(['coupon-previews', 'my-coupons', 'quote']);
  });
  it('giữ khoá tới khi giỏ tải xong rồi mới nhả', async () => {
    const qc = new QueryClient();
    vi.spyOn(qc, 'invalidateQueries').mockResolvedValue(undefined);
    let release!: () => void;
    const cart = new Promise<void>((r) => (release = r));
    let done = false;
    const held = holdForCouponReload(qc, cart).then(() => (done = true));
    await Promise.resolve();
    await Promise.resolve();
    expect(done).toBe(false);
    release();
    await held;
    expect(done).toBe(true);
  });
  it('mạng treo: nhả sau hạn chờ, không giữ khoá mãi', async () => {
    vi.useFakeTimers();
    const qc = new QueryClient();
    vi.spyOn(qc, 'invalidateQueries').mockReturnValue(new Promise(() => undefined));
    let done = false;
    void holdForCouponReload(qc, new Promise(() => undefined)).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(3_900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
  });
  it('tải lại lỗi cũng nhả (không ném)', async () => {
    const qc = new QueryClient();
    vi.spyOn(qc, 'invalidateQueries').mockRejectedValue(new Error('mạng'));
    await expect(holdForCouponReload(qc, Promise.reject(new Error('x')))).resolves.toBeUndefined();
  });
});
