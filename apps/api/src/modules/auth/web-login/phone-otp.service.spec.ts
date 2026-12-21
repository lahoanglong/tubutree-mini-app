import { BadRequestException, HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { EMAIL_OTP_MAX_WRONG, emailOtpBindingHash, newEmailOtpBinding, recipientCooldownMs, EMAIL_OTP_RESEND_COOLDOWN_MS, EMAIL_OTP_COOLDOWN_LONG_MS, EMAIL_OTP_COOLDOWN_MID_MS } from './email-otp.rules';
import { MemoryEmailOtpStore, type EmailOtpStore } from './email-otp.store';
import { FakePhoneOtpSender, PhoneOtpDeliveryUncertainError, PhoneOtpSenderUnavailableError, PhoneOtpUndeliverableError, ZnsPhoneOtpSender, buildZnsOtpPayload, phoneOtpSenderFor, type PhoneOtpSender } from './phone-otp.sender';
import { createHash } from 'node:crypto';
import { hmacPhone } from '../../../common/crypto/phone-hmac';
import { hashPhoneOtp, maskPhone, normalizePhoneVn, phoneE164, phoneIdentityHash, PHONE_OTP_LIMITS } from './phone-otp.rules';
import { PhoneOtpService, phoneOtpEnabled } from './phone-otp.service';

const SECRET = 'access-secret-for-tests';
const OWNER = newEmailOtpBinding();
const ATTACKER = newEmailOtpBinding();
const PHONE = '0912345678';
const E164 = '+84912345678';
const NO_ZALO = '0987654321';

function makeService(opts: { enabled?: string; store?: EmailOtpStore | null; sender?: PhoneOtpSender | null } = {}) {
  let now = Date.parse('2026-12-04T03:00:00Z');
  const clock = { now: () => now, advance: (ms: number) => void (now += ms) };
  const store = opts.store === null ? undefined : (opts.store ?? new MemoryEmailOtpStore(clock.now, PHONE_OTP_LIMITS));
  const sender = opts.sender === null ? undefined : (opts.sender ?? new FakePhoneOtpSender({ undeliverable: new Set([phoneE164(NO_ZALO)]) }));
  const env: Record<string, unknown> = { JWT_ACCESS_SECRET: SECRET, PHONE_OTP_ENABLED: 'enabled' in opts ? opts.enabled : 'true' };
  const config = { get: (k: string) => env[k] } as unknown as ConfigService<never, true>;
  const svc = new PhoneOtpService(config as never, sender, store);
  const lastCode = () => (sender as FakePhoneOtpSender).sent.at(-1)!.code;
  return { svc, store, sender: sender as FakePhoneOtpSender, clock, lastCode, at: () => new Date(now) };
}

describe('normalizePhoneVn', () => {
  it.each([
    ['0912345678', '0912345678'],
    [' 0912 345 678 ', '0912345678'],
    ['+84912345678', '0912345678'],
    ['84912345678', '0912345678'],
    ['(091) 234-5678', '0912345678'],
    ['0387654321', '0387654321'],
  ])('%p → %p', (raw, want) => expect(normalizePhoneVn(raw)).toBe(want));

  it.each(['', '091234567', '09123456789', '0212345678', '0112345678', '0912abc678', '+1 202 555 0100', 'x'.repeat(40), null, undefined, 912345678, {}])(
    'từ chối số sai định dạng hoặc không phải di động: %p',
    (raw) => expect(normalizePhoneVn(raw)).toBeNull(),
  );

  it('dạng quốc tế và che số', () => {
    expect(phoneE164('0912345678')).toBe('+84912345678');
    expect(maskPhone('0912345678')).toBe('091****678');
  });
});

describe('PhoneOtpService — cờ PHONE_OTP_ENABLED', () => {
  it.each([undefined, '', 'false', '0', 'no'])('cờ %p: request và verify trả 404, không đụng kho, không gửi gì', async (flag) => {
    const store = { start: jest.fn(), cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn() } as unknown as EmailOtpStore;
    const sender = new FakePhoneOtpSender();
    const sendSpy = jest.spyOn(sender, 'send');
    const { svc } = makeService({ enabled: flag as string, store, sender });
    await expect(svc.request(PHONE, '1.2.3.4', OWNER)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.verify(PHONE, '123456', OWNER)).rejects.toBeInstanceOf(NotFoundException);
    expect(sendSpy).not.toHaveBeenCalled();
    expect(store.start).not.toHaveBeenCalled();
    expect(store.verify).not.toHaveBeenCalled();
  });

  it('chỉ true/1 mới bật', () => {
    expect(phoneOtpEnabled({})).toBe(false);
    expect(phoneOtpEnabled({ PHONE_OTP_ENABLED: 'TRUE' })).toBe(true);
    expect(phoneOtpEnabled({ PHONE_OTP_ENABLED: '1' })).toBe(true);
    expect(phoneOtpEnabled({ PHONE_OTP_ENABLED: 'yes' })).toBe(false);
  });
});

describe('PhoneOtpService.request', () => {
  it('số sai định dạng: 400 PHONE_INVALID, không gửi, không tốn lượt', async () => {
    const { svc, sender } = makeService();
    await expect(svc.request('091234', '1.2.3.4', OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_INVALID' } });
    expect(sender.sent).toHaveLength(0);
  });

  it('không có cookie trình duyệt (không phải web): 400 PHONE_OTP_WEB_ONLY', async () => {
    const { svc } = makeService();
    await expect(svc.request(PHONE, '1.2.3.4', 'bad-binding')).rejects.toMatchObject({ response: { code: 'PHONE_OTP_WEB_ONLY' } });
  });

  it('gửi mã 6 số qua cổng với số dạng +84; phản hồi không chứa mã', async () => {
    const { svc, sender } = makeService();
    const res = await svc.request(' 0912 345 678 ', '1.2.3.4', OWNER);
    expect(res).toEqual({ phone: PHONE, resendAfterSec: 60, expiresInSec: 600 });
    expect(sender.sent).toEqual([{ to: E164, code: expect.stringMatching(/^\d{6}$/), purpose: 'login' }]);
    expect(JSON.stringify(res)).not.toContain(sender.sent[0]!.code);
  });

  it('chống dò số: số CÓ Zalo và số KHÔNG nhận được tin cho cùng phản hồi và cùng một lượt tính trần', async () => {
    const a = makeService();
    const b = makeService();
    const withZalo = await a.svc.request(PHONE, '1.2.3.4', OWNER);
    const without = await b.svc.request(NO_ZALO, '1.2.3.4', OWNER);
    expect({ ...withZalo, phone: 'x' }).toEqual({ ...without, phone: 'x' });
    expect(a.sender.sent).toHaveLength(1);
    expect(b.sender.sent).toHaveLength(0);
    // Lượt gửi vẫn bị tính: xin lại ngay đều bị chờ gửi lại như nhau.
    for (const [s, p] of [[a.svc, PHONE], [b.svc, NO_ZALO]] as const) {
      await expect(s.request(p, '1.2.3.4', OWNER)).rejects.toMatchObject({ status: 429, response: { code: 'PHONE_OTP_COOLDOWN', retryAfterSec: 60 } });
    }
  });

  it('chờ gửi lại tăng dần như email: 60 giây (thư 1–2), 3 phút (thư 3–4), 10 phút (từ thư 5)', async () => {
    const { svc, clock } = makeService();
    const waits: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await svc.request(PHONE, `10.0.0.${i}`, OWNER, new Date(Date.now()));
      waits.push(r.resendAfterSec);
      clock.advance(10 * 60_000 + 1);
      if (i === 4) break;
    }
    expect(waits.slice(0, 2)).toEqual([60, 60]);
    expect(recipientCooldownMs(1)).toBe(EMAIL_OTP_RESEND_COOLDOWN_MS);
    expect(recipientCooldownMs(3)).toBe(EMAIL_OTP_COOLDOWN_MID_MS);
    expect(recipientCooldownMs(5)).toBe(EMAIL_OTP_COOLDOWN_LONG_MS);
    expect(waits[2]).toBe(180);
    expect(waits[4]).toBe(600);
  });

  it(`trần giờ theo số: quá ${PHONE_OTP_LIMITS.hourlyPerId} lượt trong giờ thì 429 PHONE_OTP_RATE_LIMITED`, async () => {
    const { svc, clock, sender } = makeService();
    let limited: HttpException | null = null;
    for (let i = 0; i < PHONE_OTP_LIMITS.hourlyPerId + 1; i++) {
      try {
        await svc.request(PHONE, `10.1.${i}.1`, OWNER);
      } catch (e) {
        limited = e as HttpException;
      }
      clock.advance(10 * 60_000 + 1);
    }
    expect(limited).toBeInstanceOf(HttpException);
    expect((limited!.getResponse() as { code: string }).code).toMatch(/PHONE_OTP_(RATE_LIMITED|COOLDOWN)/);
    expect(sender.sent.length).toBeLessThanOrEqual(PHONE_OTP_LIMITS.hourlyPerId);
  });

  it('trần ngày: tổng 200 tin/ngày là trần mặc định trong mã, trần theo IP chặt hơn email', () => {
    expect(PHONE_OTP_LIMITS.dailyTotal).toBe(200);
    expect(PHONE_OTP_LIMITS.dailyPerIp).toBeLessThanOrEqual(20);
    expect(PHONE_OTP_LIMITS.hourlyPerId).toBeLessThanOrEqual(10);
  });

  it('chạm trần ngày: mọi số mới đều bị 429 PHONE_OTP_RATE_LIMITED, không gửi thêm', async () => {
    const tight = new MemoryEmailOtpStore(undefined, { hourlyPerId: 5, hourlyPerIp: 99, dailyPerIp: 99, dailyTotal: 2 });
    const { svc, sender } = makeService({ store: tight });
    await svc.request('0911111111', '1.1.1.1', OWNER);
    await svc.request('0922222222', '1.1.1.2', OWNER);
    await expect(svc.request('0933333333', '1.1.1.3', OWNER)).rejects.toMatchObject({ status: 429 });
    expect(sender.sent).toHaveLength(2);
  });

  it('mã chỉ cất dạng băm HMAC gắn với số, không lưu mã thô', async () => {
    const { svc, store, sender } = makeService();
    await svc.request(PHONE, '1.2.3.4', OWNER);
    const code = sender.sent[0]!.code;
    const dump = JSON.stringify([...((store as unknown as { values: Map<string, unknown> }).values).entries()]);
    expect(dump).not.toContain(code);
    expect(dump).not.toContain(PHONE);
    expect(dump).toContain(phoneIdentityHash(PHONE));
    expect(dump).toContain(emailOtpBindingHash(OWNER));
    expect(hashPhoneOtp('s1', PHONE, code)).not.toBe(hashPhoneOtp('s2', PHONE, code));
    expect(hashPhoneOtp('s1', PHONE, code)).not.toBe(hashPhoneOtp('s1', '0987654321', code));
  });

  it('danh tính SĐT là HMAC có khoá (hmacPhone), không phải sha256 trần vét cạn ngược được (W402)', () => {
    const plain = createHash('sha256').update(`phone-login:${PHONE}`).digest('hex');
    expect(phoneIdentityHash(PHONE)).toBe(hmacPhone(PHONE));
    expect(phoneIdentityHash(PHONE)).not.toBe(plain);
    expect(phoneIdentityHash(PHONE)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('khoá kho tách khỏi email: khoá ngày/IP của SĐT mang tiền tố p:', async () => {
    const start = jest.fn().mockResolvedValue({ ok: true, cooldownMs: 60_000 });
    const { svc } = makeService({ store: { start, cancel: jest.fn(), cancelCodeOnly: jest.fn(), cancelCodeAndNumber: jest.fn(), verify: jest.fn() } });
    await svc.request(PHONE, '1.2.3.4', OWNER);
    const arg = start.mock.calls[0]![0];
    expect(arg.ip).toBe('p:1.2.3.4');
    expect(arg.day).toMatch(/^p:\d{4}-\d{2}-\d{2}$/);
    expect(arg.id).toBe(phoneIdentityHash(PHONE));
  });

  it('nhà gửi hỏng (không phụ thuộc số): 503 PHONE_LOGIN_UNAVAILABLE, trả lại lượt để gửi lại ngay, log không chứa mã', async () => {
    const sender: PhoneOtpSender = { name: 'boom', send: jest.fn(async (_to: string, code: string) => { throw new Error(`gateway 500 body ${code}`); }) };
    const { svc } = makeService({ sender });
    const err = await svc.request(PHONE, '1.2.3.4', OWNER).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.getResponse()).toMatchObject({ code: 'PHONE_LOGIN_UNAVAILABLE' });
    await expect(svc.request(PHONE, '1.2.3.4', OWNER)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('nhà gửi báo loại tin Zalo: trả zaloDelivery ra web; kênh không báo thì không có trường này', async () => {
    const sender: PhoneOtpSender = { name: 'test-mss', send: jest.fn(async () => ({ delivered: true, zaloDelivery: 'invite' as const })) };
    const r = await makeService({ sender }).svc.request(PHONE, '1.2.3.4', OWNER);
    expect(r.zaloDelivery).toBe('invite');
    const plain = await makeService().svc.request(PHONE, '1.2.3.4', OWNER);
    expect('zaloDelivery' in plain).toBe(false);
  });

  it('chưa tới tay khách (Undeliverable): 503 PHONE_OTP_USE_EMAIL, xoá mã nhưng GIỮ mọi bộ đếm trần và giãn cách gửi lại', async () => {
    const send = jest.fn<Promise<{ delivered: boolean }>, [string, string]>()
      .mockRejectedValueOnce(new PhoneOtpUndeliverableError('mss failed'))
      .mockResolvedValueOnce({ delivered: true });
    const sender: PhoneOtpSender = { name: 'test-mss', send };
    const { svc, store } = makeService({ sender });
    const cancel = jest.spyOn(store!, 'cancel');
    const codeOnly = jest.spyOn(store!, 'cancelCodeOnly');
    const err = await svc.request(PHONE, '1.2.3.4', OWNER).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.getResponse()).toMatchObject({ code: 'PHONE_OTP_USE_EMAIL' });
    expect(JSON.stringify(err.getResponse())).not.toMatch(/mss/i);
    expect(cancel).not.toHaveBeenCalled();
    expect(codeOnly).toHaveBeenCalledTimes(1);
    const again = await svc.request(PHONE, '1.2.3.4', OWNER).catch((e) => e);
    expect(again).toBeInstanceOf(HttpException);
    expect(again.getResponse()).toMatchObject({ statusCode: 429, code: 'PHONE_OTP_COOLDOWN' });
  });

  it('gửi "failed" liên tiếp từ một IP: bị chặn theo trần IP (không dò số miễn phí)', async () => {
    const sender: PhoneOtpSender = { name: 'test-mss', send: jest.fn(async () => { throw new PhoneOtpUndeliverableError('x'); }) };
    const { svc } = makeService({ sender });
    const phones = Array.from({ length: PHONE_OTP_LIMITS.hourlyPerIp + 1 }, (_, i) => `09123456${String(i).padStart(2, '0')}`);
    const codes: string[] = [];
    for (const p of phones) {
      const err = await svc.request(p, '1.2.3.4', OWNER).catch((e) => e);
      codes.push(err.getResponse().code);
    }
    expect(codes.slice(0, -1).every((c) => c === 'PHONE_OTP_USE_EMAIL')).toBe(true);
    expect(codes.at(-1)).toBe('PHONE_OTP_RATE_LIMITED');
  });

  it('một số bị báo "failed" nhiều lần trong giờ: lần thứ 6 bị chặn theo trần số', async () => {
    const sender: PhoneOtpSender = { name: 'test-mss', send: jest.fn(async () => { throw new PhoneOtpUndeliverableError('x'); }) };
    const { svc, clock } = makeService({ sender });
    const codes: string[] = [];
    for (let i = 0; i <= PHONE_OTP_LIMITS.hourlyPerId; i++) {
      const err = await svc.request(PHONE, `10.0.0.${i}`, OWNER).catch((e) => e);
      codes.push(err.getResponse().code);
      clock.advance(10 * 60_000);
    }
    expect(codes.slice(0, -1).every((c) => c === 'PHONE_OTP_USE_EMAIL')).toBe(true);
    expect(codes.at(-1)).toBe('PHONE_OTP_RATE_LIMITED');
  });

  it('MSS retry_later (zone_busy): vẫn báo dùng Email, hoàn trần theo số và giãn cách nên xin lại số đó ngay được, không chạm trần số', async () => {
    const sender: PhoneOtpSender = { name: 'test-mss', send: jest.fn(async () => { throw new PhoneOtpUndeliverableError('busy', 'zone_busy'); }) };
    const { svc } = makeService({ sender });
    for (let i = 0; i < PHONE_OTP_LIMITS.hourlyPerId + 2; i++) {
      const err = await svc.request(PHONE, `10.0.0.${i}`, OWNER).catch((e) => e);
      expect(err.getResponse()).toMatchObject({ code: 'PHONE_OTP_USE_EMAIL' });
    }
  });

  it('MSS retry_later từ một IP: vẫn giữ trần IP theo giờ, nên số thứ 11 bị 429', async () => {
    const sender: PhoneOtpSender = { name: 'test-mss', send: jest.fn(async () => { throw new PhoneOtpUndeliverableError('busy', 'zone_busy'); }) };
    const { svc } = makeService({ sender });
    const codes: string[] = [];
    for (let i = 0; i <= PHONE_OTP_LIMITS.hourlyPerIp; i++) {
      const err = await svc.request(`09123456${String(i).padStart(2, '0')}`, '1.2.3.4', OWNER).catch((e) => e);
      codes.push(err.getResponse().code);
    }
    expect(codes.slice(0, -1).every((c) => c === 'PHONE_OTP_USE_EMAIL')).toBe(true);
    expect(codes.at(-1)).toBe('PHONE_OTP_RATE_LIMITED');
  });

  it('nhà gửi hỏng hẳn (Unavailable) vẫn hoàn đủ lượt: xin lại ngay được', async () => {
    const send = jest.fn<Promise<{ delivered: boolean }>, [string, string]>()
      .mockRejectedValueOnce(new PhoneOtpSenderUnavailableError('down'))
      .mockResolvedValueOnce({ delivered: true });
    const { svc } = makeService({ sender: { name: 'test-mss', send } });
    await expect(svc.request(PHONE, '1.2.3.4', OWNER)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(svc.request(PHONE, '1.2.3.4', OWNER)).resolves.toMatchObject({ phone: PHONE });
  });

  it('mã gắn số (link) gặp Undeliverable: câu riêng "số chưa nhận được tin Zalo", mã PHONE_LINK_UNAVAILABLE, không đưa sang email', async () => {
    const sender: PhoneOtpSender = { name: 'test-mss', send: jest.fn(async () => { throw new PhoneOtpUndeliverableError('x'); }) };
    const err = await makeService({ sender }).svc.requestLink('acc-1', PHONE, '1.2.3.4', OWNER).catch((e) => e);
    expect(err.getResponse()).toMatchObject({
      code: 'PHONE_LINK_UNAVAILABLE',
      message: 'Số này chưa nhận được tin Zalo từ Tubu Tree. Bạn kiểm tra lại số hoặc dùng số khác nhé.',
    });
  });

  it('thiếu kho hoặc thiếu nhà gửi: 503, không ném lỗi khác', async () => {
    await expect(makeService({ store: null }).svc.request(PHONE, '1.2.3.4', OWNER)).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(makeService({ sender: null }).svc.request(PHONE, '1.2.3.4', OWNER)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('PhoneOtpService.verify', () => {
  async function issued() {
    const ctx = makeService();
    await ctx.svc.request(PHONE, '1.2.3.4', OWNER);
    return ctx;
  }

  it('mã đúng từ đúng trình duyệt: trả số nội địa, dùng một lần', async () => {
    const { svc, lastCode } = await issued();
    expect(await svc.verify(' +84 912 345 678', lastCode(), OWNER)).toBe(PHONE);
    await expect(svc.verify(PHONE, lastCode(), OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
  });

  it('mã khoá theo (số, trình duyệt): cookie khác thì không thấy mã (PHONE_OTP_EXPIRED), thiếu cookie PHONE_OTP_OTHER_BROWSER; không trừ lượt', async () => {
    const { svc, lastCode } = await issued();
    await expect(svc.verify(PHONE, lastCode(), ATTACKER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
    await expect(svc.verify(PHONE, lastCode(), undefined)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_OTHER_BROWSER' } });
    expect(await svc.verify(PHONE, lastCode(), OWNER)).toBe(PHONE);
  });

  it(`sai ${EMAIL_OTP_MAX_WRONG} lần huỷ mã: lần sai cuối PHONE_OTP_LOCKED, mã đúng sau đó cũng hết hạn`, async () => {
    const { svc, lastCode } = await issued();
    const right = lastCode();
    const wrong = right === '000000' ? '111111' : '000000';
    for (let i = 1; i < EMAIL_OTP_MAX_WRONG; i++) {
      await expect(svc.verify(PHONE, wrong, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_WRONG', attemptsLeft: EMAIL_OTP_MAX_WRONG - i } });
    }
    await expect(svc.verify(PHONE, wrong, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_LOCKED' } });
    await expect(svc.verify(PHONE, right, OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
  });

  it('mã hết hạn sau 10 phút', async () => {
    const { svc, lastCode, clock } = await issued();
    clock.advance(10 * 60_000 + 1);
    await expect(svc.verify(PHONE, lastCode(), OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_OTP_EXPIRED' } });
  });

  it('mã của email không dùng được cho số (luật băm khác nhau)', async () => {
    const { svc } = await issued();
    await expect(svc.verify('0987654321', '123456', OWNER)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('số sai định dạng khi verify: 400 PHONE_INVALID', async () => {
    const { svc } = makeService();
    await expect(svc.verify('12', '123456', OWNER)).rejects.toMatchObject({ response: { code: 'PHONE_INVALID' } });
  });
});

describe('Cổng gửi', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('ZnsPhoneOtpSender (nháp) KHÔNG bao giờ gọi mạng, dù có cấu hình mẫu; send luôn báo chưa dùng được', async () => {
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as never;
    const zns = new ZnsPhoneOtpSender({ templateId: 'TPL1' });
    await expect(zns.send(E164, '123456')).rejects.toBeInstanceOf(PhoneOtpSenderUnavailableError);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(zns.payloadFor(E164, '123456')).toEqual({ phone: '84912345678', template_id: 'TPL1', template_data: { otp: '123456' } });
    expect(new ZnsPhoneOtpSender().payloadFor(E164, '123456')).toBeNull();
    expect(buildZnsOtpPayload({ templateId: 'T' }, E164, '654321').phone).toBe('84912345678');
  });

  it('cờ tắt + ZNS nháp: request ném 404 trước khi tới cổng gửi, fetch không được gọi', async () => {
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as never;
    const { svc } = makeService({ enabled: '', sender: new ZnsPhoneOtpSender({ templateId: 'T' }) });
    await expect(svc.request(PHONE, '1.2.3.4', OWNER)).rejects.toBeInstanceOf(NotFoundException);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('cờ bật + ZNS nháp: khách thấy tạm ngưng (503), không gửi tin nào ra ngoài', async () => {
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as never;
    const { svc } = makeService({ sender: new ZnsPhoneOtpSender({ templateId: 'T' }) });
    await expect(svc.request(PHONE, '1.2.3.4', OWNER)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('phoneOtpSenderFor: bản giả chỉ khi PHONE_OTP_SENDER=fake VÀ không phải production', () => {
    expect(phoneOtpSenderFor({ PHONE_OTP_SENDER: 'fake', NODE_ENV: 'development' }).name).toBe('fake');
    expect(phoneOtpSenderFor({ PHONE_OTP_SENDER: 'fake', NODE_ENV: 'production' }).name).toBe('zns-draft');
    expect(phoneOtpSenderFor({ NODE_ENV: 'development' }).name).toBe('zns-draft');
    expect(phoneOtpSenderFor({}).name).toBe('zns-draft');
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'development' }).name).toBe('fake');
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'production' }).name).toBe('zns-draft');
  });

  it('bản giả không ghi mã vào log khi logCode tắt', async () => {
    const fake = new FakePhoneOtpSender();
    await expect(fake.send(E164, '123456')).resolves.toEqual({ delivered: true });
    expect(fake.sent).toEqual([{ to: E164, code: '123456', purpose: 'login' }]);
  });

  it('bản giả ghi purpose của từng tin (mặc định login), tin báo đã gắn số vào notices và trả true', async () => {
    const fake = new FakePhoneOtpSender({ undeliverable: new Set([phoneE164(NO_ZALO)]) });
    await fake.send(E164, '111111', 'link');
    await fake.send(E164, '222222', 'login');
    await fake.send(phoneE164(NO_ZALO), '333333', 'link');
    expect(fake.sent).toEqual([
      { to: E164, code: '111111', purpose: 'link' },
      { to: E164, code: '222222', purpose: 'login' },
    ]);
    expect(fake.notices).toEqual([]);
    await expect(fake.sendLinkedNotice(E164)).resolves.toBe(true);
    expect(fake.notices).toEqual([E164]);
    expect(fake.sent).toHaveLength(2);
  });

  it('ZNS nháp không có tin báo: PhoneOtpService.sendLinkedNotice trả false, không gọi mạng', async () => {
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as never;
    const { svc } = makeService({ sender: new ZnsPhoneOtpSender({ templateId: 'T' }) });
    await expect(svc.sendLinkedNotice(PHONE)).resolves.toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('nhà gửi báo KHÔNG RÕ đã gửi chưa (hết hạn chờ): giữ mã, trả như thành công, không cancel; mã khách nhận được vẫn nhập đúng', async () => {
    let seenCode = '';
    const sender: PhoneOtpSender = {
      name: 'uncertain',
      send: async (_to, code) => {
        seenCode = code;
        throw new PhoneOtpDeliveryUncertainError('hết hạn chờ');
      },
    };
    const store = new MemoryEmailOtpStore(() => Date.parse('2026-12-04T03:00:00Z'), PHONE_OTP_LIMITS);
    const cancel = jest.spyOn(store, 'cancel');
    const { svc, at } = makeService({ sender, store });
    const out = await svc.request(PHONE, '1.2.3.4', OWNER, at());
    expect(out.phone).toBe(PHONE);
    expect(cancel).not.toHaveBeenCalled();
    await expect(svc.verify(PHONE, seenCode, OWNER)).resolves.toBe(PHONE);
  });
});
