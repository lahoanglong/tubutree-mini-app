import { EventEmitter } from 'node:events';
import { ConfigInvalidationBus, CONFIG_CROSS_INVALIDATE_KEY, CONFIG_INVALIDATE_ALL, CONFIG_INVALIDATE_CHANNEL } from './config-invalidation-bus';
import { SystemConfigService } from './system-config.service';

/** Redis giả: một "máy chủ" chung, mỗi tiến trình có kết nối đăng ký riêng (giống ioredis.duplicate()). */
class FakeRedis {
  private readonly hub = new EventEmitter();
  published: string[] = [];
  private readonly subs: EventEmitter[] = [];
  reconnect() {
    for (const e of this.subs) e.emit('ready');
  }
  client() {
    const hub = this.hub;
    const published = this.published;
    const subs = this.subs;
    return {
      publish: async (channel: string, message: string) => {
        published.push(message);
        hub.emit(channel, message);
        return 1;
      },
      duplicate: () => {
        const ev = new EventEmitter();
        subs.push(ev);
        return {
          subscribe: async (channel: string) => {
            hub.on(channel, (m: string) => ev.emit('message', channel, m));
            ev.emit('ready');
          },
          on: (event: string, l: (...a: unknown[]) => void) => ev.on(event, l),
          quit: async () => undefined,
          disconnect: () => undefined,
        };
      },
    };
  }
}

/** Một "tiến trình API": DB chung (Map), cache và bus riêng. */
function node(redis: FakeRedis | null, db: Map<string, unknown>) {
  const queue = redis ? ({ client: Promise.resolve(redis.client()) } as never) : undefined;
  const bus = new ConfigInvalidationBus(queue);
  const reads = jest.fn();
  const findUnique = jest.fn(async ({ where: { key } }: { where: { key: string } }) => {
    reads(key);
    return db.has(key) ? { key, value: db.get(key) } : null;
  });
  const prisma = { systemConfig: { findUnique } };
  const svc = new SystemConfigService(prisma as never, undefined, bus);
  // set() thật cần transaction; mô phỏng phần ghi rồi gọi đúng afterWrite như set() thật.
  const write = async (key: string, value: unknown) => {
    db.set(key, value);
    (svc as unknown as { afterWrite(k: string): void }).afterWrite(key);
  };
  return { svc, bus, reads, findUnique, write };
}

const tick = () => new Promise((r) => setTimeout(r, 10));

describe('báo đổi cấu hình chéo tiến trình (W285)', () => {
  it('cờ tắt (mặc định): B vẫn đọc bản cache cũ sau khi A ghi, không tin nào được gửi (hành vi cũ)', async () => {
    const redis = new FakeRedis();
    const db = new Map<string, unknown>([['flash.enabled', true]]);
    const a = node(redis, db);
    const b = node(redis, db);
    a.bus.onModuleInit();
    b.bus.onModuleInit();
    await tick();
    expect(await b.svc.get('flash.enabled', false)).toBe(true);
    await a.write('flash.enabled', false);
    await tick();
    expect(redis.published).toEqual([]);
    expect(await b.svc.get('flash.enabled', false)).toBe(true);
    expect(await a.svc.get('flash.enabled', true)).toBe(false);
  });

  it('cờ bật: A tắt khẩn, B đọc giá trị mới ngay (không chờ 60 giây)', async () => {
    const redis = new FakeRedis();
    const db = new Map<string, unknown>([['flash.enabled', true], [CONFIG_CROSS_INVALIDATE_KEY, true]]);
    const a = node(redis, db);
    const b = node(redis, db);
    a.bus.onModuleInit();
    b.bus.onModuleInit();
    await tick();
    expect(await b.svc.get('flash.enabled', false)).toBe(true);
    await a.write('flash.enabled', false);
    await tick();
    expect(redis.published).toHaveLength(1);
    expect(await b.svc.get('flash.enabled', true)).toBe(false);
  });

  it('chỉ xoá đúng khoá được báo: khoá khác của B vẫn từ cache', async () => {
    const redis = new FakeRedis();
    const db = new Map<string, unknown>([['a.x', 1], ['a.y', 2], [CONFIG_CROSS_INVALIDATE_KEY, true]]);
    const a = node(redis, db);
    const b = node(redis, db);
    a.bus.onModuleInit();
    b.bus.onModuleInit();
    await tick();
    await b.svc.get('a.x', 0);
    await b.svc.get('a.y', 0);
    b.reads.mockClear();
    await a.write('a.x', 10);
    await tick();
    expect(await b.svc.get('a.y', 0)).toBe(2);
    expect(b.reads).not.toHaveBeenCalled();
    expect(await b.svc.get('a.x', 0)).toBe(10);
    expect(b.reads).toHaveBeenCalledWith('a.x');
  });

  it('tin của chính mình bị bỏ (không vòng lặp)', async () => {
    const redis = new FakeRedis();
    const db = new Map<string, unknown>([[CONFIG_CROSS_INVALIDATE_KEY, true]]);
    const a = node(redis, db);
    a.bus.onModuleInit();
    await tick();
    const handler = jest.fn();
    a.bus.listen(handler);
    await a.write('x.y', 1);
    await tick();
    expect(handler).not.toHaveBeenCalled();
  });

  it('lần đọc đang dở ở B lúc tin tới không ghi giá trị cũ vào cache', async () => {
    const db = new Map<string, unknown>([['k.v', 'cu']]);
    const b = node(null, db);
    b.findUnique.mockImplementationOnce(async () => {
      b.bus.receive(JSON.stringify({ o: 'khac', k: 'k.v' }));
      return { key: 'k.v', value: 'cu' };
    });
    expect(await b.svc.get('k.v', '')).toBe('cu');
    db.set('k.v', 'moi');
    expect(await b.svc.get('k.v', '')).toBe('moi');
  });

  it('Redis nối lại (ready lần 2): báo xoá cả cache, và tin "*" xoá mọi khoá', async () => {
    const redis = new FakeRedis();
    const db = new Map<string, unknown>([['k.a', 1]]);
    const b = node(redis, db);
    const seen: string[] = [];
    b.bus.listen((k) => seen.push(k));
    b.bus.onModuleInit();
    await tick();
    expect(seen).not.toContain(CONFIG_INVALIDATE_ALL); // lần ready đầu tiên không xoá gì
    redis.reconnect();
    expect(seen).toContain(CONFIG_INVALIDATE_ALL);
    await b.svc.get('k.a', 0);
    db.set('k.a', 2);
    b.bus.receive(JSON.stringify({ o: 'khac', k: CONFIG_INVALIDATE_ALL }));
    expect(await b.svc.get('k.a', 0)).toBe(2);
  });

  it('không có Redis: bus không làm gì, không ném; ghi vẫn xoá cache cục bộ', async () => {
    const db = new Map<string, unknown>([['k.a', 1], [CONFIG_CROSS_INVALIDATE_KEY, true]]);
    const a = node(null, db);
    a.bus.onModuleInit();
    await expect(a.bus.publish('k.a')).resolves.toBeUndefined();
    await a.svc.get('k.a', 0);
    await a.write('k.a', 5);
    expect(await a.svc.get('k.a', 0)).toBe(5);
  });

  it('Redis lỗi khi báo: không ném', async () => {
    const bad = {
      client: Promise.resolve({
        publish: async () => {
          throw new Error('ECONNRESET');
        },
        duplicate: () => ({ subscribe: async () => undefined, on: () => undefined, quit: async () => undefined, disconnect: () => undefined }),
      }),
    } as never;
    const bus = new ConfigInvalidationBus(bad);
    await expect(bus.publish('k.a')).resolves.toBeUndefined();
  });

  it('tin hỏng hoặc thiếu khoá bị bỏ', () => {
    const bus = new ConfigInvalidationBus(undefined);
    const h = jest.fn();
    bus.listen(h);
    for (const raw of ['không phải json', '{}', '{"k":""}', '{"k":5}', null]) bus.receive(raw);
    expect(h).not.toHaveBeenCalled();
  });

  it('tên kênh cố định và tin chỉ mang tên khoá, không mang giá trị', async () => {
    expect(CONFIG_INVALIDATE_CHANNEL).toBe('tubu:config:invalidate');
    const redis = new FakeRedis();
    const bus = new ConfigInvalidationBus({ client: Promise.resolve(redis.client()) } as never);
    await bus.publish('payment.bank_account');
    expect(JSON.parse(redis.published[0]!)).toEqual({ o: bus.id, k: 'payment.bank_account' });
  });
});
