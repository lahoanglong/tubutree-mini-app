import { BadRequestException, type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppThrottlerGuard } from '../../../common/throttle/app-throttler.guard';
import { AUTH_IDENTITY_LIMIT, throttlerRootModule } from '../../../common/throttle/throttle.config';
import { createValidationPipe } from '../../../common/validation-pipe';
import { AuthService } from '../auth.service';
import { EMAIL_OTP_BINDING_COOKIE, EMAIL_OTP_HOUR_MS, EMAIL_OTP_HOURLY_PER_EMAIL, newEmailOtpBinding } from './email-otp.rules';
import { EmailOtpMailer } from './email-otp.mailer';
import { EMAIL_OTP_STORE, MemoryEmailOtpStore } from './email-otp.store';
import { EmailOtpService } from './email-otp.service';
import { GoogleOAuthService } from './google-oauth.service';
import { PhoneOtpService } from './phone-otp.service';
import { WebLoginController } from './web-login.controller';
import { SystemConfigService } from '../../system-config/system-config.service';

/**
 * W80-01 qua HTTP thật (đúng guard throttle của app): người lạ biết email của khách, không có cookie trình duyệt của khách, gửi dồn mã sai
 * hay xin mã cho email đó không được làm khách bị 429. Trần theo định danh vẫn chặn đúng trình duyệt gửi dồn.
 */

const VICTIM = 'victim@example.com';
const LOGIN = { accessToken: 'at', refreshToken: 'rt', user: { id: 'u1' } };

const savedSecret = process.env.JWT_ACCESS_SECRET;
afterAll(() => {
  if (savedSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
  else process.env.JWT_ACCESS_SECRET = savedSecret;
});

async function bootApp(): Promise<{ app: INestApplication; base: string }> {
  process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789';
  const otp = {
    request: jest.fn().mockResolvedValue({ email: VICTIM, resendAfterSec: 60, expiresInSec: 600 }),
    verify: jest.fn(async (email: string, _code: string, binding: string | undefined) => {
      if (!binding) throw new BadRequestException({ statusCode: 400, code: 'EMAIL_OTP_OTHER_BROWSER', message: 'Gửi lại mã' });
      return email;
    }),
  };
  const moduleRef = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_REFRESH_TTL_DAYS: 30 })] }), throttlerRootModule()],
    controllers: [WebLoginController],
    providers: [
      { provide: AuthService, useValue: { loginWithVerifiedEmail: jest.fn().mockResolvedValue(LOGIN) } },
      { provide: EmailOtpService, useValue: otp },
      { provide: PhoneOtpService, useValue: {} },
      { provide: GoogleOAuthService, useValue: { configured: () => false } },
        { provide: SystemConfigService, useValue: { get: async (_k: string, fallback: unknown) => fallback } },
      { provide: APP_GUARD, useClass: AppThrottlerGuard },
    ],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  app.set('trust proxy', 1);
  app.setGlobalPrefix('api');
  app.useGlobalPipes(createValidationPipe());
  await app.listen(0, '127.0.0.1');
  const addr = app.getHttpServer().address() as { port: number };
  return { app, base: `http://127.0.0.1:${addr.port}/api/auth` };
}

type Hit = { path: 'email-otp/request' | 'email-otp/verify'; ip: string; body: Record<string, unknown>; cookie?: string; web?: boolean };

async function hit(base: string, h: Hit): Promise<number> {
  const res = await fetch(`${base}/${h.path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': h.ip,
      ...(h.web === false ? {} : { 'x-client': 'web' }),
      ...(h.cookie ? { cookie: `${EMAIL_OTP_BINDING_COOKIE}=${h.cookie}` } : {}),
    },
    body: JSON.stringify(h.body),
  });
  await res.arrayBuffer();
  return res.status;
}

async function hitSeq(base: string, n: number, make: (i: number) => Hit): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(await hit(base, make(i)));
  return out;
}

const count429 = (codes: number[]) => codes.filter((c) => c === 429).length;

describe('W80-01: trần theo định danh của /auth/email-otp/* không để người lạ khoá khách', () => {
  let app: INestApplication;
  let base: string;
  const OWNER = newEmailOtpBinding();

  beforeEach(async () => {
    ({ app, base } = await bootApp());
  });
  afterEach(async () => {
    await app.close();
  });

  it('verify: người lạ gửi dồn mã sai cho email của khách (không cookie) bị chặn ở IP của họ, khách có cookie vẫn đăng nhập được', async () => {
    const spam = await hitSeq(base, AUTH_IDENTITY_LIMIT + 2, () => ({ path: 'email-otp/verify', ip: '198.51.100.9', body: { email: VICTIM, code: '000000' } }));
    expect(count429(spam)).toBeGreaterThan(0);
    expect(await hit(base, { path: 'email-otp/verify', ip: '203.0.113.20', cookie: OWNER, body: { email: VICTIM, code: '123456' } })).toBe(200);
  });

  it('verify: người lạ dùng cookie trình duyệt của chính họ cũng không ăn vào suất của khách', async () => {
    const attacker = newEmailOtpBinding();
    const spam = await hitSeq(base, AUTH_IDENTITY_LIMIT + 2, (i) => ({ path: 'email-otp/verify', ip: `198.51.100.${10 + i}`, cookie: attacker, body: { email: VICTIM, code: '000000' } }));
    expect(count429(spam)).toBeGreaterThan(0);
    expect(await hit(base, { path: 'email-otp/verify', ip: '203.0.113.21', cookie: OWNER, body: { email: VICTIM, code: '123456' } })).toBe(200);
  });

  it('request: người lạ xin mã dồn cho email của khách không làm khách bị 429 khi xin mã', async () => {
    const spam = await hitSeq(base, AUTH_IDENTITY_LIMIT + 2, () => ({ path: 'email-otp/request', ip: '198.51.100.30', body: { email: VICTIM } }));
    expect(count429(spam)).toBeGreaterThan(0);
    expect(await hit(base, { path: 'email-otp/request', ip: '203.0.113.22', cookie: OWNER, body: { email: VICTIM } })).toBe(200);
  });

  it('request lần đầu (chưa có cookie) từ máy khác IP không bị chặn bởi người lạ', async () => {
    await hitSeq(base, AUTH_IDENTITY_LIMIT + 2, () => ({ path: 'email-otp/request', ip: '198.51.100.31', body: { email: VICTIM } }));
    expect(await hit(base, { path: 'email-otp/request', ip: '203.0.113.23', body: { email: VICTIM } })).toBe(200);
  });

  it('một trình duyệt gửi dồn verify với cùng cookie thì vẫn bị 429 dù đổi IP', async () => {
    const codes = await hitSeq(base, AUTH_IDENTITY_LIMIT + 2, (i) => ({ path: 'email-otp/verify', ip: `192.0.2.${i + 1}`, cookie: OWNER, body: { email: VICTIM, code: '123456' } }));
    expect(count429(codes)).toBeGreaterThan(0);
  });

  it('nhiều khách chung một IP (CGNAT), mỗi người một email, xin mã lần đầu không bị trần định danh chặn', async () => {
    const codes = await hitSeq(base, AUTH_IDENTITY_LIMIT + 2, (i) => ({ path: 'email-otp/request', ip: '203.0.113.50', body: { email: `khach${i}@example.com` } }));
    expect(count429(codes)).toBe(0);
  });
});

/**
 * w81-06 qua HTTP thật, với EmailOtpService và kho mã cùng luật với Redis (đồng hồ giả để đi qua 3 giờ): trần thư mỗi giờ tính theo hộp thư.
 * Mỗi lần xin mã đến từ một trình duyệt mới (cookie khác) và một IP khác, nên trần mỗi phút theo cookie và theo IP không chặn lần nào; chỉ trần
 * theo email trong kho mã giữ số thư.
 */
describe('w81-06: nhiều trình duyệt xin mã cho cùng một email không vượt trần thư mỗi giờ', () => {
  let app: INestApplication;
  let base: string;
  let now = Date.parse('2026-12-01T03:00:00Z');
  const sentAt: number[] = [];

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789';
    const mailer = { configured: () => true, send: jest.fn(async () => void sentAt.push(now)) };
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_REFRESH_TTL_DAYS: 30, JWT_ACCESS_SECRET: 'test-access-secret-0123456789' })] }),
        throttlerRootModule(),
      ],
      controllers: [WebLoginController],
      providers: [
        EmailOtpService,
        { provide: PhoneOtpService, useValue: {} },
        { provide: EmailOtpMailer, useValue: mailer },
        { provide: EMAIL_OTP_STORE, useValue: new MemoryEmailOtpStore(() => now) },
        { provide: AuthService, useValue: { loginWithVerifiedEmail: jest.fn().mockResolvedValue(LOGIN) } },
        { provide: GoogleOAuthService, useValue: { configured: () => false } },
        { provide: SystemConfigService, useValue: { get: async (_k: string, fallback: unknown) => fallback } },
        { provide: APP_GUARD, useClass: AppThrottlerGuard },
      ],
    }).compile();
    const express = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    express.set('trust proxy', 1);
    express.setGlobalPrefix('api');
    express.useGlobalPipes(createValidationPipe());
    await express.listen(0, '127.0.0.1');
    app = express;
    base = `http://127.0.0.1:${(express.getHttpServer().address() as { port: number }).port}/api/auth`;
  });
  afterAll(async () => {
    await app.close();
  });

  it(`3 giờ, mỗi 30 giây một trình duyệt mới: hộp thư nhận không quá ${EMAIL_OTP_HOURLY_PER_EMAIL} thư trong bất kỳ giờ nào`, async () => {
    const start = now;
    const codes: number[] = [];
    for (let i = 0; now - start < 3 * EMAIL_OTP_HOUR_MS; i++) {
      codes.push(await hit(base, { path: 'email-otp/request', ip: `198.51.${Math.floor(i / 250)}.${(i % 250) + 1}`, cookie: newEmailOtpBinding(), body: { email: VICTIM } }));
      now += 30_000;
    }
    expect(codes.every((c) => c === 200 || c === 429)).toBe(true);
    expect(codes.filter((c) => c === 200)).toHaveLength(sentAt.length);
    expect(sentAt.length).toBeGreaterThanOrEqual(25);
    for (const t of sentAt) expect(sentAt.filter((u) => u >= t && u < t + EMAIL_OTP_HOUR_MS).length).toBeLessThanOrEqual(EMAIL_OTP_HOURLY_PER_EMAIL);
  });
});

