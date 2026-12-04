import { ServerErrorWindow, SERVER_ERROR_MAX_KEYS_PER_MINUTE } from './server-error-window';
import { ServerErrorSharedService, SERVER_ERROR_BREAKER_THRESHOLD, parseServerErrorStore } from './server-error-shared.service';

const NOW = new Date('2026-12-12T05:30:30Z');
const MIN = Math.floor(NOW.getTime() / 60_000);

/** Redis giả đủ cho Lua đếm và hgetall: một kho dùng chung cho nhiều "instance". */
class FakeRedis {
  hashes = new Map<string, Map<string, number>>();
  evalCalls = 0;
  failing = false;
  status = 'ready';
  async eval(_script: string, _n: number, key: string, field: string, other: string, cap: number) {
    this.evalCalls += 1;
    if (this.failing) throw new Error('ECONNRESET');
    const h = this.hashes.get(key) ?? new Map<string, number>();
    this.hashes.set(key, h);
    const f = !h.has(field) && h.size >= Number(cap) ? other : field;
    h.set(f, (h.get(f) ?? 0) + 1);
    return 1;
  }
  async hgetall(key: string) {
    if (this.failing) throw new Error('ECONNRESET');
    return Object.fromEntries([...(this.hashes.get(key) ?? [])].map(([k, v]) => [k, String(v)]));
  }
}

async function instance(redis: FakeRedis, mode: string) {
  const win = new ServerErrorWindow(new Date('2026-12-12T00:00:00Z'));
  const svc = new ServerErrorSharedService({ get: async () => mode } as never, { client: Promise.resolve(redis) } as never);
  (svc as unknown as { window: unknown }).window = win;
  svc.onModuleInit();
  await svc.refresh();
  return { win, svc };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

describe('parseServerErrorStore', () => {
  it.each([['redis', 'redis'], ['memory', 'memory'], ['Redis', 'memory'], [undefined, 'memory'], [true, 'memory'], ['', 'memory']])('%p → %p', (raw, want) => {
    expect(parseServerErrorStore(raw)).toBe(want);
  });
});

describe('bộ đếm 5xx dùng chung nhiều instance (W286)', () => {
  it('mặc định memory: không lệnh Redis nào, snapshotAsync = bản trong bộ nhớ', async () => {
    const redis = new FakeRedis();
    const a = await instance(redis, 'memory');
    a.win.record('GET /api/x', 500, NOW);
    await settle();
    expect(redis.evalCalls).toBe(0);
    expect((await a.win.snapshotAsync(NOW)).total).toBe(1);
  });

  it('redis: hai instance ghi, mỗi trang thấy TỔNG của cả hai', async () => {
    const redis = new FakeRedis();
    const a = await instance(redis, 'redis');
    const b = await instance(redis, 'redis');
    for (let i = 0; i < 3; i++) a.win.record('GET /api/a', 500, NOW);
    for (let i = 0; i < 4; i++) b.win.record('GET /api/a', 502, NOW);
    b.win.record('POST /api/b', 500, NOW);
    await settle();
    const sa = await a.win.snapshotAsync(NOW);
    const sb = await b.win.snapshotAsync(NOW);
    expect(sa.total).toBe(8);
    expect(sb.total).toBe(8);
    expect(sa.routes[0]).toMatchObject({ route: 'GET /api/a', count: 7 });
    expect(a.win.snapshot(NOW).total).toBe(3);
    expect(b.win.snapshot(NOW).total).toBe(5);
  });

  it('chỉ tính 5 phút gần nhất: bucket cũ hơn bị bỏ', async () => {
    const redis = new FakeRedis();
    const a = await instance(redis, 'redis');
    redis.hashes.set(`tubu:5xx:${MIN - 9}`, new Map([['500|GET /api/cu', 99]]));
    redis.hashes.set(`tubu:5xx:${MIN - 2}`, new Map([['500|GET /api/moi', 4]]));
    expect((await a.win.snapshotAsync(NOW)).total).toBe(4);
  });

  it('vượt trần số khoá mỗi phút thì gom vào "(khác)" như bộ nhớ', async () => {
    const redis = new FakeRedis();
    const a = await instance(redis, 'redis');
    for (let i = 0; i < SERVER_ERROR_MAX_KEYS_PER_MINUTE + 20; i++) a.win.record(`GET /api/r${i}`, 500, NOW);
    await settle();
    const h = redis.hashes.get(`tubu:5xx:${MIN}`)!;
    expect(h.size).toBe(SERVER_ERROR_MAX_KEYS_PER_MINUTE + 1);
    expect(h.get('500|(khác)')).toBe(20);
  });

  it('Redis lỗi khi đọc: rơi về số của instance này, không ném', async () => {
    const redis = new FakeRedis();
    const a = await instance(redis, 'redis');
    a.win.record('GET /api/a', 500, NOW);
    await settle();
    redis.failing = true;
    expect((await a.win.snapshotAsync(NOW)).total).toBe(1);
  });

  it('Redis lỗi khi ghi: record không ném, bộ nhớ vẫn đếm; lỗi liên tiếp mở breaker (ngừng gửi lệnh)', async () => {
    const redis = new FakeRedis();
    const a = await instance(redis, 'redis');
    redis.failing = true;
    for (let i = 0; i < SERVER_ERROR_BREAKER_THRESHOLD + 5; i++) {
      expect(() => a.win.record('GET /api/a', 500, NOW)).not.toThrow();
      await settle();
    }
    expect(a.win.snapshot(NOW).total).toBe(SERVER_ERROR_BREAKER_THRESHOLD + 5);
    expect(redis.evalCalls).toBe(SERVER_ERROR_BREAKER_THRESHOLD);
  });

  it('kết nối Redis chưa ready: không gửi lệnh', async () => {
    const redis = new FakeRedis();
    redis.status = 'reconnecting';
    const a = await instance(redis, 'redis');
    a.win.record('GET /api/a', 500, NOW);
    await settle();
    expect(redis.evalCalls).toBe(0);
  });

  it('đổi Config từ redis về memory: ngừng ghi và ngừng đọc Redis', async () => {
    const redis = new FakeRedis();
    let mode = 'redis';
    const win = new ServerErrorWindow(new Date('2026-12-12T00:00:00Z'));
    const svc = new ServerErrorSharedService({ get: async () => mode } as never, { client: Promise.resolve(redis) } as never);
    (svc as unknown as { window: unknown }).window = win;
    svc.onModuleInit();
    await svc.refresh();
    win.record('GET /api/a', 500, NOW);
    await settle();
    expect(redis.evalCalls).toBe(1);
    mode = 'memory';
    await svc.refresh();
    win.record('GET /api/a', 500, NOW);
    await settle();
    expect(redis.evalCalls).toBe(1);
    expect((await win.snapshotAsync(NOW)).total).toBe(2);
    svc.onModuleDestroy();
  });

  it('không có hàng đợi Redis (test/dev): không gắn gì, trang dùng bộ nhớ', async () => {
    const win = new ServerErrorWindow(new Date('2026-12-12T00:00:00Z'));
    const svc = new ServerErrorSharedService({ get: async () => 'redis' } as never, undefined);
    (svc as unknown as { window: unknown }).window = win;
    svc.onModuleInit();
    win.record('GET /api/a', 500, NOW);
    expect((await win.snapshotAsync(NOW)).total).toBe(1);
  });

  it('không lưu URL thật hay nội dung: khoá chỉ gồm mã và khuôn route', async () => {
    const redis = new FakeRedis();
    const a = await instance(redis, 'redis');
    a.win.record('GET /api/orders/:code', 500, NOW);
    await settle();
    expect([...redis.hashes.get(`tubu:5xx:${MIN}`)!.keys()]).toEqual(['500|GET /api/orders/:code']);
  });
});
