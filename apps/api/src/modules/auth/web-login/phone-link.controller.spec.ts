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
import { THROTTLER_LIMIT, THROTTLER_TTL } from '@nestjs/throttler/dist/throttler.constants';
import type { JwtPayload, LoginResponse } from '@tubutree/shared-types';
import { AppThrottlerGuard } from '../../../common/throttle/app-throttler.guard';
import { AUTH_IDENTITY_LIMIT, throttlerRootModule } from '../../../common/throttle/throttle.config';
import { createValidationPipe } from '../../../common/validation-pipe';
import { SystemConfigService } from '../../system-config/system-config.service';
import { AuthService } from '../auth.service';
import { phoneLinkAlreadyLinked, phoneLinkedElsewhere, phoneLinkHasOtherPhone, phoneLinkNotAllowed, type PhoneLinkOutcome } from '../phone-link';
import { EMAIL_OTP_BINDING_COOKIE, EMAIL_OTP_MAX_WRONG, isEmailOtpBinding, newEmailOtpBinding } from './email-otp.rules';
import { EmailOtpService } from './email-otp.service';
import { MemoryEmailOtpStore } from './email-otp.store';
import { GoogleOAuthService } from './google-oauth.service';
import { PHONE_LINK_ROUTE_PATH, PhoneLinkEnabledMiddleware } from './phone-link-enabled.middleware';
import { PHONE_OTP_LIMITS } from './phone-otp.rules';
import { FakePhoneOtpSender, type PhoneOtpSender } from './phone-otp.sender';
import { PHONE_LINK_WEB_ONLY_MESSAGE, PhoneOtpService } from './phone-otp.service';
import { PhoneLinkRequestDto, PhoneLinkVerifyDto } from './web-login.dto';
import { PHONE_LINK_ACCOUNT_LIMIT, PHONE_LINK_ACCOUNT_TTL_MS, WebLoginController } from './web-login.controller';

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
function setup(flag: unknown, opts: { loginEnabled?: boolean; sender?: PhoneOtpSender } = {}) {
  const outcome: { value: PhoneLinkOutcome } = { value: 'LINKED' };
  const auth = {
    assertCanRequestPhoneLink: jest.fn().mockResolvedValue(undefined),
    assertCanVerifyPhoneLink: jest.fn().mockResolvedValue(undefined),
    linkVerifiedPhone: jest.fn(async () => ({ ...LOGIN, phoneLink: outcome.value })),
    loginWithVerifiedPhone: jest.fn().mockResolvedValue(LOGIN),
  };
  const sender = (opts.sender ?? new FakePhoneOtpSender()) as FakePhoneOtpSender;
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
  const sendLinkedNotice = jest.spyOn(phoneOtp, 'sendLinkedNotice');
  const systemConfig = {
    get: jest.fn(async () => {
      if (flag instanceof Error) throw flag;
      return flag;
    }),
  };
  const c = new WebLoginController(auth as never, {} as never, phoneOtp, {} as never, config as never, systemConfig as never);
  return { c, auth, sender, phoneOtp, requestLink, verifyLink, sendLinkedNotice, systemConfig, outcome };
}

describe('POST /auth/phone-link/*: cờ auth.phone_link_enabled tắt hoặc kênh chưa sẵn sàng', () => {
  it.each<[string, unknown]>([
    ['false', false],
    ['thiếu dòng (undefined)', undefined],
    ['chuỗi "true"', 'true'],
    ['đọc cờ lỗi', new Error('db down')],
  ])('cờ %s: request và verify ném 404 PHONE_LINK_OFF, không cấp cookie, không gửi tin, không gọi auth hay phoneOtp', async (_label, flag) => {
    const { c, auth, sender, requestLink, verifyLink, sendLinkedNotice } = setup(flag);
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
    expect(auth.assertCanVerifyPhoneLink).not.toHaveBeenCalled();
    expect(auth.linkVerifiedPhone).not.toHaveBeenCalled();
    expect(requestLink).not.toHaveBeenCalled();
    expect(verifyLink).not.toHaveBeenCalled();
    expect(sendLinkedNotice).not.toHaveBeenCalled();
    expect(sender.notices).toHaveLength(0);
  });

  it('cờ bật nhưng kênh gửi chưa sẵn sàng (không đặt PHONE_OTP_CHANNEL): 404 như cờ tắt', async () => {
    delete process.env.PHONE_OTP_CHANNEL;
    const { c, auth, sender, requestLink } = setup(true);
    await expect(c.requestPhoneLink(USER, { phone: PHONE }, req(WEB), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_LINK_OFF' } });
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code: '123456' }, req(WEB), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_LINK_OFF' } });
    expect(sender.sent).toHaveLength(0);
    expect(requestLink).not.toHaveBeenCalled();
    expect(auth.assertCanVerifyPhoneLink).not.toHaveBeenCalled();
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

    expect(sender.sent).toEqual([{ to: E164, code: expect.stringMatching(/^\d{6}$/), purpose: 'link' }]);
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
    expect(requestLink).toHaveBeenCalledWith('u1', PHONE, '1.2.3.4', ck.value, expect.any(Date), { token: 'cf-token', remoteIp: '1.2.3.4' });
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

    expect(verifyLink).toHaveBeenCalledWith('u1', E164, code, binding);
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

describe('POST /auth/phone-link/verify: kiểm tài khoản trước khi tiêu mã, mã buộc tài khoản, tin báo sau khi gắn (R63)', () => {
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  async function requested(opts: { sender?: PhoneOtpSender } = {}) {
    const ctx = setup(true, opts);
    const a = makeRes();
    await ctx.c.requestPhoneLink(USER, { phone: PHONE }, req(WEB), a.res);
    const binding = a.cookies.find((k) => k.name === EMAIL_OTP_BINDING_COOKIE)!.value;
    return { ...ctx, binding, code: ctx.sender.sent[0]!.code };
  }

  it('assertCanVerifyPhoneLink(user.sub, số nội địa) chạy TRƯỚC phoneOtp.verifyLink, và verifyLink TRƯỚC linkVerifiedPhone', async () => {
    const { c, auth, verifyLink, binding, code } = await requested();
    await c.verifyPhoneLink(USER, { phone: E164, code }, req(withBinding(binding)), makeRes().res);
    expect(auth.assertCanVerifyPhoneLink).toHaveBeenCalledTimes(1);
    expect(auth.assertCanVerifyPhoneLink).toHaveBeenCalledWith('u1', PHONE);
    const [asserted] = auth.assertCanVerifyPhoneLink.mock.invocationCallOrder;
    const [verified] = verifyLink.mock.invocationCallOrder;
    const [linked] = auth.linkVerifiedPhone.mock.invocationCallOrder;
    expect(asserted).toBeLessThan(verified!);
    expect(verified).toBeLessThan(linked!);
  });

  it.each<[string, () => Error]>([
    ['tài khoản đã có số khác (409 PHONE_LINK_HAS_OTHER_PHONE)', phoneLinkHasOtherPhone],
    ['số còn lời mời nhân sự hay phiên khách (403 PHONE_LINK_NOT_ALLOWED)', phoneLinkNotAllowed],
    ['phiên hết hạn (401)', () => new UnauthorizedException()],
  ])('kiểm tài khoản từ chối, %s: ném lại đúng lỗi, verifyLink KHÔNG được gọi, không gắn, không cookie, không tin báo; mã vẫn nguyên cho lượt sau', async (_label, makeError) => {
    const { c, auth, sender, verifyLink, sendLinkedNotice, binding, code } = await requested();
    const refusal = makeError();
    auth.assertCanVerifyPhoneLink.mockRejectedValueOnce(refusal);
    const refused = makeRes();
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), refused.res)).rejects.toBe(refusal);
    expect(verifyLink).not.toHaveBeenCalled();
    expect(auth.linkVerifiedPhone).not.toHaveBeenCalled();
    expect(refused.cookies).toHaveLength(0);
    expect(sendLinkedNotice).not.toHaveBeenCalled();

    // Lượt sau (tài khoản đã gắn được): CÙNG mã vẫn dùng được, lượt bị từ chối không trừ lượt nhập mã nào.
    const ok = makeRes();
    const res = await c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), ok.res);
    expect(res.phoneLink).toBe('LINKED');
    expect(verifyLink).toHaveBeenCalledTimes(1);
    expect(auth.linkVerifiedPhone).toHaveBeenCalledTimes(1);
    await flush();
    expect(sender.notices).toEqual([E164]);
  });

  it('lượt bị kiểm tài khoản từ chối không trừ lượt nhập mã: sau ba lần bị từ chối, một mã sai vẫn còn đủ (MAX-1) lượt, rồi mã đúng gắn được', async () => {
    const { c, auth, binding, code } = await requested();
    for (let i = 0; i < EMAIL_OTP_MAX_WRONG + 2; i++) {
      auth.assertCanVerifyPhoneLink.mockRejectedValueOnce(phoneLinkHasOtherPhone());
      await expect(c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), makeRes().res)).rejects.toBeDefined();
    }
    const wrong = code === '000000' ? '111111' : '000000';
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code: wrong }, req(withBinding(binding)), makeRes().res)).rejects.toMatchObject({
      response: { code: 'PHONE_OTP_WRONG', attemptsLeft: EMAIL_OTP_MAX_WRONG - 1 },
    });
    await expect(c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), makeRes().res)).resolves.toMatchObject({ phoneLink: 'LINKED' });
  });

  it('số sai dạng: không kiểm tài khoản, phoneOtp.verifyLink báo 400 PHONE_INVALID, không gắn, không tin báo', async () => {
    const { c, auth, sendLinkedNotice, binding, code } = await requested();
    await expect(c.verifyPhoneLink(USER, { phone: '091234', code }, req(withBinding(binding)), makeRes().res)).rejects.toMatchObject({ response: { code: 'PHONE_INVALID' } });
    expect(auth.assertCanVerifyPhoneLink).not.toHaveBeenCalled();
    expect(auth.linkVerifiedPhone).not.toHaveBeenCalled();
    expect(sendLinkedNotice).not.toHaveBeenCalled();
  });

  it('mã buộc tài khoản: mã xin bởi u1 mà u2 nhập thì PHONE_OTP_WRONG, không gắn cho u2, không tin báo; u1 vẫn gắn được chính mã đó', async () => {
    const { c, auth, sender, sendLinkedNotice, binding, code } = await requested();
    const intruder = { sub: 'u2' } as JwtPayload;
    const refused = makeRes();
    await expect(c.verifyPhoneLink(intruder, { phone: PHONE, code }, req(withBinding(binding)), refused.res)).rejects.toMatchObject({
      response: { code: 'PHONE_OTP_WRONG', attemptsLeft: EMAIL_OTP_MAX_WRONG - 1 },
    });
    expect(auth.assertCanVerifyPhoneLink).toHaveBeenCalledWith('u2', PHONE);
    expect(auth.linkVerifiedPhone).not.toHaveBeenCalled();
    expect(refused.cookies).toHaveLength(0);
    expect(sendLinkedNotice).not.toHaveBeenCalled();
    expect(sender.notices).toHaveLength(0);

    const res = await c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), makeRes().res);
    expect(res.phoneLink).toBe('LINKED');
    expect(auth.linkVerifiedPhone).toHaveBeenCalledWith('u1', PHONE);
  });

  describe('tin báo đã gắn số', () => {
    it('gắn xong (LINKED): gửi tin báo tới chính số vừa gắn, dạng quốc tế ở nhà gửi, sau linkVerifiedPhone; phản hồi vẫn đủ token', async () => {
      const { c, auth, sender, sendLinkedNotice, binding, code } = await requested();
      const v = makeRes();
      const res = await c.verifyPhoneLink(USER, { phone: E164, code }, req(withBinding(binding)), v.res);
      await flush();
      expect(res.phoneLink).toBe('LINKED');
      expect(res.accessToken).toBe('at');
      expect(v.cookies.some((k) => k.name === 'tubu_rt')).toBe(true);
      expect(sendLinkedNotice).toHaveBeenCalledTimes(1);
      expect(sendLinkedNotice).toHaveBeenCalledWith(PHONE);
      expect(sender.notices).toEqual([E164]);
      expect(auth.linkVerifiedPhone.mock.invocationCallOrder[0]).toBeLessThan(sendLinkedNotice.mock.invocationCallOrder[0]!);
    });

    it('ALREADY_LINKED: KHÔNG gửi tin báo', async () => {
      const { c, outcome, sender, sendLinkedNotice, binding, code } = await requested();
      outcome.value = 'ALREADY_LINKED';
      const res = await c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), makeRes().res);
      await flush();
      expect(res.phoneLink).toBe('ALREADY_LINKED');
      expect(sendLinkedNotice).not.toHaveBeenCalled();
      expect(sender.notices).toHaveLength(0);
    });

    it('linkVerifiedPhone ném lỗi hay mã sai: KHÔNG gửi tin báo', async () => {
      const { c, auth, sender, sendLinkedNotice, binding, code } = await requested();
      auth.linkVerifiedPhone.mockRejectedValueOnce(phoneLinkedElsewhere());
      await expect(c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), makeRes().res)).rejects.toBeDefined();
      const wrong = code === '000000' ? '111111' : '000000';
      await expect(c.verifyPhoneLink(USER, { phone: PHONE, code: wrong }, req(withBinding(binding)), makeRes().res)).rejects.toBeDefined();
      await flush();
      expect(sendLinkedNotice).not.toHaveBeenCalled();
      expect(sender.notices).toHaveLength(0);
    });

    /** Nhà gửi tự chế: ghi lại mã đã gửi để test nhập lại; `notice` là hành vi của sendLinkedNotice (bỏ trống = nhà gửi không có hàm này). */
    function recording(name: string, notice?: PhoneOtpSender['sendLinkedNotice']) {
      const codes: string[] = [];
      const sender: PhoneOtpSender = {
        name,
        send: async (_to, code) => {
          codes.push(code);
          return { delivered: true };
        },
        ...(notice ? { sendLinkedNotice: notice } : {}),
      };
      return { sender, codes };
    }
    async function requestedWith(sender: PhoneOtpSender, codes: string[]) {
      const ctx = setup(true, { sender });
      const a = makeRes();
      await ctx.c.requestPhoneLink(USER, { phone: PHONE }, req(WEB), a.res);
      return { ...ctx, binding: a.cookies.find((k) => k.name === EMAIL_OTP_BINDING_COOKIE)!.value, code: codes[0]! };
    }

    const failing: [string, PhoneOtpSender['sendLinkedNotice'] | undefined][] = [
      ['trả false (kênh chưa có route hay mẫu)', async () => false],
      ['reject không đồng bộ, lỗi chứa số điện thoại', () => Promise.reject(new Error(`gateway 500 to ${E164}`))],
      [
        'ném đồng bộ',
        () => {
          throw new Error('boom');
        },
      ],
      ['nhà gửi không có sendLinkedNotice', undefined],
    ];
    it.each(failing)('tin báo lỗi (%s): phản hồi vẫn LINKED với đủ token và cookie; lời gọi tin báo không bao giờ reject', async (_label, notice) => {
      const { sender, codes } = recording('custom', notice);
      const { c, auth, sendLinkedNotice, binding, code } = await requestedWith(sender, codes);
      const v = makeRes();
      const res = await c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), v.res);
      await flush();
      expect(res.phoneLink).toBe('LINKED');
      expect(res.accessToken).toBe('at');
      expect(v.cookies.some((k) => k.name === 'tubu_rt')).toBe(true);
      expect(auth.linkVerifiedPhone).toHaveBeenCalledTimes(1);
      expect(sendLinkedNotice).toHaveBeenCalledTimes(1);
      await expect(sendLinkedNotice.mock.results[0]!.value).resolves.toBe(false);
    });

    it('không chờ tin báo: nhà gửi treo mãi thì phản hồi vẫn về ngay', async () => {
      const { sender, codes } = recording('stuck', () => new Promise<boolean>(() => undefined));
      const { c, binding, code } = await requestedWith(sender, codes);
      const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), 1000));
      const out = await Promise.race([c.verifyPhoneLink(USER, { phone: PHONE, code }, req(withBinding(binding)), makeRes().res), timeout]);
      expect(out).not.toBe('timeout');
      expect(out).toMatchObject({ phoneLink: 'LINKED' });
    });
  });
});

describe('trần xin mã theo tài khoản: cấu hình route (R63)', () => {
  it('hằng số: 5 lượt mỗi giờ', () => {
    expect(PHONE_LINK_ACCOUNT_LIMIT).toBe(5);
    expect(PHONE_LINK_ACCOUNT_TTL_MS).toBe(60 * 60_000);
  });

  it('route phone-link/request mang trần accountSend (limit, ttl) và câu 429 PHONE_LINK_RATE_LIMITED; route verify thì không', () => {
    const request = WebLoginController.prototype.requestPhoneLink;
    expect(Reflect.getMetadata(`${THROTTLER_LIMIT}accountSend`, request)).toBe(PHONE_LINK_ACCOUNT_LIMIT);
    expect(Reflect.getMetadata(`${THROTTLER_TTL}accountSend`, request)).toBe(PHONE_LINK_ACCOUNT_TTL_MS);
    const verify = WebLoginController.prototype.verifyPhoneLink;
    expect(Reflect.getMetadata(`${THROTTLER_LIMIT}accountSend`, verify)).toBeUndefined();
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
  /** Giả JwtAuthGuard toàn cục: thiếu Bearer thì 401; `Bearer ok` là u1, `Bearer ok:<sub>` là tài khoản <sub>; đủ thì gắn req.user. */
  class StubJwtGuard implements CanActivate {
    canActivate(ctx: ExecutionContext): boolean {
      const r = ctx.switchToHttp().getRequest<Request & { user?: JwtPayload }>();
      const header = r.headers.authorization;
      if (header === 'Bearer ok') r.user = USER;
      else if (typeof header === 'string' && header.startsWith('Bearer ok:')) r.user = { sub: header.slice('Bearer ok:'.length) } as JwtPayload;
      else throw new UnauthorizedException();
      return true;
    }
  }

  let app: INestApplication;
  let base: string;
  let flag: unknown;
  const mocks = {
    auth: { assertCanRequestPhoneLink: jest.fn(), assertCanVerifyPhoneLink: jest.fn(), linkVerifiedPhone: jest.fn() },
    phoneOtp: { requestLink: jest.fn(), verifyLink: jest.fn(), sendLinkedNotice: jest.fn() },
  };

  beforeEach(async () => {
    flag = false;
    mocks.auth.assertCanRequestPhoneLink = jest.fn().mockResolvedValue(undefined);
    mocks.auth.assertCanVerifyPhoneLink = jest.fn().mockResolvedValue(undefined);
    mocks.auth.linkVerifiedPhone = jest.fn().mockResolvedValue({ ...LOGIN, phoneLink: 'LINKED' });
    mocks.phoneOtp.requestLink = jest.fn().mockResolvedValue({ phone: PHONE, resendAfterSec: 60, expiresInSec: 600 });
    mocks.phoneOtp.verifyLink = jest.fn().mockResolvedValue(PHONE);
    mocks.phoneOtp.sendLinkedNotice = jest.fn().mockResolvedValue(true);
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

  async function post(
    path: string,
    body: unknown,
    opts: { auth?: boolean; ip?: string; user?: string; headers?: Record<string, string> } = {},
  ): Promise<{ status: number; json: Record<string, unknown>; retryAfter: string | null }> {
    const res = await fetch(`${base}/${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-client': 'web',
        'x-forwarded-for': opts.ip ?? '203.0.113.10',
        ...(opts.auth === false ? {} : { authorization: opts.user ? `Bearer ok:${opts.user}` : 'Bearer ok' }),
        ...opts.headers,
      },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json, retryAfter: res.headers.get('retry-after') };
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
    expect(mocks.phoneOtp.requestLink.mock.calls[0]![0]).toBe('u1');

    const verify = await post('phone-link/verify', { phone: PHONE, code: '123456' });
    expect(verify.status).toBe(200);
    expect(verify.json).toMatchObject({ phoneLink: 'LINKED', accessToken: 'at', refreshToken: '' });
    expect(mocks.auth.assertCanVerifyPhoneLink).toHaveBeenCalledWith('u1', PHONE);
    expect(mocks.phoneOtp.verifyLink).toHaveBeenCalledWith('u1', PHONE, '123456', undefined);
    expect(mocks.auth.linkVerifiedPhone).toHaveBeenCalledWith('u1', PHONE);
    expect(mocks.phoneOtp.sendLinkedNotice).toHaveBeenCalledWith(PHONE);
  });

  it('verify qua HTTP: kiểm tài khoản từ chối (403) thì verifyLink không được gọi và không có tin báo; ALREADY_LINKED không có tin báo', async () => {
    flag = true;
    mocks.auth.assertCanVerifyPhoneLink.mockRejectedValueOnce(phoneLinkNotAllowed());
    const refused = await post('phone-link/verify', { phone: PHONE, code: '123456' });
    expect(refused.status).toBe(403);
    expect(refused.json).toMatchObject({ code: 'PHONE_LINK_NOT_ALLOWED' });
    expect(mocks.phoneOtp.verifyLink).not.toHaveBeenCalled();
    expect(mocks.auth.linkVerifiedPhone).not.toHaveBeenCalled();

    mocks.auth.linkVerifiedPhone.mockResolvedValueOnce({ ...LOGIN, phoneLink: 'ALREADY_LINKED' });
    const already = await post('phone-link/verify', { phone: PHONE, code: '123456' });
    expect(already.status).toBe(200);
    expect(already.json).toMatchObject({ phoneLink: 'ALREADY_LINKED' });
    expect(mocks.phoneOtp.sendLinkedNotice).not.toHaveBeenCalled();
  });

  it('tin báo lỗi (false) không làm hỏng phản hồi verify', async () => {
    flag = true;
    mocks.phoneOtp.sendLinkedNotice.mockResolvedValue(false);
    const verify = await post('phone-link/verify', { phone: PHONE, code: '123456' });
    expect(verify.status).toBe(200);
    expect(verify.json).toMatchObject({ phoneLink: 'LINKED', accessToken: 'at' });
  });

  describe('trần xin mã theo tài khoản: @AccountSendThrottle(5, 1 giờ) qua guard throttle thật', () => {
    const PHONES = ['0912345678', '0387654321', '0976543210', '0334567890', '0865432109', '0705432109', '0356789012', '0823456789'];
    const savedBypass = process.env.THROTTLE_BYPASS_TOKEN;
    beforeEach(() => {
      flag = true;
    });
    afterEach(() => {
      if (savedBypass === undefined) delete process.env.THROTTLE_BYPASS_TOKEN;
      else process.env.THROTTLE_BYPASS_TOKEN = savedBypass;
    });

    /** Xin đủ `n` mã cho `user`, mỗi lượt một số và một IP khác nhau (không chạm trần theo số hay theo IP). */
    async function requestMany(n: number, user: string, ipBase = 20, headers?: Record<string, string>) {
      const out = [];
      for (let i = 0; i < n; i++) out.push(await post('phone-link/request', { phone: PHONES[i % PHONES.length] }, { user, ip: `203.0.113.${ipBase + i}`, headers }));
      return out;
    }

    it(`${PHONE_LINK_ACCOUNT_LIMIT} lượt đầu qua, lượt thứ ${PHONE_LINK_ACCOUNT_LIMIT + 1} bị 429 PHONE_LINK_RATE_LIMITED dù đổi số và đổi IP mỗi lượt; không gửi thêm mã`, async () => {
      const first = await requestMany(PHONE_LINK_ACCOUNT_LIMIT, 'u1');
      expect(first.map((r) => r.status)).toEqual(Array(PHONE_LINK_ACCOUNT_LIMIT).fill(200));
      expect(mocks.phoneOtp.requestLink).toHaveBeenCalledTimes(PHONE_LINK_ACCOUNT_LIMIT);

      const sixth = await post('phone-link/request', { phone: PHONES[5] }, { ip: '198.51.100.77' });
      expect(sixth.status).toBe(429);
      expect(sixth.json).toMatchObject({ statusCode: 429, code: 'PHONE_LINK_RATE_LIMITED', message: 'Bạn xin mã quá nhiều lần. Thử lại sau khoảng 60 phút nhé.' });
      expect(Number(sixth.retryAfter)).toBeGreaterThan(3500);
      expect(Number(sixth.retryAfter)).toBeLessThanOrEqual(3600);
      expect(mocks.phoneOtp.requestLink).toHaveBeenCalledTimes(PHONE_LINK_ACCOUNT_LIMIT);
      expect(mocks.auth.assertCanRequestPhoneLink).toHaveBeenCalledTimes(PHONE_LINK_ACCOUNT_LIMIT);

      const seventh = await post('phone-link/request', { phone: PHONES[6] }, { ip: '198.51.100.78' });
      expect(seventh.status).toBe(429);
      expect(seventh.json).toMatchObject({ code: 'PHONE_LINK_RATE_LIMITED' });
    });

    it('tài khoản khác không bị ảnh hưởng khi u1 đã bị chặn (cùng IP, cùng số cũng không)', async () => {
      await requestMany(PHONE_LINK_ACCOUNT_LIMIT, 'u1');
      expect((await post('phone-link/request', { phone: PHONES[0] }, { user: 'u1', ip: '203.0.113.20' })).status).toBe(429);

      const other = await post('phone-link/request', { phone: PHONES[0] }, { user: 'u2', ip: '203.0.113.20' });
      expect(other.status).toBe(200);
      expect(mocks.phoneOtp.requestLink.mock.calls.at(-1)![0]).toBe('u2');
      // u2 có hạn mức riêng đủ 5 lượt.
      const rest = await requestMany(PHONE_LINK_ACCOUNT_LIMIT - 1, 'u2', 60);
      expect(rest.map((r) => r.status)).toEqual(Array(PHONE_LINK_ACCOUNT_LIMIT - 1).fill(200));
      expect((await post('phone-link/request', { phone: PHONES[7] }, { user: 'u2', ip: '203.0.113.90' })).status).toBe(429);
    });

    it('chỉ route xin mã bị trần: u1 đã bị 429 ở request vẫn verify được (verify không có trần tài khoản)', async () => {
      await requestMany(PHONE_LINK_ACCOUNT_LIMIT, 'u1');
      expect((await post('phone-link/request', { phone: PHONES[5] })).status).toBe(429);
      const verify = await post('phone-link/verify', { phone: PHONES[0], code: '123456' });
      expect(verify.status).toBe(200);
      expect(verify.json).toMatchObject({ phoneLink: 'LINKED' });
    });

    it('x-throttle-bypass đúng token SSR KHÔNG gỡ được trần tài khoản (như mọi route @AuthThrottle, W118b): lượt thứ 6 vẫn 429', async () => {
      const token = 'ssr-bypass-token-0123456789abcdef0123456789';
      process.env.THROTTLE_BYPASS_TOKEN = token;
      const headers = { 'x-throttle-bypass': token };
      const first = await requestMany(PHONE_LINK_ACCOUNT_LIMIT, 'u1', 20, headers);
      expect(first.map((r) => r.status)).toEqual(Array(PHONE_LINK_ACCOUNT_LIMIT).fill(200));
      const sixth = await post('phone-link/request', { phone: PHONES[5] }, { headers, ip: '198.51.100.79' });
      expect(sixth.status).toBe(429);
      expect(sixth.json).toMatchObject({ code: 'PHONE_LINK_RATE_LIMITED' });
    });

    it('chưa đăng nhập: 401 trước throttle, không đốt hạn mức của ai (u1 vẫn đủ 5 lượt sau 8 lượt 401)', async () => {
      for (let i = 0; i < 8; i++) expect((await post('phone-link/request', { phone: PHONES[0] }, { auth: false, ip: `203.0.113.${100 + i}` })).status).toBe(401);
      const ok = await requestMany(PHONE_LINK_ACCOUNT_LIMIT, 'u1');
      expect(ok.map((r) => r.status)).toEqual(Array(PHONE_LINK_ACCOUNT_LIMIT).fill(200));
    });
  });
});
