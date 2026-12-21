import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { MssClient, type MssFetch } from '../../integrations/mss/mss.client';
import { readMssEnv } from '../../integrations/mss/mss-config';
import { ZnsClient } from '../../integrations/zns/zns.client';
import type { ZnsSendResult } from '../../integrations/zns/zns-result';
import { MssBridgeSender, mssOtpInviteText, ZnsOtpSender, localPhoneOf, mssOtpText } from './phone-otp.channels';
import { FakePhoneOtpSender, PhoneOtpDeliveryUncertainError, PhoneOtpSenderUnavailableError, PhoneOtpUndeliverableError, ZnsPhoneOtpSender, phoneOtpChannelOf, phoneOtpSenderFor } from './phone-otp.sender';
import { phoneLinkChannelReady, phoneLinkConfigured, phoneLinkNoticeReady, phoneLoginConfigured, phoneOtpChannelReady } from './web-login-config';

jest.mock('axios', () => {
  const actual = jest.requireActual('axios');
  return { ...actual, __esModule: true, default: { ...actual.default, post: jest.fn() }, isAxiosError: actual.isAxiosError };
});

const E164 = '+84912345678';
const LOCAL = '0912345678';
const CODE = '482913';
const MSS_ENV = {
  MSS_BASE_URL: 'https://mss.example.test',
  MSS_KEY_ID: 'k1',
  MSS_OUTBOUND_SECRET: 'a'.repeat(43),
  MSS_INBOUND_SECRET: 'b'.repeat(43),
  NODE_ENV: 'test',
};

/** Mọi dòng log của Nest Logger (mọi mức) gom lại để chứng minh mã không lọt vào log. */
function captureLogs() {
  const lines: string[] = [];
  const grab = (...args: unknown[]) => void lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  const spies = (['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const).map((m) => jest.spyOn(Logger.prototype, m).mockImplementation(grab as never));
  const out = jest.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => (grab(String(chunk)), true)) as never);
  const err = jest.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => (grab(String(chunk)), true)) as never);
  return { lines, restore: () => [...spies, out, err].forEach((s) => s.mockRestore()) };
}

function mssClient(fetchImpl: MssFetch, env: Record<string, string> = MSS_ENV) {
  return new MssClient(() => readMssEnv(env as NodeJS.ProcessEnv), fetchImpl);
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('MssBridgeSender (TB-71)', () => {
  const netGuard = jest.fn(() => {
    throw new Error('KHÔNG được gọi mạng thật trong test');
  });
  const realFetch = global.fetch;
  beforeAll(() => {
    global.fetch = netGuard as never;
  });
  afterAll(() => {
    global.fetch = realFetch;
  });

  it('gửi đúng hợp đồng MSS: POST /login-otp/send, số nội địa, text chứa mã liền, inviteText chứa mã liền (người lạ chỉ nhận lời mời kèm mã), hạn mã, idempotencyKey hợp lệ', async () => {
    const fetchImpl = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(async () => json(200, { status: 'processed' }));
    const sender = new MssBridgeSender(mssClient(fetchImpl));
    await expect(sender.send(E164, CODE)).resolves.toEqual({ delivered: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://mss.example.test/api/ext/tubu/v1/login-otp/send');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body as string) as Record<'idempotencyKey' | 'inviteText' | 'phone' | 'text', string>;
    expect(Object.keys(body).sort()).toEqual(['codeExpiresInSeconds', 'idempotencyKey', 'inviteText', 'phone', 'text']);
    expect((body as unknown as { codeExpiresInSeconds: number }).codeExpiresInSeconds).toBe(600);
    expect(body.phone).toBe(LOCAL);
    expect(body.text).toBe(mssOtpText(CODE));
    expect(/\p{Nd}{4,}/u.test(body.text)).toBe(true);
    expect(body.text.length).toBeLessThanOrEqual(500);
    expect(body.inviteText).toBe(mssOtpInviteText(CODE));
    expect(body.inviteText).toBe(`Tubu Tree: mã đăng nhập của bạn là ${CODE}, dùng trong 10 phút. Đồng ý kết bạn để Tubu Tree gửi lại mã.`);
    expect(body.text).toBe(`Mã đăng nhập Tubu Tree của bạn là ${CODE}. Mã dùng một lần, có hiệu lực trong 10 phút. Đừng chia sẻ mã này cho bất kỳ ai.`);
    expect(body.inviteText).toContain(CODE);
    expect(/\p{Nd}{4,}/u.test(body.inviteText)).toBe(true);
    expect(body.inviteText.length).toBeLessThanOrEqual(150);
    expect(body.text).toContain('10 phút');
    expect(body.idempotencyKey).toMatch(/^[A-Za-z0-9_.:-]{8,100}$/);
    expect(body.idempotencyKey).not.toContain(CODE);
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBeUndefined();
    expect(netGuard).not.toHaveBeenCalled();
  });

  it('mỗi lần gửi có idempotencyKey khác nhau (gửi lại là lượt mới)', async () => {
    const fetchImpl = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(async () => json(200, { status: 'processed' }));
    const sender = new MssBridgeSender(mssClient(fetchImpl));
    await sender.send(E164, CODE);
    await sender.send(E164, CODE);
    const keys = fetchImpl.mock.calls.map(([, init]) => (JSON.parse(init.body as string) as { idempotencyKey: string }).idempotencyKey);
    expect(new Set(keys).size).toBe(2);
  });

  it('mã không có dãy 4 chữ số liền: từ chối trước khi gọi MSS (MSS sẽ trả 400)', async () => {
    const fetchImpl = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>();
    const sender = new MssBridgeSender(mssClient(fetchImpl));
    await expect(sender.send(E164, '12 34')).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('MSS chưa cấu hình: PhoneOtpSenderUnavailableError, không gọi mạng', async () => {
    const fetchImpl = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>();
    const sender = new MssBridgeSender(mssClient(fetchImpl, {}));
    await expect(sender.send(E164, CODE)).rejects.toBeInstanceOf(PhoneOtpSenderUnavailableError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['phản hồi lạ', json(200, { hello: 'x' })],
    ['404 (MSS tắt tính năng)', json(404, { error: 'not_found' })],
    ['401', json(401, { error: 'bad_signature' })],
    ['429', json(429, { error: 'rate_limited' }, { 'retry-after': '30' })],
    ['503', json(503, { error: 'unavailable' })],
    ['500', json(500, { error: 'boom' })],
  ])('%s: nhà gửi hỏng (Unavailable), không phải lỗi của số', async (_n, res) => {
    const sender = new MssBridgeSender(mssClient(async () => res));
    await expect(sender.send(E164, CODE)).rejects.toBeInstanceOf(PhoneOtpSenderUnavailableError);
  });

  it.each([
    ['sent_message', { delivered: true, zaloDelivery: 'message' }],
    ['sent_invite', { delivered: true, zaloDelivery: 'invite' }],
    ['sent_invite_and_message', { delivered: true, zaloDelivery: 'invite_and_message' }],
  ])('processed + delivery %s: đã gửi, mang loại tin ra ngoài', async (delivery, expected) => {
    const sender = new MssBridgeSender(mssClient(async () => json(200, { status: 'processed', delivery })));
    await expect(sender.send(E164, CODE)).resolves.toEqual(expected);
  });

  it('processed không có delivery (MSS cũ): như trước, không có loại tin', async () => {
    const sender = new MssBridgeSender(mssClient(async () => json(200, { status: 'processed' })));
    await expect(sender.send(E164, CODE)).resolves.toEqual({ delivered: true });
  });

  it.each([
    ['failed', json(200, { status: 'processed', delivery: 'failed' })],
    ['delivery lạ', json(200, { status: 'processed', delivery: 'carrier_pigeon' })],
    ['retry_later', json(200, { status: 'retry_later', retryLater: true, retryAfterSeconds: 120 })],
  ])('%s: PhoneOtpUndeliverableError (chưa tới tay khách, dùng email)', async (_n, res) => {
    const sender = new MssBridgeSender(mssClient(async () => res));
    const err = await sender.send(E164, CODE).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhoneOtpUndeliverableError);
    expect(err).not.toBeInstanceOf(PhoneOtpSenderUnavailableError);
  });

  it.each([
    ['failed', json(200, { status: 'processed', delivery: 'failed' }), 'not_delivered'],
    ['delivery lạ', json(200, { status: 'processed', delivery: 'x' }), 'not_delivered'],
    ['retry_later', json(200, { status: 'retry_later', retryAfterSeconds: 5 }), 'zone_busy'],
  ])('phản hồi #%# gắn đúng lý do cho PhoneOtpUndeliverableError', async (_n, res, reason) => {
    const err = await new MssBridgeSender(mssClient(async () => res)).send(E164, CODE).catch((e: unknown) => e);
    expect((err as PhoneOtpUndeliverableError).reason).toBe(reason);
  });

  it('lỗi mạng và quá hạn: KHÔNG rõ đã gửi chưa (giữ mã, không cancel)', async () => {
    await expect(new MssBridgeSender(mssClient(async () => Promise.reject(new TypeError('fetch failed')))).send(E164, CODE)).rejects.toBeInstanceOf(PhoneOtpDeliveryUncertainError);
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    await expect(new MssBridgeSender(mssClient(async () => Promise.reject(abort))).send(E164, CODE)).rejects.toBeInstanceOf(PhoneOtpDeliveryUncertainError);
  });

  it('400 từ MSS (hợp đồng bị vi phạm): lỗi thường, không phải Unavailable', async () => {
    const sender = new MssBridgeSender(mssClient(async () => json(400, { error: 'invalid_request', message: 'text must carry the code' })));
    const err = await sender.send(E164, CODE).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(PhoneOtpSenderUnavailableError);
  });

  it('mã OTP không xuất hiện trong log (mọi mức) ở đường thành công và mọi đường lỗi, cũng không trong thông báo lỗi', async () => {
    const cap = captureLogs();
    const messages: string[] = [];
    try {
      const cases: Response[] = [
        json(200, { status: 'processed' }),
        json(200, { status: 'retry_later', retryAfterSeconds: 5 }),
        json(400, { error: 'invalid_request', message: `text ${CODE}` }),
        json(401, { error: 'x' }),
        json(500, { error: 'x', echo: CODE }),
      ];
      for (const res of cases) {
        const sender = new MssBridgeSender(mssClient(async () => res.clone()));
        await sender.send(E164, CODE).catch((e: Error) => messages.push(e.message));
      }
      await new MssBridgeSender(mssClient(async () => Promise.reject(new Error(`network ${CODE}`)))).send(E164, CODE).catch((e: Error) => messages.push(e.message));
    } finally {
      cap.restore();
    }
    expect(cap.lines.length).toBeGreaterThan(0);
    expect(cap.lines.join('\n')).not.toContain(CODE);
    expect(messages.join('\n')).not.toContain(CODE);
  });
});

describe('ZnsOtpSender (TB-71)', () => {
  const post = axios.post as jest.Mock;
  const tokens = { getAccessToken: jest.fn(async () => 'oa-token') };
  const zns = () => new ZnsClient({ get: () => 'https://zns.example.test' } as unknown as ConfigService<never, true>, tokens as never);
  beforeEach(() => {
    post.mockReset();
    tokens.getAccessToken.mockClear();
    tokens.getAccessToken.mockResolvedValue('oa-token');
  });

  it('gọi sendTemplate với số nội địa, mã mẫu và tham số otp; error 0 → delivered', async () => {
    post.mockResolvedValue({ data: { error: 0, message: 'Success' } });
    await expect(new ZnsOtpSender(zns(), '123456').send(E164, CODE)).resolves.toEqual({ delivered: true });
    const [url, payload] = post.mock.calls[0]!;
    expect(url).toBe('https://zns.example.test/message/template');
    expect(payload).toEqual({ phone: '84912345678', template_id: '123456', template_data: { otp: CODE } });
  });

  it('chỉ chuyển cho ZnsClient.sendTemplate (đối tượng giả): đúng đối số', async () => {
    const sendTemplate = jest.fn(async () => ({ ok: true as const }));
    await new ZnsOtpSender({ sendTemplate }, '99').send(E164, CODE);
    expect(sendTemplate).toHaveBeenCalledWith(LOCAL, '99', { otp: CODE });
  });

  it.each([-108, -114, -118, -119, -139, -9999])('mã lỗi khác 0 không thuộc OA (số nhận) %s → delivered:false (cùng phản hồi với số nhận được)', async (code) => {
    post.mockResolvedValue({ data: { error: code, message: 'số không nhận được' } });
    await expect(new ZnsOtpSender(zns(), '1').send(E164, CODE)).resolves.toEqual({ delivered: false });
  });

  it.each([
    ['token hết hạn -124', { data: { error: -124, message: 'token' } }],
    ['hết hạn mức/ví -137', { data: { error: -137, message: 'ví' } }],
    ['mẫu/quyền -109', { data: { error: -109, message: 'mẫu' } }],
    ['lỗi hệ thống -100', { data: { error: -100, message: 'sys' } }],
  ])('%s → nhà gửi hỏng (Unavailable)', async (_n, res) => {
    post.mockResolvedValue(res);
    await expect(new ZnsOtpSender(zns(), '1').send(E164, CODE)).rejects.toBeInstanceOf(PhoneOtpSenderUnavailableError);
  });

  it('W319b: HTTP 4xx không có mã Zalo là thất bại rõ ràng (ZNS đã từ chối, chưa gửi) → Unavailable, không phải "không rõ"', async () => {
    for (const status of [400, 401, 403, 404, 422]) {
      post.mockRejectedValue(Object.assign(new Error('bad'), { isAxiosError: true, response: { status, data: 'not json' } }));
      await expect(new ZnsOtpSender(zns(), '1').send(E164, CODE)).rejects.toBeInstanceOf(PhoneOtpSenderUnavailableError);
    }
    post.mockRejectedValue(Object.assign(new Error('bad'), { isAxiosError: true, response: { status: 502, data: '' } }));
    await expect(new ZnsOtpSender(zns(), '1').send(E164, CODE)).rejects.toBeInstanceOf(PhoneOtpDeliveryUncertainError);
  });

  it('lỗi mạng hoặc thân không có error: KHÔNG rõ đã gửi chưa (giữ mã)', async () => {
    post.mockRejectedValue(new Error('ECONNRESET'));
    await expect(new ZnsOtpSender(zns(), '1').send(E164, CODE)).rejects.toBeInstanceOf(PhoneOtpDeliveryUncertainError);
    post.mockResolvedValue({ data: {} });
    await expect(new ZnsOtpSender(zns(), '1').send(E164, CODE)).rejects.toBeInstanceOf(PhoneOtpDeliveryUncertainError);
  });

  it('thiếu token OA hoặc mã mẫu: Unavailable, không gọi mạng', async () => {
    tokens.getAccessToken.mockResolvedValue('');
    await expect(new ZnsOtpSender(zns(), '1').send(E164, CODE)).rejects.toBeInstanceOf(PhoneOtpSenderUnavailableError);
    await expect(new ZnsOtpSender(zns(), '').send(E164, CODE)).rejects.toBeInstanceOf(PhoneOtpSenderUnavailableError);
    expect(post).not.toHaveBeenCalled();
  });

  it('mã OTP không xuất hiện trong log (mọi mức) ở thành công, số không nhận, và các đường lỗi', async () => {
    const cap = captureLogs();
    const messages: string[] = [];
    try {
      const replies: Array<() => void> = [
        () => post.mockResolvedValue({ data: { error: 0 } }),
        () => post.mockResolvedValue({ data: { error: -118, message: 'x' } }),
        () => post.mockResolvedValue({ data: { error: -124, message: 'x' } }),
        () => post.mockRejectedValue(new Error('timeout')),
        () => post.mockRejectedValue(Object.assign(new Error('Request failed'), { isAxiosError: true, config: { data: JSON.stringify({ template_data: { otp: CODE } }) }, response: { status: 500, data: {} } })),
      ];
      for (const arm of replies) {
        arm();
        await new ZnsOtpSender(zns(), '1').send(E164, CODE).catch((e: Error) => messages.push(e.message));
      }
    } finally {
      cap.restore();
    }
    expect(cap.lines.length).toBeGreaterThan(0);
    expect(cap.lines.join('\n')).not.toContain(CODE);
    expect(messages.join('\n')).not.toContain(CODE);
  });
});

describe('chọn kênh bằng PHONE_OTP_CHANNEL (TB-71)', () => {
  const mss = { request: jest.fn(), isConfigured: () => true };
  const zns = { sendTemplate: jest.fn() };

  it('mặc định (không đặt/giá trị lạ) = kênh fake nhưng KHÔNG gửi, không ghi mã; bản giả chỉ khi bật rõ và ngoài production', () => {
    expect(phoneOtpChannelOf({})).toBe('fake');
    expect(phoneOtpChannelOf({ PHONE_OTP_CHANNEL: 'wat' })).toBe('fake');
    expect(phoneOtpSenderFor({ NODE_ENV: 'development' }, { mss, zns })).toBeInstanceOf(ZnsPhoneOtpSender);
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'wat', NODE_ENV: 'development' }, { mss, zns })).toBeInstanceOf(ZnsPhoneOtpSender);
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'development' }, { mss, zns })).toBeInstanceOf(FakePhoneOtpSender);
    expect(phoneOtpSenderFor({ PHONE_OTP_SENDER: 'fake', NODE_ENV: 'development' }, { mss, zns })).toBeInstanceOf(FakePhoneOtpSender);
    // Kênh gõ sai + biến cũ còn sót: KHÔNG bật bản giả.
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'msss', PHONE_OTP_SENDER: 'fake', NODE_ENV: 'development' }, { mss, zns })).toBeInstanceOf(ZnsPhoneOtpSender);
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'production' }, { mss, zns })).toBeInstanceOf(ZnsPhoneOtpSender);
  });

  it('PHONE_OTP_CHANNEL=mss / zns chọn đúng nhà gửi (không phân biệt hoa thường), kể cả ở production', () => {
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: ' MSS ', NODE_ENV: 'production' }, { mss, zns })).toBeInstanceOf(MssBridgeSender);
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '123', NODE_ENV: 'production' }, { mss, zns })).toBeInstanceOf(ZnsOtpSender);
  });

  it('kênh thiếu phụ thuộc/cấu hình rơi về ZNS nháp, không gửi gì: MSS chưa đủ biến, ZNS thiếu mã mẫu hoặc mã mẫu sai', () => {
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'mss' }, { mss: { ...mss, isConfigured: () => false }, zns })).toBeInstanceOf(ZnsPhoneOtpSender);
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'mss' })).toBeInstanceOf(ZnsPhoneOtpSender);
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'zns' }, { mss, zns })).toBeInstanceOf(ZnsPhoneOtpSender);
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: 'abc' }, { mss, zns })).toBeInstanceOf(ZnsPhoneOtpSender);
  });

  it('phoneLoginConfigured: cờ PHONE_OTP_ENABLED vẫn là điều kiện đầu; kênh phải dùng được thật', () => {
    expect(phoneLoginConfigured({ PHONE_OTP_CHANNEL: 'mss', ...MSS_ENV })).toBe(false);
    expect(phoneLoginConfigured({ PHONE_OTP_ENABLED: 'true', PHONE_OTP_CHANNEL: 'mss', ...MSS_ENV })).toBe(true);
    expect(phoneLoginConfigured({ PHONE_OTP_ENABLED: 'true', PHONE_OTP_CHANNEL: 'mss' })).toBe(false);
    expect(phoneLoginConfigured({ PHONE_OTP_ENABLED: 'true', PHONE_OTP_CHANNEL: 'zns' })).toBe(false);
    expect(phoneLoginConfigured({ PHONE_OTP_ENABLED: 'true', PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '77' })).toBe(true);
    expect(phoneLoginConfigured({ PHONE_OTP_ENABLED: 'true', NODE_ENV: 'production' })).toBe(false);
    expect(phoneOtpChannelReady({ NODE_ENV: 'development' })).toBe(false);
    expect(phoneOtpChannelReady({ PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'development' })).toBe(true);
    expect(phoneOtpChannelReady({ PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'production' })).toBe(false);
  });

  it('localPhoneOf đổi +84 sang 0, giữ nguyên dạng khác', () => {
    expect(localPhoneOf(E164)).toBe(LOCAL);
    expect(localPhoneOf('0912345678')).toBe('0912345678');
  });
});

describe('chữ gửi theo mục đích (R63): mã gắn số không được mang chữ "đăng nhập"', () => {
  const LINK_WORDS = /mã xác nhận gắn số điện thoại vào tài khoản/i;
  const DIGIT_RUN = /\p{Nd}{4,}/gu;

  it('không truyền purpose hoặc "login": chữ đăng nhập cũ, giữ nguyên từng chữ', () => {
    expect(mssOtpText(CODE)).toBe(mssOtpText(CODE, 'login'));
    expect(mssOtpInviteText(CODE)).toBe(mssOtpInviteText(CODE, 'login'));
    expect(mssOtpText(CODE, 'login')).toBe(`Mã đăng nhập Tubu Tree của bạn là ${CODE}. Mã dùng một lần, có hiệu lực trong 10 phút. Đừng chia sẻ mã này cho bất kỳ ai.`);
    expect(mssOtpInviteText(CODE, 'login')).toBe(`Tubu Tree: mã đăng nhập của bạn là ${CODE}, dùng trong 10 phút. Đồng ý kết bạn để Tubu Tree gửi lại mã.`);
  });

  it('mssOtpText(link): nói "Mã xác nhận gắn số điện thoại vào tài khoản Tubu Tree", đúng một dãy số liền là mã, có hạn 10 phút và lời dặn không chia sẻ, KHÔNG có "đăng nhập"', () => {
    const text = mssOtpText(CODE, 'link');
    expect(text.startsWith('Mã xác nhận gắn số điện thoại vào tài khoản Tubu Tree')).toBe(true);
    expect(text).toContain(CODE);
    expect(text.match(DIGIT_RUN)).toEqual([CODE]);
    expect(text).toContain('10 phút');
    expect(text).toMatch(/không chia sẻ/i);
    expect(text).not.toMatch(/đăng nhập/i);
    expect(text.length).toBeLessThanOrEqual(500);
    expect(text).not.toBe(mssOtpText(CODE, 'login'));
  });

  it('mssOtpInviteText(link): nói gắn số điện thoại vào tài khoản, có mã liền, KHÔNG có "đăng nhập", tối đa 150 ký tự', () => {
    const text = mssOtpInviteText(CODE, 'link');
    expect(text).toMatch(LINK_WORDS);
    expect(text).toContain(CODE);
    expect(text.match(DIGIT_RUN)).toEqual([CODE]);
    expect(text).toContain('10 phút');
    expect(text).not.toMatch(/đăng nhập/i);
    expect(text.length).toBeLessThanOrEqual(150);
    expect(text).not.toBe(mssOtpInviteText(CODE, 'login'));
  });

  it.each(['000000', '123456', '482913', '999999'])('lời mời kết bạn mã %s: tối đa 150 ký tự và có dãy 4+ chữ số liền ở cả hai mục đích', (code) => {
    for (const purpose of ['login', 'link'] as const) {
      const text = mssOtpInviteText(code, purpose);
      expect(text.length).toBeLessThanOrEqual(150);
      expect(/\p{Nd}{4,}/u.test(text)).toBe(true);
      expect(text).toContain(code);
    }
  });

  describe('MssBridgeSender.send theo purpose', () => {
    const netGuard = jest.fn(() => {
      throw new Error('KHÔNG được gọi mạng thật trong test');
    });
    const realFetch = global.fetch;
    beforeAll(() => {
      global.fetch = netGuard as never;
    });
    afterAll(() => {
      global.fetch = realFetch;
    });

    const sendBody = async (purpose?: 'login' | 'link') => {
      const fetchImpl = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>(async () => json(200, { status: 'processed' }));
      await expect(new MssBridgeSender(mssClient(fetchImpl)).send(E164, CODE, purpose)).resolves.toEqual({ delivered: true });
      return JSON.parse(fetchImpl.mock.calls[0]![1].body as string) as { text: string; inviteText: string; phone: string; codeExpiresInSeconds: number };
    };

    it('purpose "link": text và inviteText là chữ gắn số (không "đăng nhập"), vẫn đủ hợp đồng MSS (mã liền, inviteText ≤ 150)', async () => {
      const body = await sendBody('link');
      expect(body.text).toBe(mssOtpText(CODE, 'link'));
      expect(body.inviteText).toBe(mssOtpInviteText(CODE, 'link'));
      expect(`${body.text}\n${body.inviteText}`).not.toMatch(/đăng nhập/i);
      expect(/\p{Nd}{4,}/u.test(body.text)).toBe(true);
      expect(/\p{Nd}{4,}/u.test(body.inviteText)).toBe(true);
      expect(body.inviteText.length).toBeLessThanOrEqual(150);
      expect(body.phone).toBe(LOCAL);
      expect(body.codeExpiresInSeconds).toBe(600);
    });

    it('purpose "login" hoặc không truyền: chữ đăng nhập như cũ', async () => {
      for (const body of [await sendBody('login'), await sendBody()]) {
        expect(body.text).toBe(mssOtpText(CODE, 'login'));
        expect(body.inviteText).toBe(mssOtpInviteText(CODE, 'login'));
        expect(body.text).toContain('Mã đăng nhập Tubu Tree');
      }
    });

    it('mã trong chữ gắn số vẫn không lọt vào log (mọi mức) ở thành công và lỗi', async () => {
      const cap = captureLogs();
      try {
        for (const res of [json(200, { status: 'processed' }), json(500, { error: 'x', echo: CODE })]) {
          await new MssBridgeSender(mssClient(async () => res.clone())).send(E164, CODE, 'link').catch(() => undefined);
        }
      } finally {
        cap.restore();
      }
      expect(cap.lines.join('\n')).not.toContain(CODE);
    });

    it('sendLinkedNotice: MSS chưa có route tin thường nên trả false, không gọi MSS, không ném (cả khi MSS chưa cấu hình)', async () => {
      const fetchImpl = jest.fn<ReturnType<MssFetch>, Parameters<MssFetch>>();
      await expect(new MssBridgeSender(mssClient(fetchImpl)).sendLinkedNotice(E164)).resolves.toBe(false);
      await expect(new MssBridgeSender(mssClient(fetchImpl, {})).sendLinkedNotice(E164)).resolves.toBe(false);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(netGuard).not.toHaveBeenCalled();
    });
  });
});

describe('ZnsOtpSender: mẫu riêng cho gắn số và tin báo (R63)', () => {
  const sendTemplate = jest.fn<Promise<ZnsSendResult>, Parameters<ZnsClient['sendTemplate']>>();
  const ok: ZnsSendResult = { ok: true };
  const fail = (code: number | null, retryable = false): ZnsSendResult => ({ ok: false, retryable, code, reason: 'x' });
  const LOGIN_TPL = '123';
  const LINK_TPL = '456';
  const NOTICE_TPL = '789';
  const full = () => new ZnsOtpSender({ sendTemplate }, LOGIN_TPL, { link: LINK_TPL, linkedNotice: NOTICE_TPL });

  beforeEach(() => {
    sendTemplate.mockReset();
    sendTemplate.mockResolvedValue(ok);
  });

  it('purpose "link" dùng mẫu gắn số với tham số otp; "login" và không truyền dùng mẫu đăng nhập', async () => {
    await expect(full().send(E164, CODE, 'link')).resolves.toEqual({ delivered: true });
    expect(sendTemplate).toHaveBeenLastCalledWith(LOCAL, LINK_TPL, { otp: CODE });
    await full().send(E164, CODE, 'login');
    expect(sendTemplate).toHaveBeenLastCalledWith(LOCAL, LOGIN_TPL, { otp: CODE });
    await full().send(E164, CODE);
    expect(sendTemplate).toHaveBeenLastCalledWith(LOCAL, LOGIN_TPL, { otp: CODE });
    expect(sendTemplate).toHaveBeenCalledTimes(3);
  });

  it.each<[string, ZnsOtpSender]>([
    ['không truyền mẫu gắn số', new ZnsOtpSender({ sendTemplate }, '123')],
    ['mẫu gắn số rỗng', new ZnsOtpSender({ sendTemplate }, '123', { link: '', linkedNotice: '789' })],
  ])('%s: gắn số ném PhoneOtpSenderUnavailableError, KHÔNG rơi về mẫu đăng nhập, không gọi ZNS', async (_label, sender) => {
    const err = await sender.send(E164, CODE, 'link').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhoneOtpSenderUnavailableError);
    expect((err as Error).message).toContain('PHONE_OTP_ZNS_LINK_TEMPLATE_ID');
    expect((err as Error).message).not.toContain(CODE);
    expect(sendTemplate).not.toHaveBeenCalled();
    // mẫu đăng nhập vẫn gửi được bình thường.
    await expect(sender.send(E164, CODE, 'login')).resolves.toEqual({ delivered: true });
    expect(sendTemplate).toHaveBeenCalledWith(LOCAL, '123', { otp: CODE });
  });

  it('thiếu mẫu đăng nhập nhưng có mẫu gắn số: đăng nhập ném Unavailable (nêu PHONE_OTP_ZNS_TEMPLATE_ID), gắn số vẫn gửi bằng mẫu gắn số', async () => {
    const sender = new ZnsOtpSender({ sendTemplate }, '', { link: LINK_TPL, linkedNotice: '' });
    const err = await sender.send(E164, CODE, 'login').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhoneOtpSenderUnavailableError);
    expect((err as Error).message).toContain('PHONE_OTP_ZNS_TEMPLATE_ID');
    expect(sendTemplate).not.toHaveBeenCalled();
    await expect(sender.send(E164, CODE, 'link')).resolves.toEqual({ delivered: true });
    expect(sendTemplate).toHaveBeenCalledWith(LOCAL, LINK_TPL, { otp: CODE });
  });

  it.each([-108, -118, -139])('mẫu gắn số: mã Zalo %s (số không nhận được) → delivered:false như đăng nhập', async (code) => {
    sendTemplate.mockResolvedValue(fail(code));
    await expect(full().send(E164, CODE, 'link')).resolves.toEqual({ delivered: false });
  });

  it.each([-100, -124, -137])('mẫu gắn số: mã Zalo %s (nhà gửi hỏng) → PhoneOtpSenderUnavailableError', async (code) => {
    sendTemplate.mockResolvedValue(fail(code, code === -100 || code === -124));
    await expect(full().send(E164, CODE, 'link')).rejects.toBeInstanceOf(PhoneOtpSenderUnavailableError);
  });

  it('mẫu gắn số: không có phản hồi (code null, không phải 4xx) → PhoneOtpDeliveryUncertainError, giữ mã', async () => {
    sendTemplate.mockResolvedValue({ ok: false, retryable: true, code: null, reason: 'Không gọi được ZNS: ECONNRESET' });
    await expect(full().send(E164, CODE, 'link')).rejects.toBeInstanceOf(PhoneOtpDeliveryUncertainError);
  });

  it('mã gắn số không xuất hiện trong log hay thông báo lỗi (mọi mức)', async () => {
    const cap = captureLogs();
    const messages: string[] = [];
    try {
      for (const res of [ok, fail(-118), fail(-124, true), { ok: false, retryable: true, code: null, reason: 'timeout' } as ZnsSendResult]) {
        sendTemplate.mockResolvedValue(res);
        await full().send(E164, CODE, 'link').catch((e: Error) => messages.push(e.message));
      }
      await new ZnsOtpSender({ sendTemplate }, LOGIN_TPL).send(E164, CODE, 'link').catch((e: Error) => messages.push(e.message));
    } finally {
      cap.restore();
    }
    expect(cap.lines.join('\n')).not.toContain(CODE);
    expect(messages.join('\n')).not.toContain(CODE);
  });

  describe('sendLinkedNotice', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('có mẫu báo: gửi mẫu đó tới số nội địa với đúng một tham số `time`, trả true; không đụng mẫu OTP', async () => {
      await expect(full().sendLinkedNotice(E164)).resolves.toBe(true);
      expect(sendTemplate).toHaveBeenCalledTimes(1);
      const [phone, template, data] = sendTemplate.mock.calls[0]!;
      expect(phone).toBe(LOCAL);
      expect(template).toBe(NOTICE_TPL);
      expect(Object.keys(data)).toEqual(['time']);
      expect(data.time).toMatch(/^\d{2}:\d{2} \d{2}\/\d{2}\/\d{4}$/);
    });

    it('`time` theo giờ Việt Nam (UTC+7), không theo giờ máy: 18:30 UTC ngày 12 là 01:30 ngày 13', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-12T18:30:00Z') });
      await full().sendLinkedNotice(E164);
      expect(sendTemplate.mock.calls[0]![2]).toEqual({ time: '01:30 13/12/2026' });
    });

    it('không có mẫu báo (không truyền hoặc rỗng): trả false, không gọi ZNS, không ném', async () => {
      await expect(new ZnsOtpSender({ sendTemplate }, LOGIN_TPL).sendLinkedNotice(E164)).resolves.toBe(false);
      await expect(new ZnsOtpSender({ sendTemplate }, LOGIN_TPL, { link: LINK_TPL, linkedNotice: '' }).sendLinkedNotice(E164)).resolves.toBe(false);
      expect(sendTemplate).not.toHaveBeenCalled();
    });

    it('ZNS từ chối hay không phản hồi: trả false, ghi log mã lỗi nhưng không ghi số điện thoại', async () => {
      const cap = captureLogs();
      try {
        for (const res of [fail(-118), fail(-124, true), fail(null, true)]) {
          sendTemplate.mockResolvedValue(res);
          await expect(full().sendLinkedNotice(E164)).resolves.toBe(false);
        }
      } finally {
        cap.restore();
      }
      expect(cap.lines.length).toBeGreaterThanOrEqual(3);
      for (const line of cap.lines) for (const digits of [LOCAL, E164, E164.slice(1), '912345678']) expect(line).not.toContain(digits);
    });
  });

  describe('qua ZnsClient thật (axios giả)', () => {
    const post = axios.post as jest.Mock;
    const tokens = { getAccessToken: jest.fn(async () => 'oa-token') };
    const client = () => new ZnsClient({ get: () => 'https://zns.example.test' } as unknown as ConfigService<never, true>, tokens as never);
    beforeEach(() => post.mockReset());

    it('mã gắn số đi bằng template_id của mẫu gắn số; tin báo đi bằng template_id của mẫu báo kèm template_data.time', async () => {
      post.mockResolvedValue({ data: { error: 0, message: 'Success' } });
      const sender = new ZnsOtpSender(client(), LOGIN_TPL, { link: LINK_TPL, linkedNotice: NOTICE_TPL });
      await expect(sender.send(E164, CODE, 'link')).resolves.toEqual({ delivered: true });
      expect(post.mock.calls[0]![1]).toEqual({ phone: '84912345678', template_id: LINK_TPL, template_data: { otp: CODE } });
      await expect(sender.sendLinkedNotice(E164)).resolves.toBe(true);
      expect(post.mock.calls[1]![1]).toEqual({ phone: '84912345678', template_id: NOTICE_TPL, template_data: { time: expect.stringMatching(/\d{2}:\d{2} \d{2}\/\d{2}\/\d{4}/) } });
      post.mockResolvedValue({ data: { error: -118, message: 'x' } });
      await expect(sender.sendLinkedNotice(E164)).resolves.toBe(false);
    });
  });
});

describe('phoneOtpSenderFor: mẫu gắn số và mẫu báo từ env (R63)', () => {
  const zns = { sendTemplate: jest.fn<Promise<ZnsSendResult>, Parameters<ZnsClient['sendTemplate']>>() };
  const mss = { request: jest.fn(), isConfigured: () => true };
  const base = { PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '123', NODE_ENV: 'production' };

  beforeEach(() => {
    zns.sendTemplate.mockReset();
    zns.sendTemplate.mockResolvedValue({ ok: true });
  });

  it('đủ ba mã mẫu (có khoảng trắng thừa): gắn số dùng mẫu gắn số, tin báo dùng mẫu báo, đăng nhập dùng mẫu đăng nhập', async () => {
    const sender = phoneOtpSenderFor({ ...base, PHONE_OTP_ZNS_LINK_TEMPLATE_ID: ' 456 ', PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: '789 ' }, { mss, zns });
    expect(sender).toBeInstanceOf(ZnsOtpSender);
    await sender.send(E164, CODE, 'link');
    expect(zns.sendTemplate).toHaveBeenLastCalledWith(LOCAL, '456', { otp: CODE });
    await sender.send(E164, CODE, 'login');
    expect(zns.sendTemplate).toHaveBeenLastCalledWith(LOCAL, '123', { otp: CODE });
    await expect(sender.sendLinkedNotice!(E164)).resolves.toBe(true);
    expect(zns.sendTemplate).toHaveBeenLastCalledWith(LOCAL, '789', { time: expect.any(String) });
  });

  it.each<[string, Record<string, string>]>([
    ['không đặt mẫu gắn số', {}],
    ['mẫu gắn số rỗng', { PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '' }],
    ['mẫu gắn số không phải số', { PHONE_OTP_ZNS_LINK_TEMPLATE_ID: 'abc' }],
    ['mẫu gắn số quá 20 chữ số', { PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '1'.repeat(21) }],
  ])('%s: đăng nhập vẫn gửi được, gắn số ném PhoneOtpSenderUnavailableError (không dùng mẫu đăng nhập)', async (_label, extra) => {
    const sender = phoneOtpSenderFor({ ...base, ...extra }, { mss, zns });
    expect(sender).toBeInstanceOf(ZnsOtpSender);
    await expect(sender.send(E164, CODE, 'link')).rejects.toBeInstanceOf(PhoneOtpSenderUnavailableError);
    expect(zns.sendTemplate).not.toHaveBeenCalled();
    await expect(sender.send(E164, CODE)).resolves.toEqual({ delivered: true });
  });

  it('mẫu báo thiếu hay sai dạng: sendLinkedNotice trả false, không gọi ZNS; mã gắn số vẫn gửi được', async () => {
    for (const extra of [{}, { PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: 'x1' }, { PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: '' }]) {
      const sender = phoneOtpSenderFor({ ...base, PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '456', ...extra }, { mss, zns });
      await expect(sender.sendLinkedNotice!(E164)).resolves.toBe(false);
    }
    expect(zns.sendTemplate).not.toHaveBeenCalled();
  });

  it('chỉ có mẫu gắn số mà thiếu mẫu đăng nhập: vẫn rơi về ZNS nháp (điều kiện chọn kênh không đổi)', () => {
    expect(phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '456' }, { mss, zns })).toBeInstanceOf(ZnsPhoneOtpSender);
  });

  it('kênh mss: sendLinkedNotice trả false; kênh fake: ghi nhận tin báo và trả true', async () => {
    const m = phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'mss' }, { mss, zns });
    expect(m).toBeInstanceOf(MssBridgeSender);
    await expect(m.sendLinkedNotice!(E164)).resolves.toBe(false);
    const f = phoneOtpSenderFor({ PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'development' }, { mss, zns });
    expect(f).toBeInstanceOf(FakePhoneOtpSender);
    await expect(f.sendLinkedNotice!(E164)).resolves.toBe(true);
    expect((f as FakePhoneOtpSender).notices).toEqual([E164]);
  });
});

describe('kênh sẵn sàng cho gắn số (R63): phoneLinkChannelReady / phoneLinkConfigured', () => {
  const zns = { PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '123' };

  it('zns cần thêm PHONE_OTP_ZNS_LINK_TEMPLATE_ID dạng số; chỉ có mẫu OTP đăng nhập thì chưa sẵn sàng dù đăng nhập SĐT sẵn sàng', () => {
    expect(phoneOtpChannelReady(zns)).toBe(true);
    expect(phoneLinkChannelReady(zns)).toBe(false);
    expect(phoneLinkChannelReady({ ...zns, PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '' })).toBe(false);
    expect(phoneLinkChannelReady({ ...zns, PHONE_OTP_ZNS_LINK_TEMPLATE_ID: 'TPL' })).toBe(false);
    expect(phoneLinkChannelReady({ ...zns, PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '456' })).toBe(true);
    expect(phoneLinkChannelReady({ ...zns, PHONE_OTP_ZNS_LINK_TEMPLATE_ID: ' 456 ' })).toBe(true);
    expect(phoneLoginConfigured({ ...zns, PHONE_OTP_ENABLED: 'true' })).toBe(true);
  });

  it('zns có mẫu gắn số nhưng thiếu mẫu OTP đăng nhập: không sẵn sàng (kênh nền chưa dùng được)', () => {
    expect(phoneLinkChannelReady({ PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '456' })).toBe(false);
  });

  it('mẫu báo (PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID) không bắt buộc: thiếu hay sai vẫn sẵn sàng', () => {
    const env = { ...zns, PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '456' };
    expect(phoneLinkChannelReady(env)).toBe(true);
    expect(phoneLinkChannelReady({ ...env, PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: 'x' })).toBe(true);
    expect(phoneLinkChannelReady({ ...env, PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: '789' })).toBe(true);
  });

  it('mss dùng được ngay khi đủ biến MSS (chữ do Tubu soạn, không cần mẫu); thiếu biến MSS thì không', () => {
    expect(phoneLinkChannelReady({ PHONE_OTP_CHANNEL: 'mss', ...MSS_ENV })).toBe(true);
    expect(phoneLinkChannelReady({ PHONE_OTP_CHANNEL: 'mss' })).toBe(false);
  });

  it('fake: chỉ khi bật rõ và ngoài production; mặc định hay production thì không', () => {
    expect(phoneLinkChannelReady({ PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'development' })).toBe(true);
    expect(phoneLinkChannelReady({ PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'production' })).toBe(false);
    expect(phoneLinkChannelReady({ NODE_ENV: 'development' })).toBe(false);
    expect(phoneLinkChannelReady({})).toBe(false);
  });

  it('phoneLinkConfigured: cờ phải đúng boolean true VÀ kênh gắn số sẵn sàng; không xét PHONE_OTP_ENABLED', () => {
    const ready = { ...zns, PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '456' };
    expect(phoneLinkConfigured(true, ready)).toBe(true);
    expect(phoneLinkConfigured(true, { ...ready, PHONE_OTP_ENABLED: 'false' })).toBe(true);
    expect(phoneLinkConfigured(true, zns)).toBe(false);
    for (const flag of [false, undefined, null, 'true', 1, [true], { enabled: true }]) expect(phoneLinkConfigured(flag, ready)).toBe(false);
    expect(phoneLinkConfigured(true, { PHONE_OTP_CHANNEL: 'mss', ...MSS_ENV })).toBe(true);
    expect(phoneLinkConfigured(true, { PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'development' })).toBe(true);
    expect(phoneLinkConfigured(true, { PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'production' })).toBe(false);
  });
});

describe('phoneLinkNoticeReady (R63): kênh gửi được tin báo về số vừa gắn', () => {
  const zns = { PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '123', PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '456' };

  it('zns: cần mẫu báo dạng số trên nền kênh gắn số đã sẵn sàng', () => {
    expect(phoneLinkNoticeReady({ ...zns, PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: '789' })).toBe(true);
    expect(phoneLinkNoticeReady(zns)).toBe(false);
    expect(phoneLinkNoticeReady({ ...zns, PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: 'x1' })).toBe(false);
    expect(phoneLinkNoticeReady({ ...zns, PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: '' })).toBe(false);
  });

  it('zns có mẫu báo nhưng thiếu mẫu gắn số hay mẫu OTP: không sẵn sàng', () => {
    expect(phoneLinkNoticeReady({ PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_TEMPLATE_ID: '123', PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: '789' })).toBe(false);
    expect(phoneLinkNoticeReady({ PHONE_OTP_CHANNEL: 'zns', PHONE_OTP_ZNS_LINK_TEMPLATE_ID: '456', PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID: '789' })).toBe(false);
  });

  it('mss chưa có route tin thường nên không có tin báo dù kênh gắn số sẵn sàng; fake có tin báo ngoài production', () => {
    expect(phoneLinkChannelReady({ PHONE_OTP_CHANNEL: 'mss', ...MSS_ENV })).toBe(true);
    expect(phoneLinkNoticeReady({ PHONE_OTP_CHANNEL: 'mss', ...MSS_ENV })).toBe(false);
    expect(phoneLinkNoticeReady({ PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'development' })).toBe(true);
    expect(phoneLinkNoticeReady({ PHONE_OTP_CHANNEL: 'fake', NODE_ENV: 'production' })).toBe(false);
    expect(phoneLinkNoticeReady({})).toBe(false);
  });
});

describe('R55: chữ tin mã đăng nhập', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { mssOtpText, mssOtpInviteText } = require('./phone-otp.channels') as typeof import('./phone-otp.channels');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { EMAIL_OTP_TTL_MS } = require('./email-otp.rules') as typeof import('./email-otp.rules');
  const minutes = Math.round(EMAIL_OTP_TTL_MS / 60_000);

  it('hạn mã lấy từ hằng số thật (EMAIL_OTP_TTL_MS), giữ câu "Đừng chia sẻ mã này cho bất kỳ ai."', () => {
    expect(mssOtpText('482913')).toContain(`có hiệu lực trong ${minutes} phút`);
    expect(mssOtpText('482913')).toContain('Đừng chia sẻ mã này cho bất kỳ ai.');
    expect(mssOtpInviteText('482913')).toContain(`dùng trong ${minutes} phút`);
  });
  it('lời mời kết bạn: xưng Tubu Tree (không "shop"), ≤150 ký tự, có dãy 4+ chữ số liền', () => {
    const t = mssOtpInviteText('482913');
    expect(t).not.toMatch(/shop/i);
    expect(t).toContain('Đồng ý kết bạn để Tubu Tree gửi lại mã.');
    expect(t.length).toBeLessThanOrEqual(150);
    expect(t).toMatch(/\d{4,}/);
  });
});
