import type { Queue } from 'bullmq';
import { QUEUE_BREAKER_THRESHOLD, QueueBreakerOpenError, QueueTimeoutError, resetQueueBreaker, withQueueTimeout } from '../../jobs/queue-timeout';
import { RedisThrottleCounter, THROTTLE_REDIS_PREFIX } from './shared-throttle-counter';

/** Lối lỗi của bộ đếm Redis (Lua chạy trên Redis thật ở test/integration-race/throttle-shared-counter-redis.race-spec.ts). */
function counterWith(client: Record<string, unknown>): RedisThrottleCounter {
  return new RedisThrottleCounter({ client: Promise.resolve(client) } as unknown as Pick<Queue, 'client'>);
}

describe('RedisThrottleCounter', () => {
  it('đổi kết quả Lua [hits, blocked, ms] thành SharedThrottleHit, khoá gồm tiền tố riêng', async () => {
    const evalFn = jest.fn().mockResolvedValue([4, 1, 899_500]);
    const hit = await counterWith({ status: 'ready', eval: evalFn }).hit('lookupPhone:abc', 900_000, 3, 900_000);
    expect(hit).toEqual({ hits: 4, blocked: true, ms: 899_500 });
    expect(evalFn).toHaveBeenCalledWith(expect.any(String), 2, `${THROTTLE_REDIS_PREFIX}lookupPhone:abc:h`, `${THROTTLE_REDIS_PREFIX}lookupPhone:abc:b`, 900_000, 3, 900_000);
  });

  it('kết nối chưa sẵn sàng: lỗi ngay, không gửi lệnh (tránh hàng đợi offline của ioredis chạy dồn sau)', async () => {
    const evalFn = jest.fn();
    await expect(counterWith({ status: 'reconnecting', eval: evalFn }).hit('k', 1000, 1, 1000)).rejects.toThrow('Redis chưa sẵn sàng');
    expect(evalFn).not.toHaveBeenCalled();
  });

  it('kết quả lạ từ Redis thì lỗi để người gọi rơi về bộ nhớ, không coi là được qua', async () => {
    await expect(counterWith({ status: 'ready', eval: jest.fn().mockResolvedValue(null) }).hit('k', 1000, 1, 1000)).rejects.toThrow('không hợp lệ');
  });

  it('Redis treo: hết hạn chờ ngắn thì lỗi', async () => {
    resetQueueBreaker();
    const started = Date.now();
    await expect(counterWith({ status: 'ready', eval: () => new Promise(() => undefined) }).hit('k', 1000, 1, 1000)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  describe('không đụng breaker chung của hàng đợi (enqueue checkout/thông báo)', () => {
    const hang = () => new Promise<never>(() => undefined);
    beforeEach(() => resetQueueBreaker());
    afterAll(() => resetQueueBreaker());

    it('Redis đang reconnecting: lượt tra đơn không xoá số lần quá hạn của enqueue, breaker vẫn mở đúng hẹn', async () => {
      for (let i = 0; i < QUEUE_BREAKER_THRESHOLD - 1; i++) await expect(withQueueTimeout(hang(), 'enqueue', 5)).rejects.toThrow(QueueTimeoutError);
      await expect(counterWith({ status: 'reconnecting', eval: jest.fn() }).hit('k', 1000, 1, 1000)).rejects.toThrow();
      await expect(withQueueTimeout(hang(), 'enqueue', 5)).rejects.toThrow(QueueTimeoutError);
      await expect(withQueueTimeout(Promise.resolve(1), 'enqueue', 5)).rejects.toThrow(QueueBreakerOpenError);
    });

    it('Redis chậm: quá hạn 500 ms của bộ đếm không mở breaker chung; bộ đếm tự ngắt riêng, lỗi ngay không gửi lệnh', async () => {
      const evalFn = jest.fn(() => hang());
      const counter = counterWith({ status: 'ready', eval: evalFn });
      for (let i = 0; i < 3; i++) await expect(counter.hit('k', 1000, 1, 1000)).rejects.toThrow();
      await expect(withQueueTimeout(Promise.resolve(7), 'enqueue', 5)).resolves.toBe(7);
      evalFn.mockClear();
      await expect(counter.hit('k', 1000, 1, 1000)).rejects.toThrow('tạm ngắt');
      expect(evalFn).not.toHaveBeenCalled();
    });

    it('hết hạn ngắt: chỉ đúng một lượt dò tới Redis, lượt khác cùng lúc lỗi ngay; dò được thì đóng', async () => {
      let release: (v: unknown) => void = () => undefined;
      const evalFn = jest.fn<Promise<unknown>, unknown[]>(() => new Promise(() => undefined));
      const counter = counterWith({ status: 'ready', eval: evalFn });
      for (let i = 0; i < 3; i++) await expect(counter.hit('k', 1000, 1, 1000)).rejects.toThrow();
      const now = Date.now();
      const spy = jest.spyOn(Date, 'now').mockReturnValue(now + 31_000);
      try {
        evalFn.mockReset();
        evalFn.mockImplementation(() => new Promise((r) => (release = r)));
        const probe = counter.hit('k', 1000, 1, 1000);
        await Promise.resolve();
        await expect(counter.hit('k', 1000, 1, 1000)).rejects.toThrow('tạm ngắt');
        await expect(counter.hit('k', 1000, 1, 1000)).rejects.toThrow('tạm ngắt');
        release([1, 0, 1000]);
        await expect(probe).resolves.toEqual({ hits: 1, blocked: false, ms: 1000 });
        evalFn.mockResolvedValue([2, 0, 900]);
        await expect(counter.hit('k', 1000, 5, 1000)).resolves.toMatchObject({ hits: 2 });
        expect(evalFn).toHaveBeenCalledTimes(2);
      } finally {
        spy.mockRestore();
      }
    });
  });

  it('blockedMs: PTTL âm (không có khoá) là 0', async () => {
    expect(await counterWith({ status: 'ready', pttl: jest.fn().mockResolvedValue(-2) }).blockedMs('k')).toBe(0);
  });
});
