import type { Queue } from 'bullmq';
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
    const started = Date.now();
    await expect(counterWith({ status: 'ready', eval: () => new Promise(() => undefined) }).hit('k', 1000, 1, 1000)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('blockedMs: PTTL âm (không có khoá) là 0', async () => {
    expect(await counterWith({ status: 'ready', pttl: jest.fn().mockResolvedValue(-2) }).blockedMs('k')).toBe(0);
  });
});
