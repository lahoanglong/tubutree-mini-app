/**
 * D4: bộ đếm trần chung (RedisThrottleCounter) trên Redis THẬT, qua proxy client của BullMQ như production. Hai Queue = hai kết nối, giả lập hai
 * tiến trình API gọi cùng lúc. Khoá ngẫu nhiên nên không đụng dữ liệu khác; mọi khoá tự hết hạn.
 * CI dựng service redis (race.yml); chạy tay cần TEST_REDIS_URL, ví dụ:
 *   TEST_REDIS_URL=redis://127.0.0.1:6381/15 npx jest -c test/integration-race/jest.config.js --runInBand 'throttle-shared-counter-redis\.race'
 */
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { RedisThrottleCounter, THROTTLE_REDIS_PREFIX } from '../../src/common/throttle/shared-throttle-counter';

const url = process.env.TEST_REDIS_URL;

function openQueue(tag: string): Queue {
  const u = new URL(url as string);
  const db = Number(u.pathname.replace(/^\//, ''));
  return new Queue(`it-throttle-${tag}-${Date.now()}`, {
    connection: {
      host: u.hostname,
      port: Number(u.port) || 6379,
      ...(u.username ? { username: decodeURIComponent(u.username) } : {}),
      ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
      ...(Number.isInteger(db) && db > 0 ? { db } : {}),
      maxRetriesPerRequest: null,
    },
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

(url ? describe : describe.skip)('D4: bộ đếm trần chung trên Redis thật', () => {
  let qa: Queue;
  let qb: Queue;
  let a: RedisThrottleCounter;
  let b: RedisThrottleCounter;
  const key = () => `it:${randomUUID()}`;

  beforeAll(async () => {
    qa = openQueue('a');
    qb = openQueue('b');
    await Promise.all([qa.waitUntilReady(), qb.waitUntilReady()]);
    a = new RedisThrottleCounter(qa);
    b = new RedisThrottleCounter(qb);
  });

  afterAll(async () => {
    await qa.close();
    await qb.close();
  });

  it('đếm chung hai tiến trình: vượt trần thì chặn đúng thời gian chặn, lượt bị chặn không đếm', async () => {
    const k = key();
    expect(await a.hit(k, 60_000, 3, 900_000)).toMatchObject({ hits: 1, blocked: false });
    expect(await b.hit(k, 60_000, 3, 900_000)).toMatchObject({ hits: 2, blocked: false });
    const third = await a.hit(k, 60_000, 3, 900_000);
    expect(third).toMatchObject({ hits: 3, blocked: false });
    expect(third.ms).toBeGreaterThan(55_000);
    expect(third.ms).toBeLessThanOrEqual(60_000);
    const fourth = await b.hit(k, 60_000, 3, 900_000);
    expect(fourth).toMatchObject({ blocked: true });
    expect(fourth.ms).toBeGreaterThan(890_000);
    expect(await a.hit(k, 60_000, 3, 900_000)).toMatchObject({ hits: 4, blocked: true });
    expect(await a.blockedMs(k)).toBeGreaterThan(890_000);
    expect(await b.blockedMs(k)).toBeGreaterThan(890_000);
  });

  it('hết chặn thì đếm lại từ 1; hết cửa sổ thì bộ đếm về 0', async () => {
    const k = key();
    expect(await a.hit(k, 300, 1, 400)).toMatchObject({ hits: 1, blocked: false });
    expect(await b.hit(k, 300, 1, 400)).toMatchObject({ blocked: true });
    await sleep(450);
    expect(await a.blockedMs(k)).toBe(0);
    expect(await b.hit(k, 300, 1, 400)).toMatchObject({ hits: 1, blocked: false });
    await sleep(350);
    expect(await a.hit(k, 300, 1, 400)).toMatchObject({ hits: 1, blocked: false });
  });

  it('40 lượt song song từ hai kết nối, trần 10: đúng 10 lượt qua', async () => {
    const k = key();
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? a : b).hit(k, 60_000, 10, 60_000)));
    expect(results.filter((r) => !r.blocked)).toHaveLength(10);
  });

  it('khoá luôn có hạn (không đọng trong Redis) và nằm dưới tiền tố riêng', async () => {
    const k = key();
    await a.hit(k, 60_000, 1, 120_000);
    const client = await qa.client;
    expect(await client.pttl(`${THROTTLE_REDIS_PREFIX}${k}:h`)).toBeGreaterThan(0);
    await a.hit(k, 60_000, 1, 120_000);
    expect(await client.pttl(`${THROTTLE_REDIS_PREFIX}${k}:b`)).toBeGreaterThan(110_000);
    expect(await client.exists(`${THROTTLE_REDIS_PREFIX}${k}:h`)).toBe(0);
  });
});
