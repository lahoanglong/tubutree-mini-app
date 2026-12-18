import { Controller, Get, type INestApplication, Post, ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AuthController } from '../../modules/auth/auth.controller';
import { AuthService } from '../../modules/auth/auth.service';
import { JwtStrategy } from '../../modules/auth/strategies/jwt.strategy';
import { SessionStateService } from '../../modules/auth/session-state.service';
import { PrismaService } from '../../prisma/prisma.service';
import { Public } from '../decorators/public.decorator';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { AppThrottlerGuard } from './app-throttler.guard';
import { LookupThrottle, StaffLookupThrottle, ThrottleRefusalMessage, throttlerRootModule } from './throttle.config';

/**
 * Chính sách Q-22 (C-005, C-033), chạy qua HTTP thật với đúng thứ tự guard toàn cục của
 * app.module (JwtAuthGuard trước, throttle sau) và đúng decorator trên AuthController.
 */

const SECRET = 'test-access-secret-0123456789';
const BYPASS = 'ssr-bypass-token-0123456789abcdef0123456789';
const DEFAULT_LIMIT = 300;
const SSR_LIMIT = 3000;

@Controller('probe')
class ProbeController {
  @Public()
  @Get('public')
  pub() {
    return { ok: true };
  }

  @Public()
  @Post('public-write')
  pubWrite() {
    return { ok: true };
  }

  @Get('private')
  priv() {
    return { ok: true };
  }

  @StaffLookupThrottle(5)
  @Get('staff-lookup')
  staffLookup() {
    return { ok: true };
  }

  @Public()
  @LookupThrottle((req) => (req.body as { code?: string } | undefined)?.code, 50, 50, {
    identify: (req) => (req.body as { phone?: string } | undefined)?.phone,
    limit: 3,
    ttlMs: 900_000,
  })
  @ThrottleRefusalMessage({ code: 'PROBE_LIMIT', message: (m) => `Thử lại sau ${m} phút.` })
  @Post('lookup')
  lookup() {
    return { ok: true };
  }

  @Public()
  @LookupThrottle((req) => (req.body as { code?: string } | undefined)?.code, 2, 6, {
    identify: (req) => (req.body as { phone?: string } | undefined)?.phone,
    limit: 2,
    ttlMs: 900_000,
  })
  @ThrottleRefusalMessage({ code: 'PROBE_LIMIT', message: (m) => `Thử lại sau ${m} phút.` })
  @Post('lookup-tight')
  lookupTight() {
    return { ok: true };
  }

  @Public()
  @LookupThrottle((req) => (req.body as { code?: string } | undefined)?.code, 2, 50, {
    identify: (req) => (req.body as { phone?: string } | undefined)?.phone,
    limit: 50,
    ttlMs: 900_000,
  })
  @Post('lookup-plain')
  lookupPlain() {
    return { ok: true };
  }
}

const loginResult = { accessToken: 'a', refreshToken: 'r', user: { id: 'u' } };

// ConfigService đọc process.env trước giá trị `load`, mà jest đã nạp .env của máy dev.
const savedEnv = { JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET, THROTTLE_BYPASS_TOKEN: process.env.THROTTLE_BYPASS_TOKEN };
afterAll(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

async function bootApp(bypassToken: string): Promise<{ app: INestApplication; base: string }> {
  process.env.JWT_ACCESS_SECRET = SECRET;
  process.env.THROTTLE_BYPASS_TOKEN = bypassToken;
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_REFRESH_TTL_DAYS: 30 })] }),
      PassportModule,
      throttlerRootModule(),
    ],
    controllers: [AuthController, ProbeController],
    providers: [
      JwtStrategy,
      {
        provide: AuthService,
        useValue: {
          loginAsGuest: jest.fn().mockResolvedValue(loginResult),
          refresh: jest.fn().mockResolvedValue(loginResult),
          loginWithZaloMiniApp: jest.fn().mockResolvedValue(loginResult),
          loginWithZaloOAuth: jest.fn().mockResolvedValue(loginResult),
        },
      },
      { provide: PrismaService, useValue: {} },
      {
        provide: SessionStateService,
        useValue: {
          get: async (id: string) => ({ role: id.startsWith('staff-') ? 'STAFF' : id.startsWith('admin-') ? 'ADMIN' : 'CUSTOMER', isBlocked: false }),
        },
      },
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: APP_GUARD, useClass: AppThrottlerGuard },
    ],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  app.set('trust proxy', 1);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  return { app, base: `http://127.0.0.1:${addr.port}` };
}

const jwt = new JwtService();
const tokenFor = (sub: string) => jwt.sign({ sub, role: 'CUSTOMER' }, { secret: SECRET, expiresIn: '15m' });

type Call = { path: string; method?: 'GET' | 'POST'; ip: string; headers?: Record<string, string>; body?: unknown };

async function hit(base: string, c: Call): Promise<number> {
  const res = await fetch(base + c.path, {
    method: c.method ?? 'GET',
    headers: {
      'x-forwarded-for': c.ip,
      ...(c.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...c.headers,
    },
    body: c.body !== undefined ? JSON.stringify(c.body) : undefined,
  });
  await res.arrayBuffer();
  return res.status;
}

/** Lô 25 request song song: chỉ so tổng số 429, không so vị trí, vì thứ tự trong lô không cố định. */
async function hitMany(base: string, n: number, make: (i: number) => Call): Promise<number[]> {
  const out: number[] = [];
  for (let start = 0; start < n; start += 25) {
    const batch = Array.from({ length: Math.min(25, n - start) }, (_, k) => hit(base, make(start + k)));
    out.push(...(await Promise.all(batch)));
  }
  return out;
}

const count429 = (codes: number[]) => codes.filter((c) => c === 429).length;
const ssrCallProbe = (ip: string) => () => ({ path: '/probe/public', ip, headers: { 'x-throttle-bypass': BYPASS } });

describe('AppThrottlerGuard (Q-22)', () => {
  let app: INestApplication;
  let base: string;

  beforeEach(async () => {
    ({ app, base } = await bootApp(BYPASS));
  });
  afterEach(async () => {
    await app.close();
  });

  describe('đếm theo userId khi có JWT hợp lệ, theo IP khi chưa', () => {
    it('hai tài khoản chung một IP không ăn chung một suất (route cần đăng nhập)', async () => {
      const a = tokenFor('user-a');
      const b = tokenFor('user-b');
      const codes = await hitMany(base, 140, (i) => ({
        path: '/probe/private',
        ip: '203.0.113.7',
        headers: { authorization: `Bearer ${i % 2 ? a : b}` },
      }));
      expect(count429(codes)).toBe(0);
    });

    it('route @Public cũng đếm theo userId khi request mang JWT hợp lệ', async () => {
      const a = tokenFor('user-a');
      const b = tokenFor('user-b');
      const codes = await hitMany(base, 140, (i) => ({
        path: '/probe/public',
        ip: '203.0.113.8',
        headers: { authorization: `Bearer ${i % 2 ? a : b}` },
      }));
      expect(count429(codes)).toBe(0);
    });

    it('một tài khoản vượt giới hạn chung thì bị 429 dù đổi IP liên tục', async () => {
      const a = tokenFor('user-a');
      const codes = await hitMany(base, DEFAULT_LIMIT + 5, (i) => ({
        path: '/probe/private',
        ip: `198.51.100.${i % 250}`,
        headers: { authorization: `Bearer ${a}` },
      }));
      expect(count429(codes)).toBe(5);
    });

    describe('tài khoản khách tự tạo (zaloId guest_…) trên route @Public', () => {
      const guestToken = (sub: string) => jwt.sign({ sub, role: 'CUSTOMER', zaloId: `guest_dev-${sub}` }, { secret: SECRET, expiresIn: '15m' });
      const zaloToken = (sub: string) => jwt.sign({ sub, role: 'CUSTOMER', zaloId: `zalo-${sub}` }, { secret: SECRET, expiresIn: '15m' });
      const write = (token: string, ip: string): Call => ({ path: '/probe/public-write', method: 'POST', ip, headers: { authorization: `Bearer ${token}` } });

      it('lệnh GHI: xoay nhiều token khách trên một IP vẫn chung một suất theo IP', async () => {
        const tokens = Array.from({ length: 8 }, (_, i) => guestToken(`guest-${i}`));
        const codes = await hitMany(base, DEFAULT_LIMIT + 4, (i) => write(tokens[i % tokens.length]!, '203.0.113.40'));
        expect(count429(codes)).toBe(4);
      });

      it('lệnh GHI: một token khách đổi IP liên tục không gom suất về tài khoản (mỗi IP một suất riêng)', async () => {
        const token = guestToken('guest-roam');
        const codes = await hitMany(base, DEFAULT_LIMIT + 4, (i) => write(token, `198.51.100.${(i % 2) + 1}`));
        expect(count429(codes)).toBe(0);
      });

      it('lệnh GHI: tài khoản Zalo thật vẫn đếm theo tài khoản, hai người chung IP không ăn chung suất', async () => {
        const [a, b] = [zaloToken('real-a'), zaloToken('real-b')];
        const codes = await hitMany(base, DEFAULT_LIMIT + 4, (i) => write(i % 2 ? a : b, '203.0.113.41'));
        expect(count429(codes)).toBe(0);
      });

      it('lệnh ĐỌC: token khách vẫn đếm theo tài khoản (nhiều máy Mini App chung IP nhà mạng không ăn chung suất)', async () => {
        const [a, b] = [guestToken('guest-a'), guestToken('guest-b')];
        const codes = await hitMany(base, DEFAULT_LIMIT + 4, (i) => ({ path: '/probe/public', ip: '203.0.113.42', headers: { authorization: `Bearer ${i % 2 ? a : b}` } }));
        expect(count429(codes)).toBe(0);
      });
    });

    it('JWT sai chữ ký thì đếm theo IP như khách vô danh', async () => {
      const forged = new JwtService().sign({ sub: 'user-a' }, { secret: 'wrong-secret-0123456789' });
      const codes = await hitMany(base, DEFAULT_LIMIT + 3, (i) => ({
        path: '/probe/public',
        ip: '203.0.113.9',
        headers: { authorization: `Bearer ${i % 2 ? forged : 'garbage'}` },
      }));
      expect(count429(codes)).toBe(3);
    });
  });

  describe('route đăng nhập: đếm theo thiết bị/tài khoản, IP chỉ là trần nới rộng', () => {
    it('12 máy khác nhau chung một IP đều đăng nhập khách được', async () => {
      const codes = await hitMany(base, 12, (i) => ({
        path: '/auth/guest',
        method: 'POST',
        ip: '203.0.113.20',
        body: { deviceId: `d_device_${i}_0123456789abcdef` },
      }));
      expect(codes).toEqual(Array(12).fill(200));
    });

    it('một deviceId gọi dồn thì bị chặn dù đổi IP', async () => {
      const codes = await hitMany(base, 13, (i) => ({
        path: '/auth/guest',
        method: 'POST',
        ip: `198.51.100.${i + 1}`,
        body: { deviceId: 'd_same_device_0123456789abcdef' },
      }));
      expect(count429(codes)).toBe(3);
    });

    it('một IP vẫn có trần 30 lượt/phút cho mỗi route đăng nhập', async () => {
      const codes = await hitMany(base, 33, (i) => ({
        path: '/auth/guest',
        method: 'POST',
        ip: '203.0.113.21',
        body: { deviceId: `d_spray_${i}_0123456789abcdef` },
      }));
      expect(count429(codes)).toBe(3);
    });

    it('refresh: nhiều máy chung IP (token khác nhau) không bị 429 ở lần thứ 6', async () => {
      const codes = await hitMany(base, 12, (i) => ({
        path: '/auth/refresh',
        method: 'POST',
        ip: '203.0.113.22',
        body: { refreshToken: `refresh-token-${i}` },
      }));
      expect(count429(codes)).toBe(0);
    });

    it('refresh qua cookie web cũng đếm theo token chứ không theo IP', async () => {
      const codes = await hitMany(base, 12, (i) => ({
        path: '/auth/refresh',
        method: 'POST',
        ip: '203.0.113.23',
        headers: { 'x-client': 'web', cookie: `tubu_rt=cookie-token-${i}` },
        body: {},
      }));
      expect(count429(codes)).toBe(0);
    });

    it('đăng nhập Zalo Mini App: nhiều máy chung IP không bị chặn ở lần thứ 6', async () => {
      const codes = await hitMany(base, 12, (i) => ({
        path: '/auth/zalo-mini-app',
        method: 'POST',
        ip: '203.0.113.24',
        body: { code: `code-${i}`, accessToken: `zalo-at-${i}` },
      }));
      expect(count429(codes)).toBe(0);
    });
  });

  describe('SSR web: THROTTLE_BYPASS_TOKEN chỉ đổi sang trần riêng `ssr`, không miễn throttle', () => {
    const ssrCall = (ip: string, headers: Record<string, string>) => () => ({ path: '/probe/public', ip, headers });

    it('header đúng token vượt trần mặc định 300 nhưng vẫn bị 429 sau trần ssr', async () => {
      const codes = await hitMany(base, SSR_LIMIT + 20, ssrCall('10.0.0.5', { 'x-throttle-bypass': BYPASS }));
      expect(codes.slice(0, DEFAULT_LIMIT + 20).filter((c) => c === 429)).toHaveLength(0);
      expect(count429(codes)).toBe(20);
    }, 60_000);

    it('trần ssr tính theo khoá bypass, không theo IP', async () => {
      const codes = await hitMany(base, SSR_LIMIT + 10, (i) => ({ path: '/probe/public', ip: `10.1.${i % 200}.1`, headers: { 'x-throttle-bypass': BYPASS } }));
      expect(count429(codes)).toBe(10);
    }, 60_000);

    it('request bypass không ăn vào bộ đếm mặc định của IP đó', async () => {
      await hitMany(base, 50, ssrCall('10.0.0.8', { 'x-throttle-bypass': BYPASS }));
      const codes = await hitMany(base, DEFAULT_LIMIT, ssrCall('10.0.0.8', {}));
      expect(count429(codes)).toBe(0);
    });

    it('không có bypass: như cũ, 429 ngay sau trần mặc định', async () => {
      const codes = await hitMany(base, DEFAULT_LIMIT + 2, ssrCall('10.0.0.9', {}));
      expect(count429(codes)).toBe(2);
    });

    it('header sai token thì vẫn bị đếm như thường', async () => {
      const codes = await hitMany(base, DEFAULT_LIMIT + 2, ssrCall('10.0.0.6', { 'x-throttle-bypass': `${BYPASS}x` }));
      expect(count429(codes)).toBe(2);
    });

    it('biến môi trường rỗng thì tắt hẳn đường bypass, kể cả header rỗng', async () => {
      await app.close();
      ({ app, base } = await bootApp(''));
      const codes = await hitMany(base, DEFAULT_LIMIT + 2, ssrCall('10.0.0.7', { 'x-throttle-bypass': '' }));
      expect(count429(codes)).toBe(2);
    });
  });

  describe('W118b: x-throttle-bypass KHÔNG miễn trần của route đăng nhập/refresh (token SSR lộ cũng không gỡ được trần chống dò)', () => {
    const guest = (deviceId: string, ip: string, headers: Record<string, string> = {}): Call => ({ path: '/auth/guest', method: 'POST', ip, headers, body: { deviceId } });
    const refresh = (token: string, ip: string, headers: Record<string, string> = {}): Call => ({ path: '/auth/refresh', method: 'POST', ip, headers, body: { refreshToken: token } });

    it('trần theo định danh (10/phút) vẫn chặn khi gửi kèm đúng token bypass', async () => {
      const codes = await hitMany(base, 14, () => guest('d_bypass-same-device-0001', '203.0.113.60', { 'x-throttle-bypass': BYPASS }));
      expect(count429(codes)).toBe(4);
    });

    it('trần theo IP (30/phút) vẫn chặn khi mỗi lượt một thiết bị khác nhau và có token bypass', async () => {
      const codes = await hitMany(base, 36, (i) => guest(`d_bypass-device-${String(i).padStart(4, '0')}`, '203.0.113.61', { 'x-throttle-bypass': BYPASS }));
      expect(count429(codes)).toBe(6);
    });

    it('refresh cũng vậy: cùng một token refresh quá 10 lượt/phút bị 429 dù có bypass', async () => {
      const codes = await hitMany(base, 13, () => refresh('r'.repeat(40), '203.0.113.62', { 'x-throttle-bypass': BYPASS }));
      expect(count429(codes)).toBe(3);
    });

    it('lượt đăng nhập mang bypass không ăn vào bộ đếm riêng `ssr` (token lộ không dùng đăng nhập để làm cạn trần SSR của web)', async () => {
      await hitMany(base, 20, (i) => guest(`d_bypass-ssr-${String(i).padStart(4, '0')}`, '203.0.113.63', { 'x-throttle-bypass': BYPASS }));
      const codes = await hitMany(base, SSR_LIMIT, ssrCallProbe('10.2.0.1'));
      expect(count429(codes)).toBe(0);
    }, 60_000);

    it('route không phải đăng nhập vẫn chỉ đổi sang trần ssr như trước (không thay đổi hành vi SSR)', async () => {
      const codes = await hitMany(base, DEFAULT_LIMIT + 50, ssrCallProbe('10.2.0.2'));
      expect(count429(codes)).toBe(0);
    });

    it('tra đơn khách (@LookupThrottle) không bị ảnh hưởng: bypass vẫn miễn trần mã/IP như cũ', async () => {
      const codes = await hitMany(base, 8, (i) => ({
        path: '/probe/lookup-tight',
        method: 'POST',
        ip: '203.0.113.64',
        headers: { 'x-throttle-bypass': BYPASS },
        body: { code: 'MA-1', phone: `09000000${i}` },
      }));
      expect(count429(codes)).toBe(0);
    });
  });

  describe('StaffLookupThrottle: trần tra cứu khách chỉ áp cho nhân viên STAFF', () => {
    let app: INestApplication;
    let base: string;
    beforeAll(async () => {
      ({ app, base } = await bootApp(BYPASS));
    });
    afterAll(async () => {
      await app.close();
    });
    const call = (sub: string, ip: string): Call => ({ path: '/probe/staff-lookup', ip, headers: { authorization: `Bearer ${tokenFor(sub)}` } });

    it('STAFF: quá 5 lượt/phút thì 429', async () => {
      const codes = await hitMany(base, 8, () => call('staff-1', '10.1.0.1'));
      expect(count429(codes)).toBe(3);
    });

    it('ADMIN: không bị trần này', async () => {
      const codes = await hitMany(base, 20, () => call('admin-1', '10.1.0.2'));
      expect(count429(codes)).toBe(0);
    });

    it('khách thường không bị trần này (route vẫn bị trần mặc định)', async () => {
      const codes = await hitMany(base, 20, () => call('cus-1', '10.1.0.3'));
      expect(count429(codes)).toBe(0);
    });
  });

  describe('LookupThrottle: trần phụ theo định danh thứ hai (SĐT) dù đổi mã và IP', () => {
    let app: INestApplication;
    let base: string;
    beforeAll(async () => {
      ({ app, base } = await bootApp(BYPASS));
    });
    afterAll(async () => {
      await app.close();
    });
    const call = (i: number, phone: string): Call => ({ path: '/probe/lookup', method: 'POST', ip: `10.2.${i}.1`, body: { code: `C${i}`, phone } });

    it('cùng SĐT: quá 3 lượt thì 429 dù mỗi lượt khác mã và khác IP; SĐT khác không bị ảnh hưởng', async () => {
      const codes = await hitMany(base, 5, (i) => call(i, '0912345678'));
      expect(count429(codes)).toBe(2);
      expect(await hit(base, call(9, '0987654321'))).toBe(201);
    });

    it('tubu-w18-01: 429 của route gắn ThrottleRefusalMessage có mã + câu riêng kèm số phút của trần vừa chạm (trần SĐT 15 phút)', async () => {
      const send = (i: number) =>
        fetch(`${base}/probe/lookup`, {
          method: 'POST',
          headers: { 'x-forwarded-for': `10.4.${i}.1`, 'content-type': 'application/json' },
          body: JSON.stringify({ code: `D${i}`, phone: '0911222333' }),
        });
      for (let i = 0; i < 3; i++) expect((await send(i)).status).toBe(201);
      const res = await send(3);
      expect(res.status).toBe(429);
      expect(await res.json()).toEqual({ statusCode: 429, error: 'Too Many Requests', code: 'PROBE_LIMIT', message: 'Thử lại sau 15 phút.' });
    });

    it('tubu-w18-01: route không gắn ThrottleRefusalMessage giữ câu 429 mặc định (app khách nhận 429 qua chuỗi ThrottlerException)', async () => {
      const send = () =>
        fetch(`${base}/probe/lookup-plain`, {
          method: 'POST',
          headers: { 'x-forwarded-for': '10.5.0.1', 'content-type': 'application/json' },
          body: JSON.stringify({ code: 'SAME', phone: '0911222444' }),
        });
      for (let i = 0; i < 2; i++) expect((await send()).status).toBe(201);
      const res = await send();
      expect(res.status).toBe(429);
      expect(((await res.json()) as { message: string }).message).toContain('ThrottlerException');
    });

    describe('tubu-w19-03 + w21-02: số phút 429 theo trần đang chặn lâu nhất, nhưng khoá SĐT chỉ lộ khi chính nó chặn', () => {
      const tight = (ip: string, code: string, phone: string) =>
        fetch(`${base}/probe/lookup-tight`, {
          method: 'POST',
          headers: { 'x-forwarded-for': ip, 'content-type': 'application/json' },
          body: JSON.stringify({ code, phone }),
        });
      const refusal = async (res: Response) => ({
        status: res.status,
        retryAfter: Number(res.headers.get('retry-after')),
        body: (await res.json()) as { statusCode: number; error: string; code: string; message: string },
      });

      it('w21-02: trần mã (1 phút) chạm trước khi SĐT đang bị chặn 15 phút: chỉ báo 1 phút, y hệt khi SĐT không bị chặn', async () => {
        const phone = '0933000111';
        expect((await tight('10.6.0.1', 'T1', phone)).status).toBe(201);
        expect((await tight('10.6.0.2', 'T2', phone)).status).toBe(201);
        const phoneBlocked = await refusal(await tight('10.6.0.3', 'T3', phone));
        expect(phoneBlocked.body.message).toBe('Thử lại sau 15 phút.');
        expect(phoneBlocked.retryAfter).toBeGreaterThan(890);
        // Cùng mã T9 lần thứ 3: trần mã (`default`, xét trước `lookupPhone`) chặn trước; khoá SĐT không được đọc.
        for (let i = 0; i < 2; i++) expect((await tight(`10.6.1.${i}`, 'T9', phone)).status).toBe(429);
        const codeBlocked = await refusal(await tight('10.6.1.9', 'T9', phone));
        expect(codeBlocked.status).toBe(429);
        expect(codeBlocked.body).toEqual({ statusCode: 429, error: 'Too Many Requests', code: 'PROBE_LIMIT', message: 'Thử lại sau 1 phút.' });
        expect(codeBlocked.retryAfter).toBeLessThanOrEqual(60);
        const otherPhone = await refusal(await tight('10.6.1.10', 'T9', '0933000888'));
        expect(otherPhone.body).toEqual(codeBlocked.body);
      });

      it('w21-02: trần IP chạm trước khi SĐT đang bị chặn: không đọc khoá SĐT (câu và Retry-After như SĐT lạ)', async () => {
        const phone = '0933000222';
        const ip = '10.7.0.1';
        expect((await tight(ip, 'U1', phone)).status).toBe(201);
        expect((await tight(ip, 'U2', phone)).status).toBe(201);
        for (let i = 3; i <= 6; i++) expect((await tight(ip, `U${i}`, phone)).status).toBe(429);
        const ipBlocked = await refusal(await tight(ip, 'U7', '0933000999'));
        expect(ipBlocked.status).toBe(429);
        expect(ipBlocked.body.message).toBe('Thử lại sau 1 phút.');
        const both = await refusal(await tight(ip, 'U8', phone));
        expect(both.status).toBe(429);
        expect(both.body).toEqual(ipBlocked.body);
        expect(both.retryAfter).toBeLessThanOrEqual(60);
      });

      it('w21-02: phản hồi không gửi header đếm theo SĐT (lượt còn lại, Retry-After riêng), cả khi qua lẫn khi SĐT chặn', async () => {
        const phone = '0933000333';
        const phoneHeaders = (res: Response) => [...res.headers.keys()].filter((k) => k.toLowerCase().includes('lookupphone'));
        const ok = await tight('10.9.0.1', 'W1', phone);
        expect(ok.status).toBe(201);
        expect(phoneHeaders(ok)).toEqual([]);
        expect(ok.headers.get('x-ratelimit-remaining-authip')).not.toBeNull();
        expect((await tight('10.9.0.2', 'W2', phone)).status).toBe(201);
        const blocked = await tight('10.9.0.3', 'W3', phone);
        expect(blocked.status).toBe(429);
        expect(phoneHeaders(blocked)).toEqual([]);
        expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(890);
      });

      it('chỉ trần mã chặn (SĐT chưa bị chặn): giữ 1 phút', async () => {
        for (let i = 0; i < 2; i++) expect((await tight(`10.8.0.${i}`, 'V1', `09440001${i}0`)).status).toBe(201);
        const res = await refusal(await tight('10.8.0.9', 'V1', '0944000199'));
        expect(res.body.message).toBe('Thử lại sau 1 phút.');
        expect(res.retryAfter).toBeLessThanOrEqual(60);
      });
    });

    it('route không gắn LookupThrottle không chịu trần phụ', async () => {
      const codes = await hitMany(base, 10, (i) => ({ path: '/probe/public', ip: `10.3.${i}.1` }));
      expect(count429(codes)).toBe(0);
    });
  });
});
