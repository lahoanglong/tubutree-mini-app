import { BadRequestException, HttpException, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { EmailOtpMailer } from './email-otp.mailer';
import { EmailOtpService } from './email-otp.service';
import { MemoryEmailOtpStore, type EmailOtpStore } from './email-otp.store';
import type { TurnstileOutcome, TurnstileVerifier } from './turnstile';
import {
  canonicalEmail,
  EMAIL_OTP_COOLDOWN_LONG_MS,
  EMAIL_OTP_DAILY_PER_IP,
  EMAIL_OTP_DAILY_TOTAL,
  EMAIL_OTP_HOUR_MS,
  EMAIL_OTP_HOURLY_PER_EMAIL,
  EMAIL_OTP_HOURLY_PER_IP,
  EMAIL_OTP_MAX_WRONG,
  EMAIL_OTP_WRONG_PER_HOUR,
  emailIdentityHash,
  emailLoginZaloId,
  emailOtpBindingHash,
  EMAIL_OTP_MAILBOX_WRONG_PER_HOUR,
  generateEmailOtp,
  hashEmailOtp,
  legacyEmailLoginZaloId,
  maskEmail,
  newEmailOtpBinding,
  normalizeEmail,
  recipientCooldownMs,
} from './email-otp.rules';

const SECRET = 'access-secret-for-tests';
const OWNER_BROWSER = newEmailOtpBinding();
const ATTACKER_BROWSER = newEmailOtpBinding();

function makeService(opts: { store?: EmailOtpStore | null; configured?: boolean; sendFails?: boolean; turnstile?: TurnstileOutcome | (() => TurnstileOutcome) } = {}) {
  let now = Date.parse('2026-11-28T03:00:00Z');
  const clock = {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
  const store = opts.store === null ? undefined : (opts.store ?? new MemoryEmailOtpStore(clock.now));
  const sent: { to: string; code: string }[] = [];
  const mailer = {
    configured: jest.fn(() => opts.configured ?? true),
    send: jest.fn(async (to: string, code: string) => {
      if (opts.sendFails) throw new Error(`550 mailbox unavailable for message containing ${code}`);
      sent.push({ to, code });
    }),
  } as unknown as EmailOtpMailer;
  const config = { get: (k: string) => (k === 'JWT_ACCESS_SECRET' ? SECRET : undefined) } as unknown as ConfigService<never, true>;
  const outcome = opts.turnstile;
  const turnstile = outcome
    ? ({ verify: jest.fn(async () => (typeof outcome === 'function' ? outcome() : outcome)) } as unknown as TurnstileVerifier)
    : undefined;
  const raw = new EmailOtpService(config, mailer, store, turnstile);
  // Mỗi "trình duyệt" là một cookie gắn mã (W80-01). Phần lớn ca chỉ có một trình duyệt của chủ hộp thư.
  const browser = (binding: string | undefined) => ({
    request: (email: unknown, ip: string, now?: Date, captcha?: Parameters<EmailOtpService['request']>[4]) => raw.request(email, ip, binding as string, now, captcha),
    verify: (email: unknown, code: string) => raw.verify(email, code, binding),
  });
  const svc = browser(OWNER_BROWSER);
  const lastCode = () => sent[sent.length - 1]!.code;
  return { svc, browser, sent, mailer, clock, lastCode, store, turnstile };
}

async function rejection(p: Promise<unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpException) return { status: e.getStatus(), body: e.getResponse() as Record<string, unknown> };
    throw e;
  }
  throw new Error('không ném lỗi');
}

describe('email-otp.rules', () => {
  it('normalizeEmail: cắt khoảng trắng, chữ thường; chặn chuỗi rác và ký tự xuống dòng', () => {
    expect(normalizeEmail('  Khach.Hang@Gmail.COM ')).toBe('khach.hang@gmail.com');
    for (const bad of ['', 'abc', 'a@b', 'a b@x.com', 'a@x.com\r\nBcc: z@y.com', '.a@x.com', 'a..b@x.com', `${'a'.repeat(65)}@x.com`, 42, null]) {
      expect(normalizeEmail(bad)).toBeNull();
    }
  });

  it('chỉ Gmail/Googlemail bỏ +nhãn và dấu chấm; mọi tên miền khác giữ nguyên địa chỉ (W118b)', () => {
    expect(canonicalEmail('a.b+shop@gmail.com')).toBe('ab@gmail.com');
    expect(canonicalEmail('ab@googlemail.com')).toBe('ab@gmail.com');
    expect(canonicalEmail('a.b+x@outlook.com')).toBe('a.b+x@outlook.com');
    expect(canonicalEmail('an+1@icloud.com')).toBe('an+1@icloud.com');
    expect(canonicalEmail('alice+x@corp.vn')).toBe('alice+x@corp.vn');
    expect(canonicalEmail('a.b@yahoo.com')).toBe('a.b@yahoo.com');
    expect(canonicalEmail('+only@x.com')).toBe('+only@x.com');
    // địa chỉ `+nhãn` ở tên miền ngoài Gmail là một hộp thư riêng: danh tính, ô mã, băm mã đều tách khỏi địa chỉ gốc
    expect(emailLoginZaloId('an+1@icloud.com')).not.toBe(emailLoginZaloId('an+2@icloud.com'));
    expect(emailLoginZaloId('alice+x@corp.vn')).not.toBe(emailLoginZaloId('alice@corp.vn'));
    expect(emailIdentityHash('alice+x@corp.vn')).not.toBe(emailIdentityHash('alice@corp.vn'));
    expect(hashEmailOtp(SECRET, 'alice+x@corp.vn', '123456')).not.toBe(hashEmailOtp(SECRET, 'alice@corp.vn', '123456'));
    // Gmail: một danh tính, đúng zaloId cũ (không ai đổi tài khoản)
    expect(emailLoginZaloId('a.b+shop@gmail.com')).toBe(emailLoginZaloId('ab@gmail.com'));
    expect(emailLoginZaloId('ab@gmail.com')).toBe(legacyEmailLoginZaloId('ab@gmail.com'));
    expect(emailLoginZaloId('alice@corp.vn')).toBe(legacyEmailLoginZaloId('alice@corp.vn')); // địa chỉ thường: zaloId không đổi
    expect(emailLoginZaloId('ab@gmail.com')).toMatch(/^email_[0-9a-f]{64}$/);
    expect(emailLoginZaloId('ab@gmail.com')).not.toContain('ab@');
  });

  it('mã luôn đúng 6 chữ số, ngẫu nhiên', () => {
    const codes = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const c = generateEmailOtp();
      expect(c).toMatch(/^\d{6}$/);
      codes.add(c);
    }
    expect(codes.size).toBeGreaterThan(490);
  });

  it('băm gắn với bí mật máy chủ và hộp thư: cùng mã khác hộp thư/khác bí mật ra băm khác, không chứa mã thô', () => {
    const h = hashEmailOtp(SECRET, 'a@x.com', '123456');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain('123456');
    expect(hashEmailOtp(SECRET, 'b@x.com', '123456')).not.toBe(h);
    expect(hashEmailOtp('other-secret-value', 'a@x.com', '123456')).not.toBe(h);
    expect(hashEmailOtp(SECRET, 'a@x.com', '123456')).toBe(h);
  });

  it('maskEmail chỉ giữ 2 ký tự đầu', () => {
    expect(maskEmail('khachhang@gmail.com')).toBe('kh***@gmail.com');
  });
});

describe('EmailOtpService.request', () => {
  it('gửi mã 6 số tới đúng email đã chuẩn hoá; thân trả về không có mã', async () => {
    const { svc, sent } = makeService();
    const out = await svc.request(' Khach@Gmail.com ', 'ip1');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('khach@gmail.com');
    expect(sent[0]!.code).toMatch(/^\d{6}$/);
    expect(out).toEqual({ email: 'khach@gmail.com', resendAfterSec: 60, expiresInSec: 600 });
    expect(JSON.stringify(out)).not.toContain(sent[0]!.code);
  });

  it('email sai định dạng → 400 EMAIL_INVALID, không gửi thư', async () => {
    const { svc, mailer } = makeService();
    const r = await rejection(svc.request('not-an-email', 'ip1'));
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('EMAIL_INVALID');
    expect(mailer.send).not.toHaveBeenCalled();
  });

  it('gửi lại trong 60 giây → 429 EMAIL_OTP_COOLDOWN kèm số giây còn lại; sau 60 giây gửi được, mã cũ hết hiệu lực', async () => {
    const { svc, clock, sent } = makeService();
    await svc.request('a@x.com', 'ip1');
    const first = sent[0]!.code;
    clock.advance(20_000);
    const r = await rejection(svc.request('a@x.com', 'ip1'));
    expect(r.status).toBe(429);
    expect(r.body.code).toBe('EMAIL_OTP_COOLDOWN');
    expect(r.body.retryAfterSec).toBe(40);
    clock.advance(40_000);
    await svc.request('a@x.com', 'ip1');
    expect(sent).toHaveLength(2);
    if (sent[1]!.code !== first) {
      expect((await rejection(svc.verify('a@x.com', first))).body.code).toBe('EMAIL_OTP_WRONG');
    }
  });

  it('chờ gửi lại tăng dần theo người nhận: 60 giây, 60 giây, 3 phút, 3 phút, rồi 10 phút; resendAfterSec đúng bậc, kể cả khi đổi IP', async () => {
    const { svc, clock } = makeService();
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      const out = await svc.request('a@x.com', `ip${i}`);
      waits.push(out.resendAfterSec);
      clock.advance(out.resendAfterSec * 1000 - 1000);
      const early = await rejection(svc.request('a@x.com', `ip-other${i}`));
      expect(early.body).toMatchObject({ code: 'EMAIL_OTP_COOLDOWN', retryAfterSec: 1 });
      clock.advance(1000);
    }
    expect(waits).toEqual([60, 60, 180, 180, 600, 600]);
    expect(waits).toEqual([1, 2, 3, 4, 5, 6].map((n) => recipientCooldownMs(n) / 1000));
  });

  it('chờ dài báo bằng phút và chỉ khách dùng thư mới nhất', async () => {
    const { svc, clock } = makeService();
    for (let i = 0; i < 5; i++) {
      const out = await svc.request('a@x.com', 'ip1');
      clock.advance(out.resendAfterSec * 1000);
    }
    const sixth = await svc.request('a@x.com', 'ip1');
    expect(sixth.resendAfterSec).toBe(EMAIL_OTP_COOLDOWN_LONG_MS / 1000);
    clock.advance(60_000);
    const r = await rejection(svc.request('a@x.com', 'ip1'));
    expect(r.body.retryAfterSec).toBe(540);
    expect(String(r.body.message)).toContain('9 phút');
    expect(String(r.body.message)).toContain('thư mới nhất');
  });

  it(`kẻ biết email xin mã liên tục suốt 3 giờ: hộp thư nhận không quá ${EMAIL_OTP_HOURLY_PER_EMAIL} thư trong một giờ, chủ hộp thư chờ nhiều nhất 10 phút`, async () => {
    const { svc, clock, sent } = makeService();
    const start = clock.now();
    const sentAt: number[] = [];
    let longestWait = 0;
    let blockedSince: number | null = null;
    while (clock.now() - start < 3 * EMAIL_OTP_HOUR_MS) {
      try {
        await svc.request('victim@x.com', `ip-attacker-${sentAt.length % 7}`);
        sentAt.push(clock.now());
        if (blockedSince !== null) longestWait = Math.max(longestWait, clock.now() - blockedSince);
        blockedSince = null;
      } catch (e) {
        if (!(e instanceof HttpException) || e.getStatus() !== 429) throw e;
        blockedSince ??= clock.now();
      }
      clock.advance(10_000);
    }
    expect(sent.length).toBe(sentAt.length);
    expect(sentAt.length).toBeGreaterThanOrEqual(25);
    expect(longestWait).toBeLessThanOrEqual(EMAIL_OTP_COOLDOWN_LONG_MS);
    for (const t of sentAt) expect(sentAt.filter((u) => u >= t && u < t + EMAIL_OTP_HOUR_MS).length).toBeLessThanOrEqual(EMAIL_OTP_HOURLY_PER_EMAIL);
  });

  it(`w81-06: mỗi lần xin mã một trình duyệt (cookie) và một IP khác: hộp thư vẫn không nhận quá ${EMAIL_OTP_HOURLY_PER_EMAIL} thư trong một giờ`, async () => {
    const { browser, clock, sent } = makeService();
    const start = clock.now();
    const sentAt: number[] = [];
    const browsers = new Set<string>();
    let n = 0;
    while (clock.now() - start < 3 * EMAIL_OTP_HOUR_MS) {
      const cookie = newEmailOtpBinding();
      browsers.add(cookie);
      try {
        await browser(cookie).request('victim@x.com', `ip-${n++}`);
        sentAt.push(clock.now());
      } catch (e) {
        if (!(e instanceof HttpException) || e.getStatus() !== 429) throw e;
      }
      clock.advance(10_000);
    }
    expect(browsers.size).toBe(n);
    expect(sent.length).toBe(sentAt.length);
    expect(sentAt.length).toBeGreaterThanOrEqual(25);
    for (const t of sentAt) expect(sentAt.filter((u) => u >= t && u < t + EMAIL_OTP_HOUR_MS).length).toBeLessThanOrEqual(EMAIL_OTP_HOURLY_PER_EMAIL);
  });

  it('w556g: giãn cách gửi lại tính theo trình duyệt: ngay sau mỗi thư, cùng cookie dù đổi IP vẫn nhận 429, không có thư thêm', async () => {
    const { browser, clock, sent, mailer } = makeService();
    for (let i = 0; i < EMAIL_OTP_HOURLY_PER_EMAIL; i++) {
      const cookie = newEmailOtpBinding();
      const ok = await browser(cookie).request('victim@x.com', `ip-${i}`);
      expect(sent).toHaveLength(i + 1);
      const r = await rejection(browser(cookie).request('victim@x.com', `ip-other-${i}`));
      expect(r.status).toBe(429);
      expect(r.body.code).toBe('EMAIL_OTP_COOLDOWN');
      expect(mailer.send).toHaveBeenCalledTimes(i + 1);
      clock.advance(ok.resendAfterSec * 1000);
    }
  });

  it('Gmail đổi dấu chấm/+nhãn không né được trần theo email', async () => {
    const { svc } = makeService();
    await svc.request('ab@gmail.com', 'ip1');
    const r = await rejection(svc.request('a.b+1@gmail.com', 'ip1'));
    expect(r.body.code).toBe('EMAIL_OTP_COOLDOWN');
  });

  it(`tối đa ${EMAIL_OTP_HOURLY_PER_IP} mã/giờ cho một IP (nhiều email khác nhau)`, async () => {
    const { svc } = makeService();
    for (let i = 0; i < EMAIL_OTP_HOURLY_PER_IP; i++) await svc.request(`u${i}@x.com`, 'ip-shared');
    const r = await rejection(svc.request('late@x.com', 'ip-shared'));
    expect(r.body.code).toBe('EMAIL_OTP_RATE_LIMITED');
    await expect(svc.request('late@x.com', 'ip-other')).resolves.toBeTruthy();
  });

  it(`trần ${EMAIL_OTP_DAILY_TOTAL} thư/ngày toàn hệ thống bảo vệ tài khoản Gmail gửi thư; chạm trần thì báo lỗi vận hành một lần`, async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { svc } = makeService();
    for (let i = 0; i < EMAIL_OTP_DAILY_TOTAL; i++) await svc.request(`u${i}@x.com`, `ip${i}`);
    const r = await rejection(svc.request('one-more@x.com', 'ip-z'));
    expect(r.status).toBe(429);
    expect(String(r.body.message)).toContain('quá tải');
    await rejection(svc.request('two-more@x.com', 'ip-y'));
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).toContain(`trần ${EMAIL_OTP_DAILY_TOTAL}`);
    error.mockRestore();
  });

  it(`tối đa ${EMAIL_OTP_DAILY_PER_IP} mã/ngày cho một IP (qua nhiều giờ): một nguồn không tự tiêu hết trần chung`, async () => {
    const { svc, clock } = makeService();
    let sent = 0;
    while (sent < EMAIL_OTP_DAILY_PER_IP) {
      for (let i = 0; i < EMAIL_OTP_HOURLY_PER_IP && sent < EMAIL_OTP_DAILY_PER_IP; i++) await svc.request(`d${sent++}@x.com`, 'ip-day');
      clock.advance(EMAIL_OTP_HOUR_MS + 1);
    }
    const r = await rejection(svc.request('late@x.com', 'ip-day'));
    expect(r.body.code).toBe('EMAIL_OTP_RATE_LIMITED');
    expect(String(r.body.message)).toContain('giờ');
    await expect(svc.request('late@x.com', 'ip-other')).resolves.toBeTruthy();
  });

  it('SMTP chưa cấu hình hoặc không có kho Redis → 503 EMAIL_LOGIN_UNAVAILABLE', async () => {
    expect((await rejection(makeService({ configured: false }).svc.request('a@x.com', 'ip1'))).body.code).toBe('EMAIL_LOGIN_UNAVAILABLE');
    expect((await rejection(makeService({ store: null }).svc.request('a@x.com', 'ip1'))).body.code).toBe('EMAIL_LOGIN_UNAVAILABLE');
  });

  it('kho Redis lỗi/quá hạn → 503, không gửi thư', async () => {
    const errSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const broken: EmailOtpStore = {
      start: jest.fn().mockRejectedValue(new Error('Redis không phản hồi')),
      cancel: jest.fn(),
      cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(),
      verify: jest.fn().mockRejectedValue(new Error('Redis không phản hồi')),
    };
    const { svc, mailer } = makeService({ store: broken });
    await expect(svc.request('a@x.com', 'ip1')).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(svc.verify('a@x.com', '123456')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(mailer.send).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('gửi thư hỏng → 503 EMAIL_SEND_FAILED, huỷ mã và thời gian chờ (bấm gửi lại được ngay); log không chứa mã', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const store = new MemoryEmailOtpStore();
    const failing = makeService({ store, sendFails: true });
    const r = await rejection(failing.svc.request('a@x.com', 'ip1'));
    expect(r.status).toBe(503);
    expect(r.body.code).toBe('EMAIL_SEND_FAILED');
    const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('a***@x.com');
    expect(logged).not.toMatch(/\d{6}/);
    expect(logged).not.toContain('a@x.com');
    warn.mockRestore();
    const ok = makeService({ store });
    await expect(ok.svc.request('a@x.com', 'ip1')).resolves.toBeTruthy();
  });

  it('không bao giờ ghi mã vào log ở đường thành công', async () => {
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) => jest.spyOn(Logger.prototype, m).mockImplementation(() => undefined));
    const { svc, lastCode } = makeService();
    await svc.request('a@x.com', 'ip1');
    const code = lastCode();
    await svc.verify('a@x.com', code);
    for (const s of spies) {
      for (const call of s.mock.calls) expect(JSON.stringify(call)).not.toContain(code);
      s.mockRestore();
    }
  });
});

describe('EmailOtpService — khoá HMAC dẫn xuất riêng (W118b)', () => {
  it('mã mới băm bằng khoá dẫn xuất (HKDF), không phải JWT_ACCESS_SECRET trần', async () => {
    const store = new MemoryEmailOtpStore(() => Date.now());
    const { svc, lastCode } = makeService({ store });
    await svc.request('khach@gmail.com', 'ip1');
    const code = lastCode();
    const entries = (store as unknown as { values: Map<string, { v: string }> }).values;
    const stored = [...entries].find(([k]) => k.includes(':c:'))![1].v; // ô chứa mã, không phải bộ đếm
    expect(stored).not.toBe(hashEmailOtp(SECRET, 'khach@gmail.com', code)); // không còn băm bằng khoá gốc
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
    await expect(svc.verify('khach@gmail.com', code)).resolves.toBe('khach@gmail.com');
  });

  it('mã đã xin TRƯỚC lúc đổi khoá (băm bằng khoá gốc, sống tối đa 10 phút) vẫn xác minh được, không đốt lượt thử của khách giữa chừng', async () => {
    const store = new MemoryEmailOtpStore(() => Date.now());
    const { svc } = makeService({ store });
    const email = 'khach@gmail.com';
    await store.start({ id: emailIdentityHash(email), ip: 'ip1', day: '2026-12-03', binding: emailOtpBindingHash(OWNER_BROWSER), codeHash: hashEmailOtp(SECRET, email, '123456') });
    await expect(svc.verify(email, '123456')).resolves.toBe(email);
  });

  it('mã cũ sai vẫn tính là sai (không vì có đường khoá cũ mà nhận mã bất kỳ)', async () => {
    const store = new MemoryEmailOtpStore(() => Date.now());
    const { svc } = makeService({ store });
    const email = 'khach@gmail.com';
    await store.start({ id: emailIdentityHash(email), ip: 'ip1', day: '2026-12-03', binding: emailOtpBindingHash(OWNER_BROWSER), codeHash: hashEmailOtp(SECRET, email, '123456') });
    const r = await rejection(svc.verify(email, '654321'));
    expect(r.body.code).toBe('EMAIL_OTP_WRONG');
  });
});

describe('EmailOtpService — địa chỉ +nhãn không mở được hộp thư gốc (W118b)', () => {
  it('mã gửi tới alice+x@corp.vn KHÔNG dùng được để xác minh alice@corp.vn (và ngược lại): mã gắn với đúng địa chỉ nhận thư', async () => {
    const { svc, sent } = makeService();
    await svc.request('alice+x@corp.vn', 'ip1');
    expect(sent[0]!.to).toBe('alice+x@corp.vn');
    const code = sent[0]!.code;
    // kẻ chỉ nhận được thư ở địa chỉ bí danh không đăng nhập được vào hộp thư gốc
    const wrong = await rejection(svc.verify('alice@corp.vn', code));
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).not.toBe(undefined);
    await expect(svc.verify('alice+x@corp.vn', code)).resolves.toBe('alice+x@corp.vn');
  });

  it('hai địa chỉ +nhãn ở tên miền ngoài Gmail có ô mã và trần gửi riêng; Gmail vẫn dùng chung ô mã giữa các biến thể', async () => {
    const { svc, sent } = makeService();
    await svc.request('alice@corp.vn', 'ip1');
    await svc.request('alice+x@corp.vn', 'ip1'); // không đụng cooldown của alice@
    expect(sent.map((m) => m.to)).toEqual(['alice@corp.vn', 'alice+x@corp.vn']);
    const g = makeService();
    await g.svc.request('a.b@gmail.com', 'ip2');
    const r = await rejection(g.svc.request('ab+shop@gmail.com', 'ip2'));
    expect(r.status).toBe(429); // cùng một hộp thư Gmail: chung cooldown
  });
});

describe('EmailOtpService.verify', () => {
  it('mã đúng → trả email chuẩn hoá; dùng lại mã (replay) → 400 EMAIL_OTP_EXPIRED', async () => {
    const { svc, lastCode } = makeService();
    await svc.request('A@x.com', 'ip1');
    const code = lastCode();
    await expect(svc.verify(' a@X.com', code)).resolves.toBe('a@x.com');
    const replay = await rejection(svc.verify('a@x.com', code));
    expect(replay.status).toBe(400);
    expect(replay.body.code).toBe('EMAIL_OTP_EXPIRED');
  });

  it('hai lần xác minh đồng thời cùng mã: đúng một lần thắng', async () => {
    const { svc, lastCode } = makeService();
    await svc.request('a@x.com', 'ip1');
    const code = lastCode();
    const results = await Promise.allSettled([svc.verify('a@x.com', code), svc.verify('a@x.com', code)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('sai 4 lần báo số lần còn lại; sai lần thứ 5 huỷ mã (EMAIL_OTP_LOCKED); sau đó mã đúng cũng không dùng được', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { svc, lastCode } = makeService();
    await svc.request('a@x.com', 'ip1');
    const code = lastCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (const left of [4, 3, 2, 1]) {
      const r = await rejection(svc.verify('a@x.com', wrong));
      expect(r.body).toMatchObject({ code: 'EMAIL_OTP_WRONG', attemptsLeft: left });
      expect(String(r.body.message)).toContain(`${left} lần`);
    }
    const locked = await rejection(svc.verify('a@x.com', wrong));
    expect(locked.body.code).toBe('EMAIL_OTP_LOCKED');
    expect((await rejection(svc.verify('a@x.com', code))).body.code).toBe('EMAIL_OTP_EXPIRED');
    warn.mockRestore();
  });

  it('mã hết hạn sau 10 phút', async () => {
    const { svc, clock, lastCode } = makeService();
    await svc.request('a@x.com', 'ip1');
    clock.advance(10 * 60_000 + 1);
    expect((await rejection(svc.verify('a@x.com', lastCode()))).body.code).toBe('EMAIL_OTP_EXPIRED');
  });

  it('mã của hộp thư này không đăng nhập được hộp thư khác', async () => {
    const { svc, lastCode } = makeService();
    await svc.request('a@x.com', 'ip1');
    expect((await rejection(svc.verify('b@x.com', lastCode()))).body.code).toBe('EMAIL_OTP_EXPIRED');
  });

  it('Gmail: xin mã bằng a.b@gmail.com, nhập ở ab@gmail.com vẫn đúng (cùng hộp thư)', async () => {
    const { svc, lastCode } = makeService();
    await svc.request('a.b@gmail.com', 'ip1');
    await expect(svc.verify('ab@gmail.com', lastCode())).resolves.toBe('ab@gmail.com');
  });

  it('email sai định dạng → 400', async () => {
    await expect(makeService().svc.verify('x', '123456')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('kho lưu đúng định danh băm của hộp thư, không lưu email thô; ngày theo giờ Việt Nam', async () => {
    const store: EmailOtpStore = { start: jest.fn().mockResolvedValue({ ok: true, cooldownMs: 60_000 }), cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn().mockResolvedValue({ kind: 'ok' }) };
    const { svc } = makeService({ store });
    await svc.request('a@x.com', 'ip1', new Date('2026-11-28T18:30:00Z'));
    const arg = (store.start as jest.Mock).mock.calls[0][0];
    expect(arg.id).toBe(emailIdentityHash('a@x.com'));
    expect(JSON.stringify(arg)).not.toContain('a@x.com');
    expect(arg.day).toBe('2026-11-29');
    // Kho chỉ giữ băm của cookie trình duyệt, không giữ giá trị cookie.
    expect(arg.binding).toBe(emailOtpBindingHash(OWNER_BROWSER));
    expect(JSON.stringify(arg)).not.toContain(OWNER_BROWSER);
  });
});

describe('EmailOtpService — mã gắn với trình duyệt đã xin mã (W80-01, chống khoá hộp thư bằng cách cố nhập sai)', () => {
  const wrongOf = (code: string) => (code === '000000' ? '111111' : '000000');

  it('kẻ không có cookie của trình duyệt đã xin mã: nhập sai bao nhiêu lần cũng bị từ chối mà không tính; chủ hộp thư vẫn dùng được mã', async () => {
    const { svc, browser, lastCode } = makeService();
    await svc.request('victim@x.com', 'ip-owner');
    const code = lastCode();
    // Cookie thiếu/sai dạng: từ chối ngay. Cookie đúng dạng nhưng chưa xin mã: ô mã của trình duyệt đó trống (mã của chủ nằm ở ô khác).
    for (const [b, expected] of [[ATTACKER_BROWSER, 'EMAIL_OTP_EXPIRED'], [undefined, 'EMAIL_OTP_OTHER_BROWSER'], ['', 'EMAIL_OTP_OTHER_BROWSER'], ['cookie-gia', 'EMAIL_OTP_OTHER_BROWSER']] as const) {
      for (let i = 0; i < 2 * EMAIL_OTP_WRONG_PER_HOUR; i++) {
        const r = await rejection(browser(b).verify('victim@x.com', wrongOf(code)));
        expect(r.status).toBe(400);
        expect(r.body.code).toBe(expected);
      }
    }
    // Mã đúng gõ từ trình duyệt khác cũng không được thử: không có đường dò mã nào không bị đếm.
    expect((await rejection(browser(ATTACKER_BROWSER).verify('victim@x.com', code))).body.code).toBe('EMAIL_OTP_EXPIRED');
    // Không lần nào ở trên trừ lượt của mã: chủ hộp thư sai một lần vẫn còn đủ 4 lần.
    expect((await rejection(svc.verify('victim@x.com', wrongOf(code)))).body).toMatchObject({ code: 'EMAIL_OTP_WRONG', attemptsLeft: EMAIL_OTP_MAX_WRONG - 1 });
    await expect(svc.verify('victim@x.com', code)).resolves.toBe('victim@x.com');
  });

  it(`kẻ tự xin mã rồi nhập sai ${EMAIL_OTP_WRONG_PER_HOUR} lần (qua 2 mã): chỉ trình duyệt của kẻ đó bị chặn xin mã mới; chủ hộp thư vẫn xin được mã và đăng nhập`, async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { svc, browser, clock, lastCode } = makeService();
    const attacker = browser(ATTACKER_BROWSER);
    for (let k = 0; k < EMAIL_OTP_WRONG_PER_HOUR / EMAIL_OTP_MAX_WRONG; k++) {
      await attacker.request('victim@x.com', 'ip-attacker');
      const wrong = wrongOf(lastCode());
      for (let i = 0; i < EMAIL_OTP_MAX_WRONG; i++) await rejection(attacker.verify('victim@x.com', wrong));
      clock.advance(61_000);
    }
    clock.advance(EMAIL_OTP_COOLDOWN_LONG_MS);
    expect((await rejection(attacker.request('victim@x.com', 'ip-attacker'))).body.code).toBe('EMAIL_OTP_RATE_LIMITED');
    await expect(svc.request('victim@x.com', 'ip-owner')).resolves.toBeTruthy();
    await expect(svc.verify('victim@x.com', lastCode())).resolves.toBe('victim@x.com');
    warn.mockRestore();
  });

  it(`chủ hộp thư nhập sai ${EMAIL_OTP_WRONG_PER_HOUR} lần trên chính trình duyệt của mình (qua nhiều mã) thì vẫn bị chặn xin mã mới tới hết giờ`, async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { svc, clock, lastCode } = makeService();
    for (let k = 0; k < EMAIL_OTP_WRONG_PER_HOUR / EMAIL_OTP_MAX_WRONG; k++) {
      await svc.request('a@x.com', 'ip1');
      const wrong = wrongOf(lastCode());
      for (let i = 0; i < EMAIL_OTP_MAX_WRONG; i++) await rejection(svc.verify('a@x.com', wrong));
      clock.advance(61_000);
    }
    clock.advance(EMAIL_OTP_COOLDOWN_LONG_MS);
    const r = await rejection(svc.request('a@x.com', 'ip2'));
    expect(r.body.code).toBe('EMAIL_OTP_RATE_LIMITED');
    clock.advance(EMAIL_OTP_HOUR_MS);
    await expect(svc.request('a@x.com', 'ip2')).resolves.toBeTruthy();
    warn.mockRestore();
  });

  it('trang cũ không gửi cookie (hay mã cấp trước bản cập nhật): một câu rõ ràng mời bấm "Gửi lại mã"; mã mới xin lại thì dùng được', async () => {
    const { svc, browser, clock, lastCode } = makeService();
    await svc.request('a@x.com', 'ip1');
    const r = await rejection(browser(undefined).verify('a@x.com', lastCode()));
    expect(r.body.code).toBe('EMAIL_OTP_OTHER_BROWSER');
    expect(String(r.body.message)).toContain('Gửi lại mã');
    expect(r.body.attemptsLeft).toBeUndefined();
    clock.advance(61_000);
    await svc.request('a@x.com', 'ip1');
    await expect(svc.verify('a@x.com', lastCode())).resolves.toBe('a@x.com');
  });

  it(`chống dò mã khi kẻ đổi cookie liên tục: sau ${EMAIL_OTP_MAILBOX_WRONG_PER_HOUR} lần sai trong giờ ở một hộp thư, mỗi mã mới chỉ còn 1 lần thử; chủ hộp thư gõ đúng mã vẫn vào`, async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { svc, browser, clock, lastCode } = makeService();
    let guesses = 0;
    const freshAttacker = () => browser(newEmailOtpBinding());
    for (let k = 0; k < 2; k++) {
      const a = freshAttacker();
      await a.request('victim@x.com', 'ip-attacker');
      const wrong = wrongOf(lastCode());
      for (let i = 0; i < EMAIL_OTP_MAX_WRONG; i++) {
        await rejection(a.verify('victim@x.com', wrong));
        guesses++;
      }
      clock.advance(EMAIL_OTP_COOLDOWN_LONG_MS);
    }
    expect(guesses).toBe(EMAIL_OTP_MAILBOX_WRONG_PER_HOUR);
    const a3 = freshAttacker();
    await a3.request('victim@x.com', 'ip-attacker');
    const burnt = await rejection(a3.verify('victim@x.com', wrongOf(lastCode())));
    expect(burnt.body.code).toBe('EMAIL_OTP_LOCKED');
    clock.advance(EMAIL_OTP_COOLDOWN_LONG_MS);
    await svc.request('victim@x.com', 'ip-owner');
    const own = lastCode();
    expect((await rejection(svc.verify('victim@x.com', wrongOf(own)))).body.code).toBe('EMAIL_OTP_LOCKED');
    clock.advance(EMAIL_OTP_COOLDOWN_LONG_MS);
    await svc.request('victim@x.com', 'ip-owner');
    await expect(svc.verify('victim@x.com', lastCode())).resolves.toBe('victim@x.com');
    warn.mockRestore();
  });

  it('số lần còn lại tính cả trần chung của hộp thư: hộp thư đã có 8 lần sai trong giờ thì mã mới của chủ báo còn 2 lần, rồi 1, rồi huỷ', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { svc, browser, clock, lastCode } = makeService();
    for (const tries of [EMAIL_OTP_MAX_WRONG, 3]) {
      const a = browser(newEmailOtpBinding());
      await a.request('victim@x.com', 'ip-attacker');
      for (let i = 0; i < tries; i++) await rejection(a.verify('victim@x.com', wrongOf(lastCode())));
      clock.advance(61_000);
    }
    await svc.request('victim@x.com', 'ip-owner');
    const own = wrongOf(lastCode());
    const first = await rejection(svc.verify('victim@x.com', own));
    const second = await rejection(svc.verify('victim@x.com', own));
    const third = await rejection(svc.verify('victim@x.com', own));
    expect([first.body.attemptsLeft, second.body.attemptsLeft, third.body.code]).toEqual([2, 1, 'EMAIL_OTP_LOCKED']);
    warn.mockRestore();
  });

  it('cookie trình duyệt sai định dạng lúc xin mã → không cất mã, không gửi thư (máy chủ luôn tự cấp cookie hợp lệ)', async () => {
    const { browser, sent } = makeService();
    const r = await rejection(browser('x').request('a@x.com', 'ip1'));
    expect(r.status).toBe(400);
    expect(sent).toHaveLength(0);
  });
});

describe('EmailOtpService — mã của trình duyệt đang chờ không bị trình duyệt khác thay hay chặn (w556g)', () => {
  it('kẻ biết email xin mã sau chủ hộp thư: mã của chủ vẫn còn dùng được, mã của kẻ đó chỉ dùng được ở trình duyệt của kẻ đó', async () => {
    const { svc, browser, sent } = makeService();
    await svc.request('victim@x.com', 'ip-owner');
    const ownerCode = sent[0]!.code;
    await browser(ATTACKER_BROWSER).request('victim@x.com', 'ip-attacker');
    const attackerCode = sent[1]!.code;
    expect(sent).toHaveLength(2);
    if (attackerCode !== ownerCode) {
      expect((await rejection(browser(ATTACKER_BROWSER).verify('victim@x.com', ownerCode))).body.code).toBe('EMAIL_OTP_WRONG');
    }
    await expect(svc.verify('victim@x.com', ownerCode)).resolves.toBe('victim@x.com');
    await expect(browser(ATTACKER_BROWSER).verify('victim@x.com', attackerCode)).resolves.toBe('victim@x.com');
  });

  it('kẻ xin mã trước chủ hộp thư: chủ vẫn xin được ngay (chờ gửi lại tính theo trình duyệt) và đăng nhập bằng mã của mình', async () => {
    const { svc, browser, sent } = makeService();
    await browser(ATTACKER_BROWSER).request('victim@x.com', 'ip-attacker');
    await expect(svc.request('victim@x.com', 'ip-owner')).resolves.toBeTruthy();
    await expect(svc.verify('victim@x.com', sent[1]!.code)).resolves.toBe('victim@x.com');
  });

  it('chờ gửi lại tính theo trình duyệt: cùng trình duyệt vẫn 429 EMAIL_OTP_COOLDOWN, trình duyệt khác không bị chặn', async () => {
    const { svc, browser } = makeService();
    await svc.request('victim@x.com', 'ip-owner');
    expect((await rejection(svc.request('victim@x.com', 'ip-owner'))).body.code).toBe('EMAIL_OTP_COOLDOWN');
    await expect(browser(ATTACKER_BROWSER).request('victim@x.com', 'ip-attacker')).resolves.toBeTruthy();
    expect((await rejection(browser(ATTACKER_BROWSER).request('victim@x.com', 'ip-attacker'))).body.code).toBe('EMAIL_OTP_COOLDOWN');
  });

  it('cookie mới liên tục không bơm thư được: sau vài thư đầu, hộp thư có giãn cách chung mọi trình duyệt (không để kẻ lạ nhồi 10 thư cùng lúc)', async () => {
    const { browser, mailer } = makeService();
    for (let i = 0; i < 3; i++) await browser(newEmailOtpBinding()).request('victim@x.com', `ip-${i}`);
    const burst = await rejection(browser(newEmailOtpBinding()).request('victim@x.com', 'ip-3'));
    expect(burst.body.code).toBe('EMAIL_OTP_COOLDOWN');
    expect(mailer.send).toHaveBeenCalledTimes(3);
  });

  it('thư của kẻ lạ (cookie khác) không làm mất mã đang chờ của chủ hộp thư, và các thư liên tiếp bị giãn cách chung', async () => {
    const { svc, browser, sent, mailer, clock } = makeService();
    await svc.request('victim@x.com', 'ip-owner');
    const ownerCode = sent[0]!.code;
    clock.advance(1000);
    await browser(newEmailOtpBinding()).request('victim@x.com', 'ip-1');
    await browser(newEmailOtpBinding()).request('victim@x.com', 'ip-2');
    const over = await rejection(browser(newEmailOtpBinding()).request('victim@x.com', 'ip-3'));
    expect(over.body.code).toBe('EMAIL_OTP_COOLDOWN');
    expect(mailer.send).toHaveBeenCalledTimes(3);
    await expect(svc.verify('victim@x.com', ownerCode)).resolves.toBe('victim@x.com');
  });

  it('gửi thư hỏng ở một trình duyệt chỉ huỷ mã và thời gian chờ của trình duyệt đó, không đụng mã đang chờ của trình duyệt khác', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const store = new MemoryEmailOtpStore();
    const owner = makeService({ store });
    await owner.svc.request('victim@x.com', 'ip-owner');
    const ownerCode = owner.lastCode();
    const failing = makeService({ store, sendFails: true });
    expect((await rejection(failing.browser(ATTACKER_BROWSER).request('victim@x.com', 'ip-attacker'))).body.code).toBe('EMAIL_SEND_FAILED');
    await expect(owner.svc.verify('victim@x.com', ownerCode)).resolves.toBe('victim@x.com');
    warn.mockRestore();
  });
});

describe('EmailOtpService.request — Cloudflare Turnstile', () => {
  it('máy chủ không bật Turnstile (off) hoặc không có bộ kiểm: gửi như cũ, không cần token', async () => {
    const off = makeService({ turnstile: { kind: 'off' } });
    await expect(off.svc.request('a@x.com', 'ip1')).resolves.toBeTruthy();
    expect(off.sent).toHaveLength(1);
    const none = makeService();
    await expect(none.svc.request('a@x.com', 'ip1')).resolves.toBeTruthy();
  });

  it('token hợp lệ: gửi mã; bộ kiểm nhận đúng token và IP thật của khách', async () => {
    const { svc, sent, turnstile } = makeService({ turnstile: { kind: 'ok' } });
    await svc.request('a@x.com', 'ip-key', new Date(), { token: 'tok-1', remoteIp: '203.0.113.7' });
    expect(sent).toHaveLength(1);
    expect(turnstile!.verify).toHaveBeenCalledWith('tok-1', '203.0.113.7');
  });

  it('thiếu token → 400 CAPTCHA_REQUIRED; không gửi thư, không tiêu lượt: khách thật gửi lại ngay được', async () => {
    let outcome: TurnstileOutcome = { kind: 'missing' };
    const { svc, mailer, sent } = makeService({ turnstile: () => outcome });
    const r = await rejection(svc.request('a@x.com', 'ip1'));
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('CAPTCHA_REQUIRED');
    expect(String(r.body.message)).toContain('tải lại trang');
    expect(mailer.send).not.toHaveBeenCalled();
    outcome = { kind: 'ok' };
    await expect(svc.request('a@x.com', 'ip1', new Date(), { token: 't' })).resolves.toMatchObject({ resendAfterSec: 60 });
    expect(sent).toHaveLength(1);
  });

  it('token sai/hết hạn/dùng lại → 400 CAPTCHA_FAILED; không gửi thư, không đặt thời gian chờ cho hộp thư', async () => {
    let outcome: TurnstileOutcome = { kind: 'rejected', codes: ['timeout-or-duplicate'] };
    const { svc, mailer } = makeService({ turnstile: () => outcome });
    for (let i = 0; i < EMAIL_OTP_HOURLY_PER_EMAIL + 2; i++) {
      const r = await rejection(svc.request('victim@x.com', 'ip-bot', new Date(), { token: 'forged' }));
      expect(r.body.code).toBe('CAPTCHA_FAILED');
    }
    expect(mailer.send).not.toHaveBeenCalled();
    outcome = { kind: 'ok' };
    await expect(svc.request('victim@x.com', 'ip-owner', new Date(), { token: 'good' })).resolves.toBeTruthy();
  });

  it('Cloudflare không trả lời: vẫn gửi mã (trần cũ còn giữ), ghi lỗi vận hành tối đa một dòng mỗi phút', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { svc, sent } = makeService({ turnstile: { kind: 'unreachable', detail: 'quá 5 giây không trả lời' } });
    const t0 = Date.parse('2026-11-30T15:00:00Z');
    await svc.request('a@x.com', 'ip1', new Date(t0), { token: 't' });
    await svc.request('b@x.com', 'ip1', new Date(t0 + 30_000), { token: 't' });
    await svc.request('c@x.com', 'ip1', new Date(t0 + 61_000), { token: 't' });
    expect(sent).toHaveLength(3);
    expect(error).toHaveBeenCalledTimes(2);
    expect(String(error.mock.calls[0]![0])).toContain('Turnstile');
    error.mockRestore();
  });

  it('email sai định dạng báo trước, không gọi Cloudflare', async () => {
    const { svc, turnstile } = makeService({ turnstile: { kind: 'ok' } });
    expect((await rejection(svc.request('not-an-email', 'ip1'))).body.code).toBe('EMAIL_INVALID');
    expect(turnstile!.verify).not.toHaveBeenCalled();
  });
});
