import { BadRequestException, HttpException, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { deriveKeyHex } from '../../../common/crypto/derived-key';
import { EMAIL_OTP_MAX_WRONG, emailOtpBindingHash, newEmailOtpBinding } from './email-otp.rules';
import { MemoryEmailOtpStore, type EmailOtpStore } from './email-otp.store';
import { FakePhoneOtpSender, PhoneOtpDeliveryUncertainError, type PhoneOtpSender } from './phone-otp.sender';
import { hashPhoneOtp, phoneE164, phoneIdentityHash, PHONE_OTP_LIMITS } from './phone-otp.rules';
import {
  PHONE_LINK_CAPTCHA_UNAVAILABLE_MESSAGE,
  PHONE_LINK_UNAVAILABLE_MESSAGE,
  PHONE_LINK_WEB_ONLY_MESSAGE,
  PHONE_LOGIN_UNAVAILABLE_MESSAGE,
  PHONE_OTP_WEB_ONLY_MESSAGE,
  PhoneOtpService,
} from './phone-otp.service';
import type { TurnstileOutcome, TurnstileVerifier } from './turnstile';

const SECRET = 'access-secret-for-tests';
const OWNER = newEmailOtpBinding();
const ATTACKER = newEmailOtpBinding();
const ACCOUNT = 'user-A';
const OTHER_ACCOUNT = 'user-B';
const PHONE = '0912345678';
const E164 = '+84912345678';
const NO_ZALO = '0987654321';

/** Mặc định KHÔNG đặt PHONE_OTP_ENABLED: gắn số không được phụ thuộc cờ đăng nhập SĐT. */
function makeService(opts: { enabled?: string; store?: EmailOtpStore | null; sender?: PhoneOtpSender | null; turnstile?: TurnstileVerifier } = {}) {
  let now = Date.parse('2026-12-04T03:00:00Z');
  const clock = { now: () => now, advance: (ms: number) => void (now += ms) };
  const store = opts.store === null ? undefined : (opts.store ?? new MemoryEmailOtpStore(clock.now, PHONE_OTP_LIMITS));
  const sender = opts.sender === null ? undefined : (opts.sender ?? new FakePhoneOtpSender({ undeliverable: new Set([phoneE164(NO_ZALO)]) }));
  const env: Record<string, unknown> = { JWT_ACCESS_SECRET: SECRET, PHONE_OTP_ENABLED: opts.enabled };
  const config = { get: (k: string) => env[k] } as unknown as ConfigService<never, true>;
  const svc = new PhoneOtpService(config as never, sender, store, opts.turnstile);
  const lastCode = () => (sender as FakePhoneOtpSender).sent.at(-1)!.code;
  return { svc, store, sender: sender as FakePhoneOtpSender, clock, lastCode, at: () => new Date(now) };
}

const wrongOf = (right: string) => (right === '000000' ? '111111' : '000000');

describe('PhoneOtpService.requestLink: không phụ thuộc cờ PHONE_OTP_ENABLED', () => {
  it.each([undefined, '', 'false', '0'])('PHONE_OTP_ENABLED=%p: đăng nhập SĐT 404 nhưng requestLink và verifyLink vẫn chạy trọn', async (flag) => {
    const { svc, sender, lastCode } = makeService({ enabled: flag });
    await expect(svc.request(PHONE, '1.2.3.4', OWNER)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.verify(PHONE, '123456', OWNER)).rejects.toBeInstanceOf(NotFoundException);
    expect(sender.sent).toHaveLength(0);

    const res = await svc.requestLink(ACCOUNT, ' 0912 345 678 ', '1.2.3.4', OWNER);
    expect(res).toEqual({ phone: PHONE, resendAfterSec: 60, expiresInSec: 600 });
    expect(sender.sent).toEqual([{ to: E164, code: expect.stringMatching(/^\d{6}$/), purpose: 'link' }]);
    expect(JSON.stringify(res)).not.toContain(lastCode());
    await expect(svc.verifyLink(ACCOUNT, '+84 912 345 678', lastCode(), OWNER)).resolves.toBe(PHONE);
  });

  it('cờ bật cũng không đổi gì: requestLink vẫn gửi bằng cùng nhà gửi', async () => {
    const { svc, sender } = makeService({ enabled: 'true' });
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    expect(sender.sent).toHaveLength(1);
  });
});

describe('PhoneOtpService.requestLink: đầu vào và lỗi hạ tầng', () => {
  it('số sai định dạng: 400 PHONE_INVALID, không đụng kho, không gửi', async () => {
    const start = jest.fn();
    const { svc, sender } = makeService({ store: { start, cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn() } });
    await expect(svc.requestLink(ACCOUNT, '091234', '1.2.3.4', OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_INVALID' } });
    expect(start).not.toHaveBeenCalled();
    expect(sender.sent).toHaveLength(0);
  });

  it('không phải web (cookie gắn trình duyệt sai dạng): 400 PHONE_LINK_WEB_ONLY với câu riêng của gắn số, không đụng kho, không gửi', async () => {
    const start = jest.fn();
    const { svc, sender } = makeService({ store: { start, cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn() } });
    const err = await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', 'bad-binding').catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toMatchObject({ code: 'PHONE_LINK_WEB_ONLY', message: PHONE_LINK_WEB_ONLY_MESSAGE });
    expect(start).not.toHaveBeenCalled();
    expect(sender.sent).toHaveLength(0);

    // Đối chiếu: đăng nhập SĐT giữ mã và câu cũ.
    const login = await makeService({ enabled: 'true' }).svc.request(PHONE, '1.2.3.4', 'bad-binding').catch((e) => e);
    expect(login.getResponse()).toMatchObject({ code: 'PHONE_OTP_WEB_ONLY', message: PHONE_OTP_WEB_ONLY_MESSAGE });
    expect(PHONE_LINK_WEB_ONLY_MESSAGE).not.toBe(PHONE_OTP_WEB_ONLY_MESSAGE);
  });

  it('thiếu kho: 503 PHONE_LINK_UNAVAILABLE', async () => {
    const { svc } = makeService({ store: null });
    const err = await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.getResponse()).toMatchObject({ code: 'PHONE_LINK_UNAVAILABLE', message: PHONE_LINK_UNAVAILABLE_MESSAGE });
  });

  it('thiếu nhà gửi: 503 PHONE_LINK_UNAVAILABLE', async () => {
    const { svc } = makeService({ sender: null });
    const err = await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.getResponse()).toMatchObject({ code: 'PHONE_LINK_UNAVAILABLE' });
  });

  it('đăng nhập SĐT thiếu kho vẫn là PHONE_LOGIN_UNAVAILABLE (hai mục đích không lẫn mã lỗi)', async () => {
    const err = await makeService({ enabled: 'true', store: null }).svc.request(PHONE, '1.2.3.4', OWNER).catch((e) => e);
    expect(err.getResponse()).toMatchObject({ code: 'PHONE_LOGIN_UNAVAILABLE', message: PHONE_LOGIN_UNAVAILABLE_MESSAGE });
    expect(PHONE_LINK_UNAVAILABLE_MESSAGE).not.toBe(PHONE_LOGIN_UNAVAILABLE_MESSAGE);
  });

  it('kho lỗi khi cấp mã: 503 PHONE_LINK_UNAVAILABLE, không gửi gì', async () => {
    const store: EmailOtpStore = { start: jest.fn().mockRejectedValue(new Error('redis down')), cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn() };
    const { svc, sender } = makeService({ store });
    await expect(svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_LINK_UNAVAILABLE' } });
    expect(sender.sent).toHaveLength(0);
  });

  it('nhà gửi hỏng: 503 PHONE_LINK_UNAVAILABLE, trả lại lượt (xin lại ngay không bị chờ gửi lại), phản hồi không lộ mã trong lỗi gốc', async () => {
    const send = jest.fn(async (_to: string, code: string) => {
      throw new Error(`gateway 500 body ${code}`);
    });
    const { svc } = makeService({ sender: { name: 'boom', send } });
    const err = await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.getResponse()).toMatchObject({ code: 'PHONE_LINK_UNAVAILABLE', message: PHONE_LINK_UNAVAILABLE_MESSAGE });
    expect(JSON.stringify(err.getResponse())).not.toMatch(/\d{6}/);
    const again = await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER).catch((e) => e);
    expect(again.getResponse()).toMatchObject({ code: 'PHONE_LINK_UNAVAILABLE' });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('nhà gửi báo KHÔNG RÕ: giữ mã, trả như đã gửi; mã khách nhận được gắn số được', async () => {
    let seen = '';
    const sender: PhoneOtpSender = {
      name: 'uncertain',
      send: async (_to, code) => {
        seen = code;
        throw new PhoneOtpDeliveryUncertainError('hết hạn chờ');
      },
    };
    const { svc, at } = makeService({ sender });
    await expect(svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER, at())).resolves.toMatchObject({ phone: PHONE });
    await expect(svc.verifyLink(ACCOUNT, PHONE, seen, OWNER)).resolves.toBe(PHONE);
  });

  it('chống dò số: số CÓ Zalo và số KHÔNG nhận được tin cho cùng phản hồi, đều bị tính một lượt', async () => {
    const a = makeService();
    const b = makeService();
    const withZalo = await a.svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    const without = await b.svc.requestLink(ACCOUNT, NO_ZALO, '1.2.3.4', OWNER);
    expect({ ...withZalo, phone: 'x' }).toEqual({ ...without, phone: 'x' });
    expect(a.sender.sent).toHaveLength(1);
    expect(b.sender.sent).toHaveLength(0);
    for (const [s, p] of [[a.svc, PHONE], [b.svc, NO_ZALO]] as const) {
      await expect(s.requestLink(ACCOUNT, p, '1.2.3.4', OWNER)).rejects.toMatchObject({ status: 429, response: { code: 'PHONE_OTP_COOLDOWN', retryAfterSec: 60 } });
    }
  });
});

describe('PhoneOtpService.requestLink: Turnstile', () => {
  const verifierOf = (outcome: TurnstileOutcome) => ({ verify: jest.fn(async () => outcome) }) as unknown as TurnstileVerifier;

  it('token thiếu hoặc bị từ chối: 400 CAPTCHA_REQUIRED / CAPTCHA_FAILED, không gửi', async () => {
    const missing = makeService({ turnstile: verifierOf({ kind: 'missing' }) });
    await expect(missing.svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER, new Date(), {})).rejects.toMatchObject({ response: { code: 'CAPTCHA_REQUIRED' } });
    const rejected = makeService({ turnstile: verifierOf({ kind: 'rejected', codes: ['invalid-input-response'] }) });
    await expect(rejected.svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER, new Date(), { token: 'bad' })).rejects.toMatchObject({ response: { code: 'CAPTCHA_FAILED' } });
    expect(missing.sender.sent).toHaveLength(0);
    expect(rejected.sender.sent).toHaveLength(0);
  });

  it('kênh mss-bridge không kiểm tra chống spam được: 503 PHONE_CAPTCHA_UNAVAILABLE với câu riêng của gắn số, không cấp mã, không gửi', async () => {
    const send = jest.fn(async () => ({ delivered: true }));
    const start = jest.fn();
    const { svc } = makeService({ sender: { name: 'mss-bridge', send }, store: { start, cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn() }, turnstile: verifierOf({ kind: 'unreachable', detail: 'HTTP 503' }) });
    const err = await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER, new Date(), { token: 'tok' }).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.getResponse()).toMatchObject({ code: 'PHONE_CAPTCHA_UNAVAILABLE', message: PHONE_LINK_CAPTCHA_UNAVAILABLE_MESSAGE });
    expect(start).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('PhoneOtpService: cùng kho với đăng nhập SĐT (chung giãn cách gửi và trần)', () => {
  it('vừa xin mã đăng nhập thì xin mã gắn số cho cùng số bị chờ gửi lại, và ngược lại; không gửi thêm tin', async () => {
    const a = makeService({ enabled: 'true' });
    await a.svc.request(PHONE, '1.2.3.4', OWNER);
    await expect(a.svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER)).rejects.toMatchObject({ status: 429, response: { code: 'PHONE_OTP_COOLDOWN', retryAfterSec: 60 } });
    expect(a.sender.sent).toHaveLength(1);

    const b = makeService({ enabled: 'true' });
    await b.svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    await expect(b.svc.request(PHONE, '1.2.3.4', OWNER)).rejects.toMatchObject({ status: 429, response: { code: 'PHONE_OTP_COOLDOWN', retryAfterSec: 60 } });
    expect(b.sender.sent).toHaveLength(1);
  });

  it(`trần giờ theo số dùng chung: ${PHONE_OTP_LIMITS.hourlyPerId} lượt xen kẽ đăng nhập và gắn số đều gửi được, lượt kế tiếp ở cả hai đường bị 429 PHONE_OTP_RATE_LIMITED`, async () => {
    const { svc, clock, sender } = makeService({ enabled: 'true' });
    for (let i = 0; i < PHONE_OTP_LIMITS.hourlyPerId; i++) {
      const ip = `10.2.${i}.1`;
      const res = i % 2 === 0 ? await svc.request(PHONE, ip, OWNER, new Date(clock.now())) : await svc.requestLink(ACCOUNT, PHONE, ip, OWNER, new Date(clock.now()));
      clock.advance(res.resendAfterSec * 1000 + 1);
    }
    expect(sender.sent).toHaveLength(PHONE_OTP_LIMITS.hourlyPerId);
    const link = await svc.requestLink(ACCOUNT, PHONE, '10.2.99.1', OWNER, new Date(clock.now())).catch((e) => e);
    const login = await svc.request(PHONE, '10.2.99.2', OWNER, new Date(clock.now())).catch((e) => e);
    for (const err of [link, login]) {
      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(429);
      expect(err.getResponse()).toMatchObject({ code: 'PHONE_OTP_RATE_LIMITED' });
    }
    expect(sender.sent).toHaveLength(PHONE_OTP_LIMITS.hourlyPerId);
  });

  it('trần ngày dùng chung: đăng nhập và gắn số cùng tiêu một hạn mức; câu báo của gắn số khác câu của đăng nhập', async () => {
    const tight = new MemoryEmailOtpStore(undefined, { hourlyPerId: 5, hourlyPerIp: 99, dailyPerIp: 99, dailyTotal: 2 });
    const { svc, sender } = makeService({ enabled: 'true', store: tight });
    await svc.request('0911111111', '1.1.1.1', OWNER);
    await svc.requestLink(ACCOUNT, '0922222222', '1.1.1.2', OWNER);
    expect(sender.sent).toHaveLength(2);

    const link = await svc.requestLink(ACCOUNT, '0933333333', '1.1.1.3', OWNER).catch((e) => e);
    expect(link).toBeInstanceOf(HttpException);
    expect(link.getStatus()).toBe(429);
    expect(link.getResponse()).toMatchObject({ code: 'PHONE_OTP_RATE_LIMITED', message: 'Gửi mã tới số điện thoại đang quá tải. Bạn thử lại sau nhé.' });

    const login = await svc.request('0944444444', '1.1.1.4', OWNER).catch((e) => e);
    expect(login.getStatus()).toBe(429);
    expect(login.getResponse()).toMatchObject({ code: 'PHONE_OTP_RATE_LIMITED', message: expect.stringContaining('Đăng nhập bằng số điện thoại đang quá tải') });
    expect(link.getResponse().message).not.toBe(login.getResponse().message);
    expect(sender.sent).toHaveLength(2);
  });

  it('khoá kho của gắn số cũng mang tiền tố p: (tách khỏi kho email), cùng danh tính SĐT và cookie trình duyệt như đăng nhập', async () => {
    const start = jest.fn().mockResolvedValue({ ok: true, cooldownMs: 60_000 });
    const { svc } = makeService({ store: { start, cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn() } });
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    const arg = start.mock.calls[0]![0];
    expect(arg.ip).toBe('p:1.2.3.4');
    expect(arg.day).toMatch(/^p:\d{4}-\d{2}-\d{2}$/);
    expect(arg.id).toBe(phoneIdentityHash(PHONE));
    expect(arg.binding).toBe(emailOtpBindingHash(OWNER));
  });
});

describe('PhoneOtpService: mã đăng nhập và mã gắn số không dùng lẫn', () => {
  it('khoá băm tách theo mục đích: codeHash của requestLink dùng nhãn phone-link-code kèm id tài khoản, của request dùng nhãn phone-otp-code', async () => {
    const start = jest.fn().mockResolvedValue({ ok: true, cooldownMs: 60_000 });
    const { svc, sender } = makeService({ enabled: 'true', store: { start, cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn() } });
    await svc.request(PHONE, '1.2.3.4', OWNER);
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.5', OWNER);
    const [loginHash, linkHash] = start.mock.calls.map((c) => c[0].codeHash as string);
    const [loginCode, linkCode] = sender.sent.map((m) => m.code);
    const loginSecret = deriveKeyHex(SECRET, 'phone-otp-code:v1');
    const linkSecret = deriveKeyHex(SECRET, `phone-link-code:v1:${ACCOUNT}`);
    expect(loginSecret).not.toBe(linkSecret);
    expect(loginHash).toBe(hashPhoneOtp(loginSecret, PHONE, loginCode!));
    expect(linkHash).toBe(hashPhoneOtp(linkSecret, PHONE, linkCode!));
    expect(loginHash).not.toBe(hashPhoneOtp(linkSecret, PHONE, loginCode!));
    expect(linkHash).not.toBe(hashPhoneOtp(loginSecret, PHONE, linkCode!));
  });

  it('mã xin để đăng nhập KHÔNG gắn được số: verifyLink báo PHONE_OTP_WRONG (trừ một lượt), mã đó vẫn đăng nhập đúng sau đó', async () => {
    const { svc, lastCode } = makeService({ enabled: 'true' });
    await svc.request(PHONE, '1.2.3.4', OWNER);
    const loginCode = lastCode();
    await expect(svc.verifyLink(ACCOUNT, PHONE, loginCode, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_WRONG', attemptsLeft: EMAIL_OTP_MAX_WRONG - 1 } });
    await expect(svc.verify(PHONE, loginCode, OWNER)).resolves.toBe(PHONE);
  });

  it('mã xin để gắn số KHÔNG đăng nhập được: verify báo PHONE_OTP_WRONG, mã đó vẫn gắn số đúng sau đó', async () => {
    const { svc, lastCode } = makeService({ enabled: 'true' });
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    const linkCode = lastCode();
    await expect(svc.verify(PHONE, linkCode, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_WRONG', attemptsLeft: EMAIL_OTP_MAX_WRONG - 1 } });
    await expect(svc.verifyLink(ACCOUNT, PHONE, linkCode, OWNER)).resolves.toBe(PHONE);
  });

  it('cờ đăng nhập tắt: verify vẫn 404 dù có mã gắn số hợp lệ, verifyLink thì chạy', async () => {
    const { svc, lastCode } = makeService({ enabled: undefined });
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    await expect(svc.verify(PHONE, lastCode(), OWNER)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.verifyLink(ACCOUNT, PHONE, lastCode(), OWNER)).resolves.toBe(PHONE);
  });
});

describe('PhoneOtpService.verifyLink', () => {
  async function issued() {
    const ctx = makeService();
    await ctx.svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    return ctx;
  }

  it('mã đúng từ đúng trình duyệt: trả số nội địa, dùng một lần', async () => {
    const { svc, lastCode } = await issued();
    expect(await svc.verifyLink(ACCOUNT, ' +84 912 345 678', lastCode(), OWNER)).toBe(PHONE);
    await expect(svc.verifyLink(ACCOUNT, PHONE, lastCode(), OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
  });

  it('mã gắn với (số, trình duyệt): cookie khác thì PHONE_OTP_EXPIRED, thiếu cookie PHONE_OTP_OTHER_BROWSER; không trừ lượt', async () => {
    const { svc, lastCode } = await issued();
    await expect(svc.verifyLink(ACCOUNT, PHONE, lastCode(), ATTACKER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
    await expect(svc.verifyLink(ACCOUNT, PHONE, lastCode(), undefined)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_OTHER_BROWSER' } });
    expect(await svc.verifyLink(ACCOUNT, PHONE, lastCode(), OWNER)).toBe(PHONE);
  });

  it('mã đúng của số này không gắn được số khác', async () => {
    const { svc, lastCode } = await issued();
    await expect(svc.verifyLink(ACCOUNT, NO_ZALO, lastCode(), OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
    expect(await svc.verifyLink(ACCOUNT, PHONE, lastCode(), OWNER)).toBe(PHONE);
  });

  it(`sai ${EMAIL_OTP_MAX_WRONG} lần huỷ mã: lần sai cuối PHONE_OTP_LOCKED, mã đúng sau đó cũng hết hạn`, async () => {
    const { svc, lastCode } = await issued();
    const right = lastCode();
    const wrong = wrongOf(right);
    for (let i = 1; i < EMAIL_OTP_MAX_WRONG; i++) {
      await expect(svc.verifyLink(ACCOUNT, PHONE, wrong, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_WRONG', attemptsLeft: EMAIL_OTP_MAX_WRONG - i } });
    }
    await expect(svc.verifyLink(ACCOUNT, PHONE, wrong, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_LOCKED' } });
    await expect(svc.verifyLink(ACCOUNT, PHONE, right, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
  });

  it('mã hết hạn sau 10 phút', async () => {
    const { svc, lastCode, clock } = await issued();
    clock.advance(10 * 60_000 + 1);
    await expect(svc.verifyLink(ACCOUNT, PHONE, lastCode(), OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
  });

  it('số sai định dạng: 400 PHONE_INVALID', async () => {
    const { svc } = makeService();
    await expect(svc.verifyLink(ACCOUNT, '12', '123456', OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_INVALID' } });
  });

  it('thiếu kho hoặc kho lỗi khi xác minh: 503 PHONE_LINK_UNAVAILABLE', async () => {
    const noStore = await makeService({ store: null }).svc.verifyLink(ACCOUNT, PHONE, '123456', OWNER).catch((e) => e);
    expect(noStore).toBeInstanceOf(ServiceUnavailableException);
    expect(noStore.getResponse()).toMatchObject({ code: 'PHONE_LINK_UNAVAILABLE' });
    const store: EmailOtpStore = { start: jest.fn(), cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn().mockRejectedValue(new Error('redis down')) };
    await expect(makeService({ store }).svc.verifyLink(ACCOUNT, PHONE, '123456', OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_LINK_UNAVAILABLE' } });
  });

  it('mã chỉ cất dạng băm: kho không chứa mã thô, không chứa số', async () => {
    const { svc, store, sender } = makeService();
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    const dump = JSON.stringify([...((store as unknown as { values: Map<string, unknown> }).values).entries()]);
    expect(dump).not.toContain(sender.sent[0]!.code);
    expect(dump).not.toContain(PHONE);
    expect(dump).toContain(phoneIdentityHash(PHONE));
  });
});

describe('PhoneOtpService: log không lộ số điện thoại đầy đủ hay mã', () => {
  const methods = ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const;
  let lines: string[];
  const spies: jest.SpyInstance[] = [];

  beforeEach(() => {
    lines = [];
    const proto = Logger.prototype as unknown as Record<string, (...args: unknown[]) => void>;
    for (const m of methods) {
      spies.push(jest.spyOn(proto, m).mockImplementation((...args: unknown[]) => void lines.push(args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : String(a))).join(' '))));
    }
  });
  afterEach(() => {
    for (const s of spies.splice(0)) s.mockRestore();
  });

  it('mọi nhánh của requestLink và verifyLink có ghi log đều chỉ ghi số đã che (091****678); số đầy đủ và mã không xuất hiện', async () => {
    const codes: string[] = [];
    const record = (code: string) => void codes.push(code);

    // Số không nhận được tin (warn).
    const a = makeService();
    await a.svc.requestLink(ACCOUNT, NO_ZALO, '1.2.3.4', OWNER);
    // Nhà gửi hỏng, lỗi gốc chứa cả số lẫn mã (error).
    const boom: PhoneOtpSender = { name: 'boom', send: async (to, code) => { record(code); throw new Error(`gateway 500 to ${to} body ${code}`); } };
    await makeService({ sender: boom }).svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER).catch(() => undefined);
    // Không rõ tin đã tới chưa, lỗi gốc chứa số (warn).
    const uncertain: PhoneOtpSender = { name: 'uncertain', send: async (_to, code) => { record(code); throw new PhoneOtpDeliveryUncertainError(`hết hạn chờ khi gửi ${E164}`); } };
    await makeService({ sender: uncertain }).svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    // Kho lỗi khi cấp mã và khi xác minh (error).
    const brokenStore: EmailOtpStore = { start: jest.fn().mockRejectedValue(new Error('redis down')), cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn().mockRejectedValue(new Error('redis down')) };
    await makeService({ store: brokenStore }).svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER).catch(() => undefined);
    await makeService({ store: brokenStore }).svc.verifyLink(ACCOUNT, PHONE, '123456', OWNER).catch(() => undefined);
    // Sai quá số lần nên mã bị huỷ (warn).
    const b = makeService();
    await b.svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    codes.push(b.lastCode());
    for (let i = 0; i < EMAIL_OTP_MAX_WRONG; i++) await b.svc.verifyLink(ACCOUNT, PHONE, wrongOf(b.lastCode()), OWNER).catch(() => undefined);
    // Chạm trần ngày (error).
    const tight = new MemoryEmailOtpStore(undefined, { hourlyPerId: 5, hourlyPerIp: 99, dailyPerIp: 99, dailyTotal: 1 });
    const c = makeService({ store: tight });
    await c.svc.requestLink(ACCOUNT, PHONE, '1.1.1.1', OWNER);
    codes.push(c.lastCode());
    await c.svc.requestLink(ACCOUNT, NO_ZALO, '1.1.1.2', OWNER).catch(() => undefined);

    expect(lines.length).toBeGreaterThanOrEqual(7);
    expect(lines.some((l) => l.includes('091****678'))).toBe(true);
    expect(lines.some((l) => l.includes('098****321'))).toBe(true);
    for (const line of lines) {
      for (const full of [PHONE, E164, E164.slice(1), '912345678', NO_ZALO, '987654321']) expect(line).not.toContain(full);
      for (const code of codes) expect(line).not.toContain(code);
    }
  });
});

describe('PhoneOtpService: mã gắn số buộc vào tài khoản đã xin (R63)', () => {
  it('mã xin bởi tài khoản A: verifyLink của tài khoản B báo PHONE_OTP_WRONG (trừ một lượt), rồi A vẫn gắn được chính mã đó', async () => {
    const { svc, lastCode } = makeService();
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    const code = lastCode();
    await expect(svc.verifyLink(OTHER_ACCOUNT, PHONE, code, OWNER)).rejects.toMatchObject({
      response: { code: 'PHONE_OTP_WRONG', attemptsLeft: EMAIL_OTP_MAX_WRONG - 1 },
    });
    await expect(svc.verifyLink(ACCOUNT, PHONE, code, OWNER)).resolves.toBe(PHONE);
  });

  it(`tài khoản B dò mã của A đủ ${EMAIL_OTP_MAX_WRONG} lần thì mã bị huỷ: A cũng hết mã (đúng như sai mã thường)`, async () => {
    const { svc, lastCode } = makeService();
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    const code = lastCode();
    for (let i = 1; i < EMAIL_OTP_MAX_WRONG; i++) {
      await expect(svc.verifyLink(OTHER_ACCOUNT, PHONE, code, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_WRONG' } });
    }
    await expect(svc.verifyLink(OTHER_ACCOUNT, PHONE, code, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_LOCKED' } });
    await expect(svc.verifyLink(ACCOUNT, PHONE, code, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
  });

  it('mỗi tài khoản gắn đúng mã của mình: A xin rồi B xin (sau giãn cách) thì mã của B gắn được cho B, mã cũ của A không còn dùng được', async () => {
    const { svc, sender, clock, at } = makeService();
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER, at());
    const codeA = sender.sent.at(-1)!.code;
    clock.advance(61_000);
    await svc.requestLink(OTHER_ACCOUNT, PHONE, '1.2.3.5', OWNER, at());
    const codeB = sender.sent.at(-1)!.code;
    await expect(svc.verifyLink(ACCOUNT, PHONE, codeA, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_WRONG' } });
    await expect(svc.verifyLink(OTHER_ACCOUNT, PHONE, codeB, OWNER)).resolves.toBe(PHONE);
  });

  it('khoá băm của mã gắn số gồm id tài khoản: hai tài khoản có hai codeHash khác nhau cho cùng số và cùng mã; khác khoá không kèm id', async () => {
    const start = jest.fn().mockResolvedValue({ ok: true, cooldownMs: 60_000 });
    const { svc, sender } = makeService({ store: { start, cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn() } });
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    await svc.requestLink(OTHER_ACCOUNT, PHONE, '1.2.3.5', OWNER);
    const [hashA, hashB] = start.mock.calls.map((c) => c[0].codeHash as string);
    const [codeA, codeB] = sender.sent.map((m) => m.code);
    const secretOf = (id: string) => deriveKeyHex(SECRET, `phone-link-code:v1:${id}`);
    expect(hashA).toBe(hashPhoneOtp(secretOf(ACCOUNT), PHONE, codeA!));
    expect(hashB).toBe(hashPhoneOtp(secretOf(OTHER_ACCOUNT), PHONE, codeB!));
    expect(secretOf(ACCOUNT)).not.toBe(secretOf(OTHER_ACCOUNT));
    expect(hashA).not.toBe(hashPhoneOtp(secretOf(OTHER_ACCOUNT), PHONE, codeA!));
    expect(hashA).not.toBe(hashPhoneOtp(deriveKeyHex(SECRET, 'phone-link-code:v1'), PHONE, codeA!));
  });

  it('kho gọi verify với codeHash tính theo đúng tài khoản người xác minh', async () => {
    const verify = jest.fn().mockResolvedValue({ kind: 'wrong', attemptsLeft: 4 });
    const { svc } = makeService({ store: { start: jest.fn(), cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify } });
    await svc.verifyLink(OTHER_ACCOUNT, PHONE, '123456', OWNER).catch(() => undefined);
    expect(verify).toHaveBeenCalledWith(phoneIdentityHash(PHONE), hashPhoneOtp(deriveKeyHex(SECRET, `phone-link-code:v1:${OTHER_ACCOUNT}`), PHONE, '123456'), emailOtpBindingHash(OWNER));
  });

  it('mã đăng nhập không buộc tài khoản: nhãn khoá của đăng nhập giữ nguyên phone-otp-code:v1 (không kèm id)', async () => {
    const start = jest.fn().mockResolvedValue({ ok: true, cooldownMs: 60_000 });
    const { svc, sender } = makeService({ enabled: 'true', store: { start, cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn() } });
    await svc.request(PHONE, '1.2.3.4', OWNER);
    expect(start.mock.calls[0]![0].codeHash).toBe(hashPhoneOtp(deriveKeyHex(SECRET, 'phone-otp-code:v1'), PHONE, sender.sent[0]!.code));
  });
});

describe('PhoneOtpService: mục đích truyền xuống nhà gửi (R63)', () => {
  it('requestLink gọi sender.send(e164, mã, "link"); request gọi sender.send(e164, mã, "login")', async () => {
    const send = jest.fn(async () => ({ delivered: true }));
    const { svc } = makeService({ enabled: 'true', sender: { name: 'spy', send } });
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    await svc.request('0387654321', '1.2.3.5', OWNER);
    expect(send).toHaveBeenNthCalledWith(1, E164, expect.stringMatching(/^\d{6}$/), 'link');
    expect(send).toHaveBeenNthCalledWith(2, '+84387654321', expect.stringMatching(/^\d{6}$/), 'login');
  });

  it('bản giả ghi purpose của từng tin: link cho gắn số, login cho đăng nhập', async () => {
    const { svc, sender } = makeService({ enabled: 'true' });
    await svc.requestLink(ACCOUNT, PHONE, '1.2.3.4', OWNER);
    await svc.request('0387654321', '1.2.3.5', OWNER);
    expect(sender.sent.map((m) => m.purpose)).toEqual(['link', 'login']);
  });
});

describe('PhoneOtpService.sendLinkedNotice (R63): không bao giờ ném, log chỉ có số đã che', () => {
  const methods = ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const;
  let lines: string[];
  const spies: jest.SpyInstance[] = [];
  const noFullPhone = () => {
    for (const line of lines) for (const full of [PHONE, E164, E164.slice(1), '912345678']) expect(line).not.toContain(full);
  };

  beforeEach(() => {
    lines = [];
    const proto = Logger.prototype as unknown as Record<string, (...args: unknown[]) => void>;
    for (const m of methods) spies.push(jest.spyOn(proto, m).mockImplementation((...args: unknown[]) => void lines.push(args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack}` : String(a))).join(' '))));
  });
  afterEach(() => {
    for (const s of spies.splice(0)) s.mockRestore();
  });

  it('bản giả: trả true và ghi nhận số dạng quốc tế; không phụ thuộc cờ PHONE_OTP_ENABLED', async () => {
    for (const enabled of [undefined, 'true']) {
      const { svc, sender } = makeService({ enabled });
      await expect(svc.sendLinkedNotice(PHONE)).resolves.toBe(true);
      expect(sender.notices).toEqual([E164]);
      expect(sender.sent).toHaveLength(0);
    }
    noFullPhone();
  });

  it('nhà gửi gọi với dạng quốc tế +84…, đúng một lần', async () => {
    const sendLinkedNotice = jest.fn(async () => true);
    const { svc } = makeService({ sender: { name: 'spy', send: jest.fn(), sendLinkedNotice } });
    await svc.sendLinkedNotice(PHONE);
    expect(sendLinkedNotice).toHaveBeenCalledTimes(1);
    expect(sendLinkedNotice).toHaveBeenCalledWith(E164);
  });

  it('nhà gửi không có sendLinkedNotice: trả false, không ném, ghi log số đã che', async () => {
    const { svc } = makeService({ sender: { name: 'no-notice', send: jest.fn() } });
    await expect(svc.sendLinkedNotice(PHONE)).resolves.toBe(false);
    expect(lines.some((l) => l.includes('091****678') && l.includes('no-notice'))).toBe(true);
    noFullPhone();
  });

  it('không có nhà gửi nào: trả false, không ném', async () => {
    const { svc } = makeService({ sender: null });
    await expect(svc.sendLinkedNotice(PHONE)).resolves.toBe(false);
    expect(lines.some((l) => l.includes('091****678'))).toBe(true);
    noFullPhone();
  });

  it('nhà gửi trả false (kênh chưa có mẫu/route): trả false, log số đã che', async () => {
    const { svc } = makeService({ sender: { name: 'mss-bridge', send: jest.fn(), sendLinkedNotice: jest.fn(async () => false) } });
    await expect(svc.sendLinkedNotice(PHONE)).resolves.toBe(false);
    expect(lines.some((l) => l.includes('091****678') && l.includes('mss-bridge'))).toBe(true);
    noFullPhone();
  });

  it.each<[string, () => Promise<boolean>]>([
    ['reject không đồng bộ', () => Promise.reject(new Error(`gateway 500 to ${E164} / ${PHONE}`))],
    [
      'ném đồng bộ',
      () => {
        throw new Error(`boom for ${PHONE}`);
      },
    ],
    ['reject không phải Error', () => Promise.reject('chuỗi lạ')],
  ])('nhà gửi %s: trả false, không ném, log không lộ số đầy đủ', async (_label, impl) => {
    const { svc } = makeService({ sender: { name: 'boom', send: jest.fn(), sendLinkedNotice: jest.fn(impl) } });
    await expect(svc.sendLinkedNotice(PHONE)).resolves.toBe(false);
    expect(lines.some((l) => l.includes('091****678') && l.includes('boom'))).toBe(true);
    noFullPhone();
  });
});
