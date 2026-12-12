import { BadRequestException, NotFoundException, type INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { Request, Response } from 'express';
import type { LoginResponse } from '@tubutree/shared-types';
import { AppThrottlerGuard } from '../../../common/throttle/app-throttler.guard';
import { AUTH_IDENTITY_LIMIT, throttlerRootModule } from '../../../common/throttle/throttle.config';
import { createValidationPipe } from '../../../common/validation-pipe';
import { AuthService } from '../auth.service';
import { EMAIL_OTP_BINDING_COOKIE, isEmailOtpBinding, newEmailOtpBinding } from './email-otp.rules';
import { EmailOtpService } from './email-otp.service';
import { MemoryEmailOtpStore } from './email-otp.store';
import { GoogleOAuthService } from './google-oauth.service';
import { FakePhoneOtpSender } from './phone-otp.sender';
import { PHONE_OTP_LIMITS } from './phone-otp.rules';
import { PhoneOtpService } from './phone-otp.service';
import { PhoneOtpRequestDto, PhoneOtpVerifyDto } from './web-login.dto';
import { WebLoginController } from './web-login.controller';
import { SystemConfigService } from '../../system-config/system-config.service';

const LOGIN: LoginResponse = { accessToken: 'at', refreshToken: 'rt-secret', user: { id: 'u1' } as LoginResponse['user'] };
const PHONE = '0912345678';
const WEB = { 'x-client': 'web' } as const;
const req = (headers: Record<string, string> = {}, body: Record<string, unknown> = {}) => ({ headers, body, ip: '1.2.3.4' }) as unknown as Request;

function makeRes() {
  const cookies: { name: string; value: string; opts: Record<string, unknown> }[] = [];
  const res = { cookie: (name: string, value: string, opts: Record<string, unknown>) => cookies.push({ name, value, opts }), clearCookie: jest.fn() } as unknown as Response;
  return { res, cookies };
}

function setup(flag: string | undefined) {
  const auth = { loginWithVerifiedPhone: jest.fn().mockResolvedValue(LOGIN), loginWithVerifiedEmail: jest.fn() };
  const sender = new FakePhoneOtpSender();
  const store = new MemoryEmailOtpStore(undefined, PHONE_OTP_LIMITS);
  const env: Record<string, unknown> = { NODE_ENV: 'production', CORS_ORIGINS: 'https://tubutree.com', JWT_REFRESH_TTL_DAYS: 30, JWT_ACCESS_SECRET: 'access-secret-for-tests', PHONE_OTP_ENABLED: flag };
  const config = { get: (k: string) => env[k] };
  const phoneOtp = new PhoneOtpService(config as never, sender, store);
  const c = new WebLoginController(auth as never, {} as never, phoneOtp, {} as never, config as never, {} as never);
  return { c, auth, sender };
}

describe('POST /auth/phone-otp/* — cờ PHONE_OTP_ENABLED tắt (mặc định)', () => {
  it.each([undefined, '', 'false'])('cờ %p: request và verify trả 404, không cấp cookie, không gửi tin, không đăng nhập', async (flag) => {
    const { c, auth, sender } = setup(flag);
    const r = makeRes();
    await expect(c.requestPhoneOtp({ phone: PHONE }, req(WEB), r.res)).rejects.toBeInstanceOf(NotFoundException);
    expect(r.cookies).toHaveLength(0);
    await expect(c.verifyPhoneOtp({ phone: PHONE, code: '123456' }, req(WEB), makeRes().res)).rejects.toBeInstanceOf(NotFoundException);
    expect(sender.sent).toHaveLength(0);
    expect(auth.loginWithVerifiedPhone).not.toHaveBeenCalled();
  });
});

describe('POST /auth/phone-otp/request + verify — cờ bật', () => {
  it('request: không phải web (thiếu x-client: web) → 400 PHONE_OTP_WEB_ONLY, không gửi', async () => {
    const { c, sender } = setup('true');
    await expect(c.requestPhoneOtp({ phone: PHONE }, req(), makeRes().res)).rejects.toBeInstanceOf(BadRequestException);
    expect(sender.sent).toHaveLength(0);
  });

  it('request: cấp cookie gắn mã (HttpOnly, /api/auth) rồi gửi; lần sau dùng lại cookie; phản hồi không có mã', async () => {
    const { c, sender } = setup('true');
    const a = makeRes();
    const out = await c.requestPhoneOtp({ phone: ' 0912 345 678' }, req(WEB), a.res);
    const ck = a.cookies.find((k) => k.name === EMAIL_OTP_BINDING_COOKIE)!;
    expect(ck.opts).toMatchObject({ httpOnly: true, path: '/api/auth', maxAge: 24 * 60 * 60_000 });
    expect(isEmailOtpBinding(ck.value)).toBe(true);
    expect(out).toEqual({ phone: PHONE, resendAfterSec: 60, expiresInSec: 600 });
    expect(JSON.stringify(out)).not.toContain(sender.sent[0]!.code);
  });

  it('verify: mã đúng + đúng cookie → loginWithVerifiedPhone(số nội địa, mã giới thiệu, nguồn) và cookie refresh', async () => {
    const { c, auth, sender } = setup('true');
    const a = makeRes();
    await c.requestPhoneOtp({ phone: PHONE }, req(WEB), a.res);
    const binding = a.cookies.find((k) => k.name === EMAIL_OTP_BINDING_COOKIE)!.value;
    const v = makeRes();
    const res = await c.verifyPhoneOtp({ phone: '+84912345678', code: sender.sent[0]!.code, referralCode: 'REF1', firstTouch: { s: 'fb' } }, req({ ...WEB, cookie: `${EMAIL_OTP_BINDING_COOKIE}=${binding}` }), v.res);
    expect(auth.loginWithVerifiedPhone).toHaveBeenCalledWith(PHONE, { referralCode: 'REF1', firstTouch: { s: 'fb' } });
    expect(JSON.stringify(res)).not.toContain('rt-secret');
    expect(v.cookies.some((k) => k.name === 'tubu_rt' || /refresh/i.test(k.name))).toBe(true);
  });

  it('verify: sai mã hoặc khác trình duyệt → KHÔNG đăng nhập', async () => {
    const { c, auth, sender } = setup('true');
    const a = makeRes();
    await c.requestPhoneOtp({ phone: PHONE }, req(WEB), a.res);
    const binding = a.cookies.find((k) => k.name === EMAIL_OTP_BINDING_COOKIE)!.value;
    const right = sender.sent[0]!.code;
    const wrong = right === '000000' ? '111111' : '000000';
    await expect(c.verifyPhoneOtp({ phone: PHONE, code: wrong }, req({ ...WEB, cookie: `${EMAIL_OTP_BINDING_COOKIE}=${binding}` }), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_WRONG' } });
    await expect(c.verifyPhoneOtp({ phone: PHONE, code: right }, req({ ...WEB, cookie: `${EMAIL_OTP_BINDING_COOKIE}=${newEmailOtpBinding()}` }), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
    expect(auth.loginWithVerifiedPhone).not.toHaveBeenCalled();
  });
});

describe('DTO phone-otp', () => {
  const vp = createValidationPipe();
  const run = (type: new () => object, value: object) => vp.transform(value, { type: 'body', metatype: type });

  it('request: cắt khoảng trắng, bắt buộc có số; verify: mã đúng 6 chữ số', async () => {
    await expect(run(PhoneOtpRequestDto, { phone: '  0912345678 ' })).resolves.toMatchObject({ phone: '0912345678' });
    await expect(run(PhoneOtpRequestDto, { phone: '' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(PhoneOtpRequestDto, {})).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(PhoneOtpVerifyDto, { phone: PHONE, code: '12345' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(PhoneOtpVerifyDto, { phone: PHONE, code: '12a456' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(PhoneOtpVerifyDto, { phone: PHONE, code: '123456' })).resolves.toMatchObject({ code: '123456' });
  });
});

// Qua HTTP thật với guard throttle của app (như web-login.throttle.spec.ts).
describe('trần theo định danh của /auth/phone-otp/*', () => {
  const VICTIM = '0912345678';
  const OWNER = newEmailOtpBinding();
  let app: INestApplication;
  let base: string;

  beforeEach(async () => {
    const phoneOtp = {
      assertEnabled: jest.fn(),
      request: jest.fn().mockResolvedValue({ phone: VICTIM, resendAfterSec: 60, expiresInSec: 600 }),
      verify: jest.fn().mockResolvedValue(VICTIM),
    };
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_REFRESH_TTL_DAYS: 30 })] }), throttlerRootModule()],
      controllers: [WebLoginController],
      providers: [
        { provide: AuthService, useValue: { loginWithVerifiedPhone: jest.fn().mockResolvedValue(LOGIN) } },
        { provide: EmailOtpService, useValue: {} },
        { provide: PhoneOtpService, useValue: phoneOtp },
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
  afterEach(async () => {
    await app.close();
  });

  async function hit(path: string, ip: string, body: Record<string, unknown>, cookie?: string): Promise<number> {
    const res = await fetch(`${base}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'x-client': 'web', ...(cookie ? { cookie: `${EMAIL_OTP_BINDING_COOKIE}=${cookie}` } : {}) },
      body: JSON.stringify(body),
    });
    await res.arrayBuffer();
    return res.status;
  }
  const seq = async (n: number, f: (i: number) => Promise<number>) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(await f(i));
    return out;
  };
  const n429 = (c: number[]) => c.filter((x) => x === 429).length;

  it('verify: người lạ gửi dồn mã sai cho số của khách (không cookie) bị chặn ở IP của họ, khách có cookie vẫn đăng nhập được', async () => {
    const spam = await seq(AUTH_IDENTITY_LIMIT + 2, () => hit('phone-otp/verify', '198.51.100.9', { phone: VICTIM, code: '000000' }));
    expect(n429(spam)).toBeGreaterThan(0);
    expect(await hit('phone-otp/verify', '203.0.113.20', { phone: VICTIM, code: '123456' }, OWNER)).toBe(200);
  });

  it('request: người lạ xin mã dồn cho số của khách không làm khách bị 429', async () => {
    const spam = await seq(AUTH_IDENTITY_LIMIT + 2, () => hit('phone-otp/request', '198.51.100.30', { phone: VICTIM }));
    expect(n429(spam)).toBeGreaterThan(0);
    expect(await hit('phone-otp/request', '203.0.113.22', { phone: VICTIM }, OWNER)).toBe(200);
  });

  it('một trình duyệt gửi dồn verify cùng cookie vẫn bị 429 dù đổi IP', async () => {
    const codes = await seq(AUTH_IDENTITY_LIMIT + 2, (i) => hit('phone-otp/verify', `192.0.2.${i + 1}`, { phone: VICTIM, code: '123456' }, OWNER));
    expect(n429(codes)).toBeGreaterThan(0);
  });

  it('định danh theo số: nhiều khách chung IP (CGNAT), mỗi người một số, không bị chặn lẫn nhau', async () => {
    const codes = await seq(AUTH_IDENTITY_LIMIT + 2, (i) => hit('phone-otp/request', '203.0.113.50', { phone: `09123456${String(i).padStart(2, '0')}` }));
    expect(n429(codes)).toBe(0);
  });

  it('thân sai (thiếu số, mã không đủ 6 số) → 400 do DTO, không tới service', async () => {
    expect(await hit('phone-otp/request', '203.0.113.60', {})).toBe(400);
    expect(await hit('phone-otp/verify', '203.0.113.61', { phone: VICTIM, code: '12' })).toBe(400);
  });
});
