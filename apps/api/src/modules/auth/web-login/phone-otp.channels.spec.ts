import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { MssClient, type MssFetch } from '../../integrations/mss/mss.client';
import { readMssEnv } from '../../integrations/mss/mss-config';
import { ZnsClient } from '../../integrations/zns/zns.client';
import { MssBridgeSender, mssOtpInviteText, ZnsOtpSender, localPhoneOf, mssOtpText } from './phone-otp.channels';
import { FakePhoneOtpSender, PhoneOtpDeliveryUncertainError, PhoneOtpSenderUnavailableError, ZnsPhoneOtpSender, phoneOtpChannelOf, phoneOtpSenderFor } from './phone-otp.sender';
import { phoneLoginConfigured, phoneOtpChannelReady } from './web-login-config';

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
    ['retry_later', json(200, { status: 'retry_later', retryLater: true, retryAfterSeconds: 120 })],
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
