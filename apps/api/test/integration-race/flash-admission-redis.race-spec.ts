/**
 * Cổng vào Giờ vàng trên Redis THẬT: script Lua của RedisFlashAdmissionStore đi qua proxy client của BullMQ như production, và giữ
 * đúng luật của MemoryFlashAdmissionStore (spec đơn vị `flash-admission.spec.ts`). Khoá dùng mã suất ngẫu nhiên nên không đụng dữ liệu khác.
 * CI dựng service redis (race.yml); chạy tay cần TEST_REDIS_URL, ví dụ:
 *   TEST_REDIS_URL=redis://127.0.0.1:46589 npx jest -c test/integration-race/jest.config.js --runInBand 'flash-admission-redis\.race'
 */
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { RedisFlashAdmissionStore, type AcquireInput } from '../../src/modules/flash-sale/flash-admission';

const url = process.env.TEST_REDIS_URL;
(url ? describe : describe.skip)('cổng vào Giờ vàng trên Redis thật', () => {
  let queue: Queue;
  let store: RedisFlashAdmissionStore;
  const created: string[] = [];
  const item = () => {
    const id = `it-flash-${randomUUID()}`;
    created.push(id);
    return id;
  };
  const input = (itemId: string, over: Partial<AcquireInput> = {}): AcquireInput => ({
    itemId,
    qty: 1,
    ticket: randomUUID(),
    nowMs: Date.now(),
    leaseMs: 30_000,
    cap: 0,
    tokenTtlMs: 5_000,
    ...over,
  });

  beforeAll(async () => {
    const u = new URL(url as string);
    const db = Number(u.pathname.replace(/^\//, ''));
    queue = new Queue(`it-flash-admission-${Date.now()}`, {
      connection: {
        host: u.hostname,
        port: Number(u.port) || 6379,
        ...(u.username ? { username: decodeURIComponent(u.username) } : {}),
        ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
        ...(Number.isInteger(db) && db > 0 ? { db } : {}),
        maxRetriesPerRequest: null,
      },
    });
    store = new RedisFlashAdmissionStore(queue);
  });

  afterAll(async () => {
    const c = await queue.client;
    for (const id of created) await c.del(`tubu:flash:adm:${id}:t`, `tubu:flash:adm:${id}:q`);
    await queue.close();
  });

  it('chưa có vé: INIT; nạp vé kèm TTL rồi trừ; hết vé mà còn lượt đang giữ thì BUSY, các lượt xong hết thì SOLD_OUT', async () => {
    const id = item();
    expect(await store.acquire(input(id))).toBe('INIT');
    const a = input(id, { init: 2 });
    const b = input(id);
    expect(await store.acquire(a)).toBe('OK');
    expect(await store.acquire(b)).toBe('OK');
    // Hai lượt kia có thể hỏng và trả vé: khách sau thử lại, chưa báo hết suất.
    expect(await store.acquire(input(id))).toBe('BUSY');
    await store.release(id, 1, a.ticket, false);
    await store.release(id, 1, b.ticket, false);
    expect(await store.acquire(input(id))).toBe('SOLD_OUT');
    const c = await queue.client;
    const ttl = await c.pttl(`tubu:flash:adm:${id}:t`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(5_000);
  });

  it('nạp vé là SET một lần: hai lượt cùng nạp không cộng dồn', async () => {
    const id = item();
    const first = input(id, { init: 1 });
    expect(await store.acquire(first)).toBe('OK');
    await store.release(id, 1, first.ticket, false);
    expect(await store.acquire(input(id, { init: 1 }))).toBe('SOLD_OUT');
  });

  it('50 lượt chạy chồng tranh 7 vé: đúng 7 lượt vào', async () => {
    const id = item();
    const prime = input(id, { init: 7, qty: 0 });
    await store.acquire(prime);
    await store.release(id, 0, prime.ticket, false);
    const inputs = Array.from({ length: 50 }, () => input(id, { init: 7 }));
    const results = await Promise.all(inputs.map((i) => store.acquire(i)));
    expect(results.filter((r) => r === 'OK')).toHaveLength(7);
    // 7 lượt vào còn đang giữ: 43 lượt còn lại thử lại, chưa ai bị báo hết suất.
    expect(results.filter((r) => r === 'BUSY')).toHaveLength(43);
    // 7 lượt thành đơn (không trả vé): giờ mới là hết suất thật.
    await Promise.all(inputs.filter((_, k) => results[k] === 'OK').map((i) => store.release(id, 1, i.ticket, false)));
    expect(await store.acquire(input(id))).toBe('SOLD_OUT');
  });

  it('trần lượt cùng lúc: đủ chỗ thì BUSY và không trừ vé; trả chỗ thì vào được; chỗ quá hạn tự bị dọn', async () => {
    const id = item();
    const now = Date.now();
    const a = input(id, { init: 10, cap: 2, nowMs: now });
    expect(await store.acquire(a)).toBe('OK');
    expect(await store.acquire(input(id, { cap: 2, nowMs: now }))).toBe('OK');
    expect(await store.acquire(input(id, { cap: 2, nowMs: now }))).toBe('BUSY');
    const c = await queue.client;
    expect(await c.get(`tubu:flash:adm:${id}:t`)).toBe('8');
    await store.release(id, 1, a.ticket, false);
    expect(await store.acquire(input(id, { cap: 2, nowMs: now }))).toBe('OK');
    // Mọi chỗ đều quá hạn ở mốc now + leaseMs: lượt mới vào được dù chưa ai trả chỗ.
    expect(await store.acquire(input(id, { cap: 2, nowMs: now + 30_000 }))).toBe('OK');
  });

  it('trả chỗ có giveBack cộng lại vé đúng một lần; trả lần hai không cộng nữa', async () => {
    const id = item();
    const a = input(id, { init: 1 });
    expect(await store.acquire(a)).toBe('OK');
    await store.release(id, 1, a.ticket, true);
    await store.release(id, 1, a.ticket, true);
    const c = await queue.client;
    expect(await c.get(`tubu:flash:adm:${id}:t`)).toBe('1');
  });

  it('forget bỏ vé: lần sau phải nạp lại từ DB', async () => {
    const id = item();
    expect(await store.acquire(input(id, { init: 3 }))).toBe('OK');
    await store.forget(id);
    expect(await store.acquire(input(id))).toBe('INIT');
  });
});
