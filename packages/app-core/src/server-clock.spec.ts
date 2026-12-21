import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serverNow, syncServerClock } from './server-clock';
import { ensureServerClock, onServerClockSync, resetServerClockForTests } from './server-clock-sync';

const PHONE_NOW = new Date('2026-10-18T10:00:00.000Z');

describe('server-clock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(PHONE_NOW);
    syncServerClock(PHONE_NOW.toISOString());
  });
  afterEach(() => vi.useRealTimers());

  it('chưa đo thì bằng đồng hồ điện thoại', () => {
    expect(serverNow()).toBe(PHONE_NOW.getTime());
  });

  it('điện thoại nhanh 10 phút: giờ máy chủ lùi 10 phút và đi tiếp theo đồng hồ máy', () => {
    syncServerClock(new Date(PHONE_NOW.getTime() - 10 * 60_000).toISOString());
    expect(serverNow()).toBe(PHONE_NOW.getTime() - 10 * 60_000);
    vi.advanceTimersByTime(5_000);
    expect(serverNow()).toBe(PHONE_NOW.getTime() - 10 * 60_000 + 5_000);
  });

  it('API cũ không trả mốc hoặc mốc hỏng: giữ độ lệch đang có', () => {
    syncServerClock(new Date(PHONE_NOW.getTime() - 60_000).toISOString());
    syncServerClock(undefined);
    syncServerClock(12345);
    syncServerClock('không phải ngày');
    expect(serverNow()).toBe(PHONE_NOW.getTime() - 60_000);
  });
});

describe('ensureServerClock: đo giờ máy chủ khi màn cần đếm ngược', () => {
  const HOUR = 3_600_000;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(PHONE_NOW);
    resetServerClockForTests();
  });
  afterEach(() => vi.useRealTimers());

  /** Máy chủ trả giờ thật = giờ máy + `skewMs`, trả lời sau `rttMs` (mốc máy chủ lấy giữa đường đi). */
  const fakeServer = (skewMs: number, rttMs = 0) =>
    vi.fn(async () => {
      vi.advanceTimersByTime(rttMs / 2);
      const stamp = new Date(Date.now() + skewMs).toISOString();
      vi.advanceTimersByTime(rttMs / 2);
      return { serverNow: stamp };
    });

  it.each([
    ['máy nhanh 2 giờ', -2 * HOUR],
    ['máy chậm 2 giờ', 2 * HOUR],
  ])('%s: serverNow() theo giờ máy chủ', async (_label, skew) => {
    await ensureServerClock(fakeServer(skew));
    expect(serverNow()).toBe(Date.now() + skew);
  });

  it('bù nửa thời gian đi về: trả lời mất 800 ms thì mốc máy chủ ứng với giữa lượt gọi', async () => {
    await ensureServerClock(fakeServer(-2 * HOUR, 800));
    expect(serverNow()).toBe(Date.now() - 2 * HOUR);
  });

  it('nhiều màn gọi cùng lúc chỉ tốn một request; đo rồi thì 10 phút sau mới đo lại', async () => {
    const fetchTime = fakeServer(HOUR);
    await Promise.all([ensureServerClock(fetchTime), ensureServerClock(fetchTime), ensureServerClock(fetchTime)]);
    expect(fetchTime).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(9 * 60_000);
    await ensureServerClock(fetchTime);
    expect(fetchTime).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    await ensureServerClock(fetchTime);
    expect(fetchTime).toHaveBeenCalledTimes(2);
  });

  it('mốc kèm theo API có cache (Giờ vàng cache 5–10 giây) không thay cho lượt đo /config/time', async () => {
    syncServerClock(new Date(Date.now() + HOUR - 15_000).toISOString());
    const fetchTime = fakeServer(HOUR);
    await ensureServerClock(fetchTime);
    expect(fetchTime).toHaveBeenCalledTimes(1);
    expect(serverNow()).toBe(Date.now() + HOUR);
  });

  it('lỗi mạng, API cũ hay trả quá chậm: giữ độ lệch cũ, không ném lỗi, lần sau đo lại', async () => {
    syncServerClock(new Date(Date.now() + 60_000).toISOString());
    vi.advanceTimersByTime(11 * 60_000);
    await expect(ensureServerClock(async () => Promise.reject(new Error('mạng')))).resolves.toBeUndefined();
    await expect(
      ensureServerClock(() => {
        throw new TypeError('http.get is not a function');
      }),
    ).resolves.toBeUndefined();
    await ensureServerClock(async () => ({}));
    await ensureServerClock(fakeServer(HOUR, 60_000));
    expect(serverNow()).toBe(Date.now() + 60_000);
    const ok = fakeServer(HOUR);
    await ensureServerClock(ok);
    expect(ok).toHaveBeenCalledTimes(1);
    expect(serverNow()).toBe(Date.now() + HOUR);
  });

  it('báo màn đang đếm ngược vẽ lại khi độ lệch đổi; bỏ theo dõi thì thôi báo', async () => {
    const seen = vi.fn();
    const off = onServerClockSync(seen);
    await ensureServerClock(fakeServer(2 * HOUR));
    expect(seen).toHaveBeenCalledTimes(1);
    syncServerClock(new Date(Date.now() + 2 * HOUR + 200).toISOString());
    expect(seen).toHaveBeenCalledTimes(1);
    off();
    syncServerClock(new Date(Date.now() - HOUR).toISOString());
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
