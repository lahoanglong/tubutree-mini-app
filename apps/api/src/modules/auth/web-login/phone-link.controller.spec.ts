import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  type INestApplication,
  type MiddlewareConsumer,
  Module,
  type NestModule,
  NotFoundException,
  RequestMethod,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import type { JwtPayload, LoginResponse } from '@tubutree/shared-types';
import { AppThrottlerGuard } from '../../../common/throttle/app-throttler.guard';
import { AUTH_IDENTITY_LIMIT, throttlerRootModule } from '../../../common/throttle/throttle.config';
import { createValidationPipe } from '../../../common/validation-pipe';
import { SystemConfigService } from '../../system-config/system-config.service';
import { AuthService } from '../auth.service';
import { phoneLinkAlreadyLinked, phoneLinkedElsewhere, phoneLinkHasOtherPhone, phoneLinkNotAllowed, type PhoneLinkOutcome } from '../phone-link';
import { EMAIL_OTP_BINDING_COOKIE, isEmailOtpBinding, newEmailOtpBinding } from './email-otp.rules';
import { EmailOtpService } from './email-otp.service';
import { MemoryEmailOtpStore } from './email-otp.store';
import { GoogleOAuthService } from './google-oauth.service';
import { PHONE_LINK_ROUTE_PATH, PhoneLinkEnabledMiddleware } from './phone-link-enabled.middleware';
import { PHONE_OTP_LIMITS } from './phone-otp.rules';
import { FakePhoneOtpSender } from './phone-otp.sender';
import { PHONE_LINK_WEB_ONLY_MESSAGE, PhoneOtpService } from './phone-otp.service';
import { PhoneLinkRequestDto, PhoneLinkVerifyDto } from './web-login.dto';
import { WebLoginController } from './web-login.controller';

const LOGIN: LoginResponse = { accessToken: 'at', refreshToken: 'rt-secret', user: { id: 'u1' } as LoginResponse['user'] };
const USER = { sub: 'u1' } as JwtPayload;
const PHONE = '0912345678';
const E164 = '+84912345678';
const WEB = { 'x-client': 'web' } as const;
const req = (headers: Record<string, string> = {}, body: Record<string, unknown> = {}) => ({ headers, body, ip: '1.2.3.4' }) as unknown as Request;
const withBinding = (binding: string) => ({ ...WEB, cookie: `${EMAIL_OTP_BINDING_COOKIE}=${binding}` });

function makeRes() {
  const cookies: { name: string; value: string; opts: Record<string, unknown> }[] = [];
  const res = { cookie: (name: string, value: string, opts: Record<string, unknown>) => cookies.push({ name, value, opts }), clearCookie: jest.fn() } as unknown as Response;
  return { res, cookies };
}

const ENV_KEYS = ['NODE_ENV', 'PHONE_OTP_CHANNEL', 'PHONE_OTP_SENDER', 'PHONE_OTP_ENABLED', 'PHONE_OTP_ZNS_TEMPLATE_ID'];
const savedEnv: Record<string, string | undefined> = {};

/** Kênh gửi mã dùng được (fake, ngoài production) cho phoneLinkConfigured(process.env); mỗi test tự khôi phục env. */
beforeEach(() => {
  for (const k of ENV_KEYS) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  process.env.NODE_ENV = 'test';
  process.env.PHONE_OTP_CHANNEL = 'fake';
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

/** `flag` là giá trị SystemConfigService.get trả về; truyền Error để giả lập đọc cờ lỗi. */
function setup(flag: unknown, opts: { loginEnabled?: boolean } = {}) {
  const outcome: { value: PhoneLinkOutcome } = { value: 'LINKED' };
  const auth = {
    assertCanRequestPhoneLink: jest.fn().mockResolvedValue(undefined),
    linkVerifiedPhone: jest.fn(async () => ({ ...LOGIN, phoneLink: outcome.value })),
    loginWithVerifiedPhone: jest.fn().mockResolvedValue(LOGIN),
  };
  const sender = new FakePhoneOtpSender();
  const store = new MemoryEmailOtpStore(undefined, PHONE_OTP_LIMITS);
  const env: Record<string, unknown> = {
    NODE_ENV: 'production',
    CORS_ORIGINS: 'https://tubutree.com',
    JWT_REFRESH_TTL_DAYS: 30,
    JWT_ACCESS_SECRET: 'access-secret-for-tests',
    PHONE_OTP_ENABLED: opts.loginEnabled ? 'true' : undefined,
  };
  const config = { get: (k: string) => env[k] };
  const phoneOtp = new PhoneOtpService(config as never, sender, store);
  const requestLink = jest.spyOn(phoneOtp, 'requestLink');
  const verifyLink = jest.spyOn(phoneOtp, 'verifyLink');
  const systemConfig = {
    get: jest.fn(async () => {
      if (flag instanceof Error) throw flag;
      return flag;
    }),
  };
  const c = new WebLoginController(auth as never, {} as never, phoneOtp, {} as never, config as never, systemConfig as never);
  return { c, auth, sender, phoneOtp, requestLink, verifyLink, systemConfig, outcome };
}

describe('POST /auth/phone-link/*: cờ auth.phone_link_enabled tắt hoặc kênh chưa sẵn sàng', () => {
  it.each<[string, unknown]>([
    ['false', false],
    ['thiếu dòng (undefined)', undefined],
    ['chuỗi "true"', 'true'],
    ['đọc cờ lỗi', new Error('db down')],
  ])('cờ %s: request và verify ném 404 PHONE_LINK_OFF, không cấp cookie, không gửi tin, không gọi auth hay phoneOtp', async (_label, flag) => {
    const { c, auth, sender, requestLink, verifyLink } = setup(flag);
    const r = makeRes();
    const requestErr = await c.requestPhoneLink(USER, { phone: PHONE }, req(WEB), r.res).catch((e) => e);
    expect(requestErr).toBeInstanceOf(NotFoundException);
    expect(requestErr.getResponse()).toMatchObject({ statusCode: 404, code: 'PHONE_LINK_OFF' });
    const v = makeRes();
    const verifyErr = await c.verifyPhoneLink(USER, { phone: PHONE, code: '123456' }, req(WEB), v.res).catch((e) => e);
    expect(verifyErr).toBeInstanceOf(NotFoundException);
    expect(verifyErr.getResponse()).toMatchObject({ code: 'PHONE_LINK_OFF' });

    expect(r.cookies).toHaveLength(0);
    expect(v.cookies).toHaveLength(0);
    expect(sender.sent).toHaveLength(0);
    expect(auth.assertCanRequestPhoneLink).not.toHaveBeenCalled();
    expect(auth.linkVerifiedPhone).not.toHaveBeenCalled();
    expect(requestLink).not.toHaveBeenCalled();
    expect(verifyLink).not.toHaveBeenCalled();
  });

  it('cờ bật nhưng kênh gửi chưa sẵn sàng (không đặt PHONE_OTP_CHANNEL): 404 như cờ tắt', async () => {
    delete process.env.PHONE_OTP_CHANNEL;
    const { c, auth, sender, requestLink } = setup(true);
    await expect(c.requestPhoneLink(USER, { phone: PHONE }, req(WEB), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_LINK_OFF' } });
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code: '123456' }, req(WEB), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_LINK_OFF' } });
    expect(sender.sent).toHaveLength(0);
    expect(requestLink).not.toHaveBeenCalled();
    expect(auth.linkVerifiedPhone).not.toHaveBeenCalled();
  });

  it('kiểm cờ chạy TRƯỚC kiểm web: request không phải web khi cờ tắt vẫn 404 (không lộ PHONE_LINK_WEB_ONLY)', async () => {
    const { c } = setup(false);
    await expect(c.requestPhoneLink(USER, { phone: PHONE }, req(), makeRes().res)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('đọc đúng khoá auth.phone_link_enabled với mặc định false', async () => {
    const { c, systemConfig } = setup(true);
    await c.requestPhoneLink(USER, { phone: PHONE }, req(WEB), makeRes().res);
    expect(systemConfig.get).toHaveBeenCalledWith('auth.phone_link_enabled', false);
  });
});

describe('POST /auth/phone-link/request: cờ bật', () => {
  it('không phải web (thiếu x-client: web): 400 PHONE_LINK_WEB_ONLY, không kiểm tài khoản, không cấp cookie, không gửi', async () => {
    const { c, auth, sender, requestLink } = setup(true);
    const r = makeRes();
    const err = await c.requestPhoneLink(USER, { phone: PHONE }, req(), r.res).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ code: 'PHONE_LINK_WEB_ONLY', message: PHONE_LINK_WEB_ONLY_MESSAGE });
    expect(auth.assertCanRequestPhoneLink).not.toHaveBeenCalled();
    expect(requestLink).not.toHaveBeenCalled();
    expect(r.cookies).toHaveLength(0);
    expect(sender.sent).toHaveLength(0);
  });

  it('số hợp lệ: chuẩn hoá +84912345678 thành 0912345678, kiểm tài khoản TRƯỚC khi gửi, rồi gửi mã tới đúng số; phản hồi không chứa mã', async () => {
    const { c, auth, sender, requestLink } = setup(true);
    const out = await c.requestPhoneLink(USER, { phone: E164 }, req(WEB), makeRes().res);

    expect(auth.assertCanRequestPhoneLink).toHaveBeenCalledTimes(1);
    expect(auth.assertCanRequestPhoneLink).toHaveBeenCalledWith('u1', PHONE);
    expect(requestLink).toHaveBeenCalledTimes(1);
    expect(auth.assertCanRequestPhoneLink.mock.invocationCallOrder[0]).toBeLessThan(requestLink.mock.invocationCallOrder[0]!);

    expect(sender.sent).toEqual([{ to: E164, code: expect.stringMatching(/^\d{6}$/) }]);
    expect(out).toEqual({ phone: PHONE, resendAfterSec: 60, expiresInSec: 600 });
    expect(JSON.stringify(out)).not.toContain(sender.sent[0]!.code);
  });

  it('cấp cookie gắn mã (HttpOnly, /api/auth, 1 ngày) và chuyển đúng cookie đó, IP gom, token Turnstile và IP thật cho phoneOtp.requestLink', async () => {
    const { c, requestLink } = setup(true);
    const r = makeRes();
    await c.requestPhoneLink(USER, { phone: PHONE, captchaToken: 'cf-token' }, req(WEB), r.res);
    const ck = r.cookies.find((k) => k.name === EMAIL_OTP_BINDING_COOKIE)!;
    expect(ck.opts).toMatchObject({ httpOnly: true, path: '/api/auth', maxAge: 24 * 60 * 60_000 });
    expect(isEmailOtpBinding(ck.value)).toBe(true);
    expect(requestLink).toHaveBeenCalledWith(PHONE, '1.2.3.4', ck.value, expect.any(Date), { token: 'cf-token', remoteIp: '1.2.3.4' });
  });

  it('đã có cookie gắn mã thì dùng lại đúng cookie đó, không đổi sang mã mới', async () => {
    const { c } = setup(true);
    const existing = newEmailOtpBinding();
    const r = makeRes();
    await c.requestPhoneLink(USER, { phone: PHONE }, req(withBinding(existing)), r.res);
    expect(r.cookies.find((k) => k.name === EMAIL_OTP_BINDING_COOKIE)!.value).toBe(existing);
  });

  it('số sai dạng: không kiểm tài khoản, PhoneOtpService báo 400 PHONE_INVALID, không gửi', async () => {
    const { c, auth, sender } = setup(true);
    const err = await c.requestPhoneLink(USER, { phone: '091234' }, req(WEB), makeRes().res).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ code: 'PHONE_INVALID' });
    expect(auth.assertCanRequestPhoneLink).not.toHaveBeenCalled();
    expect(sender.sent).toHaveLength(0);
  });

  it.each<[string, () => Error]>([
    ['số đã thuộc tài khoản khác (409 PHONE_LINKED_ELSEWHERE)', phoneLinkedElsewhere],
    ['tài khoản đã có số khác (409 PHONE_LINK_HAS_OTHER_PHONE)', phoneLinkHasOtherPhone],
    ['số còn lời mời nhân sự hay phiên khách (403 PHONE_LINK_NOT_ALLOWED)', phoneLinkNotAllowed],
    ['đã gắn đúng số này rồi (409 PHONE_ALREADY_LINKED)', phoneLinkAlreadyLinked],
  ])('kiểm tài khoản từ chối, %s: ném lại đúng lỗi đó, KHÔNG gửi tin, không cấp cookie', async (_label, makeError) => {
    const { c, auth, sender, requestLink } = setup(true);
    const refusal = makeError();
    auth.assertCanRequestPhoneLink.mockRejectedValueOnce(refusal);
    const r = makeRes();
    await expect(c.requestPhoneLink(USER, { phone: PHONE }, req(WEB), r.res)).rejects.toBe(refusal);
    expect(requestLink).not.toHaveBeenCalled();
    expect(sender.sent).toHaveLength(0);
    expect(r.cookies).toHaveLength(0);
  });

  it('xin lại ngay: PhoneOtpService giữ giãn cách 60 giây, không gửi tin thứ hai', async () => {
    const { c, sender } = setup(true);
    const first = makeRes();
    await c.requestPhoneLink(USER, { phone: PHONE }, req(WEB), first.res);
    const binding = first.cookies.find((k) => k.name === EMAIL_OTP_BINDING_COOKIE)!.value;
    await expect(c.requestPhoneLink(USER, { phone: PHONE }, req(withBinding(binding)), makeRes().res)).rejects.toMatchObject({
      status: 429,
      response: { code: 'PHONE_OTP_COOLDOWN', retryAfterSec: 60 },
    });
    expect(sender.sent).toHaveLength(1);
  });
});

describe('POST /auth/phone-link/verify: cờ bật', () => {
  async function requested(opts: { loginEnabled?: boolean } = {}) {
    const ctx = setup(true, opts);
    const a = makeRes();
    await ctx.c.requestPhoneLink(USER, { phone: PHONE }, req(WEB), a.res);
    const binding = a.cookies.find((k) => k.name === EMAIL_OTP_BINDING_COOKIE)!.value;
    return { ...ctx, binding, code: ctx.sender.sent[0]!.code };
  }

  it('mã đúng + đúng cookie: verifyLink rồi linkVerifiedPhone(user.sub, số nội địa); trả phoneLink và accessToken, refresh token chỉ qua cookie', async () => {
    const { c, auth, verifyLink, binding, code } = await requested();
    const v = makeRes();
    const res = await c.verifyPhoneLink(USER, { phone: E164, code }, req(withBinding(binding)), v.res);

    expect(verifyLink).toHaveBeenCalledWith(E164, code, binding);
    expect(auth.linkVerifiedPhone).toHaveBeenCalledTimes(1);
    expect(auth.linkVerifiedPhone).toHaveBeenCalledWith('u1', PHONE);
    expect(verifyLink.mock.invocationCallOrder[0]).toBeLessThan(auth.linkVerifiedPhone.mock.invocationCallOrder[0]!);

    expect(res.phoneLink).toBe('LINKED');
    expect(res.accessToken).toBe('at');
    expect(res.user).toEqual({ id: 'u1' });
    expect(res.refreshToken).toBe('');
    expect(JSON.stringify(res)).not.toContain('rt-secret');
    const refresh = v.cookies.find((k) => k.name === 'tubu_rt')!;
    expect(refresh.value).toBe('rt-secret');
    expect(refresh.opts).toMatchObject({ httpOnly: true, path: '/api/auth' });
  });

  it('tài khoản đã mang đúng số: phoneLink ALREADY_LINKED được trả nguyên, vẫn đủ token', async () => {
    const { c, outcome, binding, code } = await requested();
    outcome.value = 'ALREADY_LINKED';
    const res = await c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), makeRes().res);
    expect(res.phoneLink).toBe('ALREADY_LINKED');
    expect(res.accessToken).toBe('at');
  });

  it('mã dùng một lần: gửi lại cùng mã thì PHONE_OTP_EXPIRED và không gắn lần hai', async () => {
    const { c, auth, binding, code } = await requested();
    await c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), makeRes().res);
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
    expect(auth.linkVerifiedPhone).toHaveBeenCalledTimes(1);
  });

  it('sai mã: 400 PHONE_OTP_WRONG, KHÔNG gắn số, không cấp cookie refresh', async () => {
    const { c, auth, binding, code } = await requested();
    const wrong = code === '000000' ? '111111' : '000000';
    const v = makeRes();
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code: wrong }, req(withBinding(binding)), v.res)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_WRONG' } });
    expect(auth.linkVerifiedPhone).not.toHaveBeenCalled();
    expect(v.cookies).toHaveLength(0);
  });

  it('khác trình duyệt (cookie lạ), thiếu cookie hoặc không phải web: KHÔNG gắn số', async () => {
    const { c, auth, binding, code } = await requested();
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(newEmailOtpBinding())), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code }, req(WEB), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_OTHER_BROWSER' } });
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code }, req({ cookie: `${EMAIL_OTP_BINDING_COOKIE}=${binding}` }), makeRes().res)).rejects.toMatchObject({
      response: { code: 'PHONE_OTP_OTHER_BROWSER' },
    });
    expect(auth.linkVerifiedPhone).not.toHaveBeenCalled();
  });

  it('mã của số khác: KHÔNG gắn số này', async () => {
    const { c, auth, binding, code } = await requested();
    await expect(c.verifyPhoneLink(USER, { phone: '0987654321', code }, req(withBinding(binding)), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
    expect(auth.linkVerifiedPhone).not.toHaveBeenCalled();
  });

  it('mã xin để ĐĂNG NHẬP (phone-otp/request) không gắn được số qua phone-link/verify; mã gắn số không đăng nhập được qua phone-otp/verify', async () => {
    const { c, auth, phoneOtp, sender } = setup(true, { loginEnabled: true });
    const binding = newEmailOtpBinding();
    await phoneOtp.request(PHONE, '9.9.9.9', binding);
    const loginCode = sender.sent[0]!.code;
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code: loginCode }, req(withBinding(binding)), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_WRONG' } });
    expect(auth.linkVerifiedPhone).not.toHaveBeenCalled();

    const other = newEmailOtpBinding();
    const second = '0387654321';
    await c.requestPhoneLink(USER, { phone: second }, req(withBinding(other)), makeRes().res);
    const linkCode = sender.sent[1]!.code;
    await expect(c.verifyPhoneOtp({ phone: second, code: linkCode }, req(withBinding(other)), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_WRONG' } });
    expect(auth.loginWithVerifiedPhone).not.toHaveBeenCalled();
  });

  it('linkVerifiedPhone từ chối (409 PHONE_LINKED_ELSEWHERE): lỗi được ném lại nguyên, không cấp cookie refresh', async () => {
    const { c, auth, binding, code } = await requested();
    const conflict = phoneLinkedElsewhere();
    auth.linkVerifiedPhone.mockRejectedValueOnce(conflict);
    const v = makeRes();
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), v.res)).rejects.toBe(conflict);
    expect(v.cookies.some((k) => k.name === 'tubu_rt')).toBe(false);
  });
});

describe('DTO phone-link', () => {
  const vp = createValidationPipe();
  const run = (type: new () => object, value: object) => vp.transform(value, { type: 'body', metatype: type });

  it('request: cắt khoảng trắng, bắt buộc có số, cho phép token Turnstile', async () => {
    await expect(run(PhoneLinkRequestDto, { phone: '  0912345678 ' })).resolves.toMatchObject({ phone: '0912345678' });
    await expect(run(PhoneLinkRequestDto, { phone: '0912345678', captchaToken: 'cf' })).resolves.toMatchObject({ captchaToken: 'cf' });
    await expect(run(PhoneLinkRequestDto, { phone: '' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(PhoneLinkRequestDto, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('verify: mã đúng 6 chữ số, bắt buộc có số; không nhận mã giới thiệu hay nguồn chạm đầu (không tạo tài khoản)', async () => {
    await expect(run(PhoneLinkVerifyDto, { phone: ' 0912345678 ', code: '123456' })).resolves.toMatchObject({ phone: '0912345678', code: '123456' });
    await expect(run(PhoneLinkVerifyDto, { phone: PHONE, code: '12345' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(PhoneLinkVerifyDto, { phone: PHONE, code: '12a456' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(PhoneLinkVerifyDto, { code: '123456' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(PhoneLinkVerifyDto, { phone: PHONE, code: '123456', referralCode: 'REF1' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(run(PhoneLinkVerifyDto, { phone: PHONE, code: '123456', firstTouch: { s: 'fb' } })).rejects.toBeInstanceOf(BadRequestException);
  });
});

// Qua HTTP thật: middleware gắn như AuthModule (đường dẫn thật dưới tiền tố `api`), cùng guard throttle và ValidationPipe của app.
describe('middleware cờ phone-link chạy TRƯỚC đăng nhập, throttle và ValidationPipe (HTTP thật)', () => {
  /** Giả JwtAuthGuard toàn cục: thiếu Bearer thì 401, đủ thì gắn req.user. */
  class StubJwtGuard implements CanActivate {
    canActivate(ctx: ExecutionContext): boolean {
      const r = ctx.switchToHttp().getRequest<Request & { user?: JwtPayload }>();
      if (r.headers.authorization !== 'Bearer ok') throw new UnauthorizedException();
      r.user = USER;
      return true;
    }
  }

  let app: INestApplication;
  let base: string;
  let flag: unknown;
  const mocks = {
    auth: { assertCanRequestPhoneLink: jest.fn(), linkVerifiedPhone: jest.fn() },
    phoneOtp: { requestLink: jest.fn(), verifyLink: jest.fn() },
  };

  beforeEach(async () => {
    flag = false;
    mocks.auth.assertCanRequestPhoneLink = jest.fn().mockResolvedValue(undefined);
    mocks.auth.linkVerifiedPhone = jest.fn().mockResolvedValue({ ...LOGIN, phoneLink: 'LINKED' });
    mocks.phoneOtp.requestLink = jest.fn().mockResolvedValue({ phone: PHONE, resendAfterSec: 60, expiresInSec: 600 });
    mocks.phoneOtp.verifyLink = jest.fn().mockResolvedValue(PHONE);
    const systemConfig = {
      get: jest.fn(async () => {
        if (flag instanceof Error) throw flag;
        return flag;
      }),
    };

    @Module({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ JWT_REFRESH_TTL_DAYS: 30 })] }), throttlerRootModule()],
      controllers: [WebLoginController],
      providers: [
        { provide: AuthService, useValue: mocks.auth },
        { provide: EmailOtpService, useValue: {} },
        { provide: PhoneOtpService, useValue: mocks.phoneOtp },
        { provide: GoogleOAuthService, useValue: { configured: () => false } },
        { provide: SystemConfigService, useValue: systemConfig },
        PhoneLinkEnabledMiddleware,
        { provide: APP_GUARD, useClass: StubJwtGuard },
        { provide: APP_GUARD, useClass: AppThrottlerGuard },
      ],
    })
    class TestAuthModule implements NestModule {
      configure(consumer: MiddlewareConsumer) {
        consumer.apply(PhoneLinkEnabledMiddleware).forRoutes({ path: PHONE_LINK_ROUTE_PATH, method: RequestMethod.ALL });
      }
    }

    const express = await NestFactory.create<NestExpressApplication>(TestAuthModule, { logger: false });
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

  async function post(path: string, body: unknown, opts: { auth?: boolean; ip?: string } = {}): Promise<{ status: number; json: Record<string, unknown> }> {
    const res = await fetch(`${base}/${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-client': 'web',
        'x-forwarded-for': opts.ip ?? '203.0.113.10',
        ...(opts.auth === false ? {} : { authorization: 'Bearer ok' }),
      },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  }

  it.each(['phone-link/request', 'phone-link/verify'])('cờ tắt: %s với thân sai và KHÔNG có token vẫn 404 PHONE_LINK_OFF (không phải 400 của ValidationPipe hay 401 của guard đăng nhập)', async (path) => {
    for (const auth of [true, false]) {
      const r = await post(path, {}, { auth });
      expect(r.status).toBe(404);
      expect(r.json).toMatchObject({ statusCode: 404, code: 'PHONE_LINK_OFF' });
    }
    expect(mocks.auth.assertCanRequestPhoneLink).not.toHaveBeenCalled();
    expect(mocks.auth.linkVerifiedPhone).not.toHaveBeenCalled();
    expect(mocks.phoneOtp.requestLink).not.toHaveBeenCalled();
    expect(mocks.phoneOtp.verifyLink).not.toHaveBeenCalled();
  });

  it('cờ tắt: không đốt hạn mức throttle, gõ dồn quá trần định danh vẫn 404 chứ không 429', async () => {
    for (let i = 0; i < AUTH_IDENTITY_LIMIT + 5; i++) {
      const r = await post(i % 2 === 0 ? 'phone-link/request' : 'phone-link/verify', { phone: PHONE, code: '123456' }, { ip: '198.51.100.7' });
      expect(r.status).toBe(404);
    }
  });

  it('đọc cờ lỗi: 404; cờ bật nhưng kênh gửi chưa sẵn sàng: 404', async () => {
    flag = new Error('db down');
    expect((await post('phone-link/request', { phone: PHONE })).status).toBe(404);
    flag = true;
    delete process.env.PHONE_OTP_CHANNEL;
    const r = await post('phone-link/request', { phone: PHONE });
    expect(r.status).toBe(404);
    expect(r.json).toMatchObject({ code: 'PHONE_LINK_OFF' });
    expect(mocks.phoneOtp.requestLink).not.toHaveBeenCalled();
  });

  it('cờ bật + kênh sẵn sàng: đi tiếp tới guard (không token 401), ValidationPipe (thân sai 400) rồi controller (200)', async () => {
    flag = true;
    expect((await post('phone-link/request', { phone: PHONE }, { auth: false })).status).toBe(401);
    expect((await post('phone-link/request', {})).status).toBe(400);
    expect((await post('phone-link/verify', { phone: PHONE, code: '12' })).status).toBe(400);

    const request = await post('phone-link/request', { phone: E164 });
    expect(request.status).toBe(200);
    expect(request.json).toEqual({ phone: PHONE, resendAfterSec: 60, expiresInSec: 600 });
    expect(mocks.auth.assertCanRequestPhoneLink).toHaveBeenCalledWith('u1', PHONE);
    expect(mocks.phoneOtp.requestLink).toHaveBeenCalledTimes(1);

    const verify = await post('phone-link/verify', { phone: PHONE, code: '123456' });
    expect(verify.status).toBe(200);
    expect(verify.json).toMatchObject({ phoneLink: 'LINKED', accessToken: 'at', refreshToken: '' });
    expect(mocks.auth.linkVerifiedPhone).toHaveBeenCalledWith('u1', PHONE);
  });
});
