import { getQueueToken } from '@nestjs/bullmq';
import { Controller, type ExecutionContext, Get, Global, type INestApplication, Module, Post } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { QUEUE_NOTIFICATIONS } from '../../jobs/queues';
import { Public } from '../decorators/public.decorator';
import { AppThrottlerGuard } from './app-throttler.guard';
import { type SharedThrottleCounter, type SharedThrottleHit, THROTTLE_SHARED_COUNTER } from './shared-throttle-counter';
import { LookupThrottle, sharedThrottleKey, ThrottleRefusalMessage, throttlerRootModule } from './throttle.config';

/**
 * D4 (security-pentest-audit-18-12): trần tra đơn khách phải đếm chung mọi tiến trình API. Hai app Nest dựng riêng (mỗi app một bộ nhớ throttle,
 * như hai tiến trình) cùng dùng một bộ đếm chung giả lập Redis: tổng lượt của cả hai mới là thứ bị chặn. Lua của bộ đếm Redis thật được kiểm ở
 * shared-throttle-counter.redis.spec.ts.
 */

const BYPASS = 'ssr-bypass-token-0123456789abcdef0123456789';

/** Cùng ngữ nghĩa với Lua của RedisThrottleCounter: cửa sổ cố định, vượt trần thì chặn, lượt bị chặn không đếm. */
class FakeSharedCounter implements SharedThrottleCounter {
  readonly calls: string[] = [];
  failing = false;
  private readonly hits = new Map<string, { n: number; until: number }>();
  private readonly blocks = new Map<string, number>();

  async hit(key: string, ttlMs: number, limit: number, blockMs: number): Promise<SharedThrottleHit> {
    this.calls.push(key);
    if (this.failing) throw new Error('redis down');
    const now = Date.now();
    const b = this.blocks.get(key) ?? 0;
    if (b > now) return { hits: limit + 1, blocked: true, ms: b - now };
    let w = this.hits.get(key);
    if (!w || w.until <= now) {
      w = { n: 0, until: now + ttlMs };
      this.hits.set(key, w);
    }
    w.n += 1;
    if (w.n > limit) {
      this.hits.delete(key);
      this.blocks.set(key, now + blockMs);
      return { hits: w.n, blocked: true, ms: blockMs };
    }
    return { hits: w.n, blocked: false, ms: w.until - now };
  }

  async blockedMs(key: string): Promise<number> {
    if (this.failing) throw new Error('redis down');
    return Math.max(0, (this.blocks.get(key) ?? 0) - Date.now());
  }
}

@Controller('probe')
class ProbeController {
  @Public()
  @Get('public')
  pub() {
    return { ok: true };
  }

  @Public()
  @LookupThrottle((req) => (req.body as { code?: string } | undefined)?.code, 3, 5, {
    identify: (req) => (req.body as { phone?: string } | undefined)?.phone,
    limit: 4,
    ttlMs: 900_000,
  })
  @ThrottleRefusalMessage({ code: 'PROBE_LIMIT', message: (m) => `Thử lại sau ${m} phút.` })
  @Post('lookup')
  lookup() {
    return { ok: true };
  }
}

async function bootProcess(counter: SharedThrottleCounter): Promise<{ app: INestApplication; base: string }> {
  @Global()
  @Module({ providers: [{ provide: THROTTLE_SHARED_COUNTER, useValue: counter }], exports: [THROTTLE_SHARED_COUNTER] })
  class FakeRedisModule {}

  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_ACCESS_SECRET: 'test-access-secret-0123456789' })] }), FakeRedisModule, throttlerRootModule()],
    controllers: [ProbeController],
    providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  app.set('trust proxy', 1);
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  return { app, base: `http://127.0.0.1:${addr.port}` };
}

function lookup(base: string, ip: string, code: string, phone: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${base}/probe/lookup`, {
    method: 'POST',
    headers: { 'x-forwarded-for': ip, 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ code, phone }),
  });
}

const status = async (p: Promise<Response>) => {
  const res = await p;
  await res.arrayBuffer();
  return res.status;
};

describe('D4: trần tra đơn khách đếm chung giữa các tiến trình', () => {
  const envBefore = process.env.THROTTLE_BYPASS_TOKEN;
  let counter: FakeSharedCounter;
  let a: { app: INestApplication; base: string };
  let b: { app: INestApplication; base: string };

  beforeEach(async () => {
    process.env.THROTTLE_BYPASS_TOKEN = BYPASS;
    counter = new FakeSharedCounter();
    a = await bootProcess(counter);
    b = await bootProcess(counter);
  });

  afterEach(async () => {
    await a.app.close();
    await b.app.close();
    if (envBefore === undefined) delete process.env.THROTTLE_BYPASS_TOKEN;
    else process.env.THROTTLE_BYPASS_TOKEN = envBefore;
  });

  it('trần theo mã đơn (3/phút): 2 lượt ở tiến trình A + 1 ở B là hết, lượt thứ 4 ở B bị 429 dù mỗi lượt một IP và một SĐT', async () => {
    expect(await status(lookup(a.base, '10.0.0.1', 'MA-1', '0900000001'))).toBe(201);
    expect(await status(lookup(a.base, '10.0.0.2', 'MA-1', '0900000002'))).toBe(201);
    expect(await status(lookup(b.base, '10.0.0.3', 'MA-1', '0900000003'))).toBe(201);
    const res = await lookup(b.base, '10.0.0.4', 'MA-1', '0900000004');
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ statusCode: 429, error: 'Too Many Requests', code: 'PROBE_LIMIT', message: 'Thử lại sau 1 phút.' });
    expect(await status(lookup(a.base, '10.0.0.5', 'MA-1', '0900000005'))).toBe(429);
  });

  it('trần theo IP (5/phút) cộng cả hai tiến trình', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 7; i++) codes.push(await status(lookup(i % 2 ? b.base : a.base, '10.1.0.1', `IP-${i}`, `09100000${i}0`)));
    expect(codes.filter((c) => c === 429)).toHaveLength(2);
  });

  it('trần theo SĐT (4/15 phút) cộng cả hai tiến trình, mỗi lượt khác mã và khác IP; báo đúng 15 phút', async () => {
    for (let i = 0; i < 4; i++) expect(await status(lookup(i % 2 ? b.base : a.base, `10.2.${i}.1`, `SDT-${i}`, '0922000111'))).toBe(201);
    const res = await lookup(b.base, '10.2.9.1', 'SDT-9', '0922000111');
    expect(res.status).toBe(429);
    expect(((await res.json()) as { message: string }).message).toBe('Thử lại sau 15 phút.');
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(890);
  });

  it('token x-throttle-bypass không miễn lớp này: trần mã vẫn chặn khi mọi lượt mang đúng token', async () => {
    const codes: number[] = [];
    const bypass = { 'x-throttle-bypass': BYPASS };
    for (let i = 0; i < 6; i++) codes.push(await status(lookup(i % 2 ? b.base : a.base, `10.3.${i}.1`, 'MA-BYPASS', `09300000${i}0`, bypass)));
    expect(codes.filter((c) => c === 429)).toHaveLength(3);
  });

  it('token x-throttle-bypass cũng không miễn trần IP và trần SĐT', async () => {
    const bypass = { 'x-throttle-bypass': BYPASS };
    const ipCodes: number[] = [];
    for (let i = 0; i < 7; i++) ipCodes.push(await status(lookup(i % 2 ? b.base : a.base, '10.4.0.1', `BIP-${i}`, `09400000${i}0`, bypass)));
    expect(ipCodes.filter((c) => c === 429)).toHaveLength(2);
    const phoneCodes: number[] = [];
    for (let i = 0; i < 6; i++) phoneCodes.push(await status(lookup(i % 2 ? b.base : a.base, `10.5.${i}.1`, `BSDT-${i}`, '0955000111', bypass)));
    expect(phoneCodes.filter((c) => c === 429)).toHaveLength(2);
  });

  it('kho chung lỗi: không 500, không mở toang — mỗi tiến trình vẫn chặn theo bộ nhớ của mình', async () => {
    counter.failing = true;
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push(await status(lookup(a.base, `10.6.${i}.1`, 'MA-DOWN', `09600000${i}0`)));
    expect(codes).toEqual([201, 201, 201, 429, 429]);
  });

  it('kho không lưu mã đơn, SĐT hay IP dạng thô', async () => {
    await status(lookup(a.base, '10.7.0.1', 'MA-RAW-777', '0977000111'));
    expect(counter.calls.length).toBeGreaterThan(0);
    for (const key of counter.calls) {
      expect(key).not.toContain('MA-RAW-777');
      expect(key).not.toContain('0977000111');
      expect(key).not.toContain('10.7.0.1');
    }
  });

  it('app thật: không tự cấp bộ đếm thì dùng Redis của hàng đợi thông báo (QueueModule @Global), không lặng lẽ rơi về bộ nhớ', async () => {
    const evalFn = jest.fn().mockResolvedValue([1, 0, 60_000]);
    @Global()
    @Module({
      providers: [{ provide: getQueueToken(QUEUE_NOTIFICATIONS), useValue: { client: Promise.resolve({ status: 'ready', eval: evalFn, pttl: jest.fn() }) } }],
      exports: [getQueueToken(QUEUE_NOTIFICATIONS)],
    })
    class FakeQueueModule {}
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_ACCESS_SECRET: 'test-access-secret-0123456789' })] }), FakeQueueModule, throttlerRootModule()],
      controllers: [ProbeController],
      providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
    }).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as { port: number };
    try {
      expect(await status(lookup(`http://127.0.0.1:${port}`, '10.9.0.1', 'MA-Q', '0999000111'))).toBe(201);
      expect(evalFn).toHaveBeenCalledTimes(3);
    } finally {
      await app.close();
    }
  });

  it('IP đã bị chặn: lượt đổi mã/SĐT ngẫu nhiên không ghi thêm khoá mã hay SĐT vào Redis (Redis chung với hàng đợi, noeviction)', async () => {
    for (let i = 0; i < 5; i++) expect(await status(lookup(a.base, '10.10.0.1', `FLOOD-${i}`, `09101000${i}0`))).toBe(201);
    // Lượt thứ 6 là lượt chạm trần IP: lúc vào IP chưa bị chặn nên trần mã đơn của nó vẫn được đếm.
    expect(await status(lookup(a.base, '10.10.0.1', 'FLOOD-5', '0910100050'))).toBe(429);
    counter.calls.length = 0;
    for (let i = 6; i < 16; i++) expect(await status(lookup(i % 2 ? b.base : a.base, '10.10.0.1', `FLOOD-${i}`, `0910100${String(i).padStart(2, '0')}0`))).toBe(429);
    expect(counter.calls.filter((k) => !k.startsWith('authIp:'))).toEqual([]);
  });

  it('CGNAT: khách gõ lại một mã đã bị chặn không ăn vào trần IP của người chung mạng', async () => {
    for (let i = 0; i < 6; i++) await status(lookup(i % 2 ? b.base : a.base, '10.11.0.1', 'MA-KET', `09110000${i}0`));
    const codes: number[] = [];
    for (let i = 0; i < 2; i++) codes.push(await status(lookup(i % 2 ? b.base : a.base, '10.11.0.1', `MA-KHAC-${i}`, `09110001${i}0`)));
    expect(codes).toEqual([201, 201]);
  });

  it('khoá Redis là HMAC theo bí mật máy chủ: không băm ngược được mã/SĐT bằng cách thử mọi giá trị khi chỉ đọc được Redis', () => {
    const ctx = { getClass: () => ({ name: 'C' }), getHandler: () => ({ name: 'h' }) } as unknown as ExecutionContext;
    const before = process.env.JWT_ACCESS_SECRET;
    try {
      process.env.JWT_ACCESS_SECRET = 'secret-one-0123456789abcdef0123456789';
      const k1 = sharedThrottleKey(ctx, 'lookup:abc', 'default');
      process.env.JWT_ACCESS_SECRET = 'secret-two-0123456789abcdef0123456789';
      const k2 = sharedThrottleKey(ctx, 'lookup:abc', 'default');
      expect(k1).not.toBe(k2);
      expect(k1).not.toContain(createHash('sha256').update('C-h-default-lookup:abc').digest('hex'));
    } finally {
      if (before === undefined) delete process.env.JWT_ACCESS_SECRET;
      else process.env.JWT_ACCESS_SECRET = before;
    }
  });

  it('route không gắn LookupThrottle không gọi kho chung', async () => {
    for (let i = 0; i < 5; i++) await status(fetch(`${a.base}/probe/public`, { headers: { 'x-forwarded-for': '10.8.0.1' } }));
    expect(counter.calls).toEqual([]);
  });
});
