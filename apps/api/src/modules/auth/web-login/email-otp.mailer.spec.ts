import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { MailTransport, MailTransportFactory } from '../../ops/smtp-transport';
import { EMAIL_OTP_PRIMARY_TIMEOUT_MS, EMAIL_OTP_SEND_TIMEOUT_MS, EmailOtpMailer } from './email-otp.mailer';
import { RESEND_API_URL, resolveOtpMailPlan } from './email-otp.providers';
import { emailLoginConfigured } from './web-login-config';
import type { WebLoginFetch } from './web-login-fetch';

const SMTP = { SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '587', SMTP_USER: 'tubutree@gmail.com', SMTP_PASS: 'app-pass', SMTP_FROM: 'Tubu Tree <tubutree@gmail.com>' };
const RESEND = { EMAIL_OTP_PROVIDER: 'resend', RESEND_API_KEY: 're_test_key', EMAIL_OTP_FROM: 'Tubu Tree <ma@mail.tubutree.com>' };

function makeMailer(env: Record<string, string>, opts: { resendStatus?: number | 'network'; smtpFails?: boolean } = {}) {
  const smtpSent: Parameters<MailTransport['sendMail']>[0][] = [];
  const factory: MailTransportFactory = jest.fn(() => ({
    sendMail: jest.fn(async (m) => {
      if (opts.smtpFails) throw new Error(`535 auth failed for message ${m.subject}`);
      smtpSent.push(m);
    }),
    close: jest.fn(),
  }));
  const resendCalls: { url: string; headers: Record<string, string>; body: Record<string, unknown>; hasSignal: boolean }[] = [];
  const fetchImpl: WebLoginFetch = jest.fn(async (url, init) => {
    resendCalls.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown>, hasSignal: Boolean(init.signal) });
    if (opts.resendStatus === 'network') throw new Error('getaddrinfo ENOTFOUND api.resend.com');
    const status = opts.resendStatus ?? 200;
    return { ok: status < 400, status, text: async () => (status < 400 ? '{"id":"e1"}' : JSON.stringify({ statusCode: status, name: 'validation_error', message: `rejected ${JSON.stringify(resendCalls.at(-1)?.body.to)}` })) };
  });
  const config = { get: (k: string) => env[k] ?? '' } as unknown as ConfigService<never, true>;
  return { mailer: new EmailOtpMailer(config, factory, fetchImpl), smtpSent, resendCalls, factory, fetchImpl };
}

describe('resolveOtpMailPlan — chọn nhà gửi theo env', () => {
  it.each([
    [{}, []],
    [SMTP, ['smtp']],
    [{ ...SMTP, EMAIL_OTP_PROVIDER: 'smtp' }, ['smtp']],
    [{ ...SMTP, ...RESEND }, ['resend', 'smtp']],
    [RESEND, ['resend']],
    [{ ...SMTP, ...RESEND, EMAIL_OTP_PROVIDER: ' Resend ' }, ['resend', 'smtp']],
  ])('%j → %j', (env, order) => {
    expect(resolveOtpMailPlan(env).order).toEqual(order);
    expect(resolveOtpMailPlan(env).problem).toBeNull();
    expect(emailLoginConfigured(env)).toBe(order.length > 0);
  });

  it.each([
    [{ ...SMTP, ...RESEND, RESEND_API_KEY: '' }, 'RESEND_API_KEY'],
    [{ ...SMTP, ...RESEND, EMAIL_OTP_FROM: '' }, 'EMAIL_OTP_FROM'],
    [{ ...SMTP, ...RESEND, EMAIL_OTP_FROM: 'không phải email' }, 'EMAIL_OTP_FROM'],
    [{ ...SMTP, EMAIL_OTP_PROVIDER: 'ses' }, 'không hợp lệ'],
  ])('chọn Resend mà thiếu/sai (%j): quay về SMTP như cũ, báo lý do có %s', (env, hint) => {
    const plan = resolveOtpMailPlan(env);
    expect(plan.order).toEqual(['smtp']);
    expect(plan.problem).toContain(hint);
  });
});

describe('EmailOtpMailer', () => {
  it('mặc định SMTP: gửi đúng người nhận, người gửi, tiêu đề có mã, không gọi Resend', async () => {
    const { mailer, smtpSent, fetchImpl } = makeMailer(SMTP);
    expect(mailer.configured()).toBe(true);
    expect(mailer.providerOrder()).toEqual(['smtp']);
    await mailer.send('khach@gmail.com', '123456');
    expect(smtpSent).toHaveLength(1);
    expect(smtpSent[0]).toMatchObject({ to: ['khach@gmail.com'], from: { name: 'Tubu Tree', address: 'tubutree@gmail.com' }, subject: '123456 là mã đăng nhập Tubu Tree của bạn' });
    expect(smtpSent[0]!.headers['Auto-Submitted']).toBe('auto-generated');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('Resend: một lệnh POST có khoá, người gửi trên tên miền riêng, có hạn chờ; không đụng SMTP', async () => {
    const { mailer, resendCalls, smtpSent } = makeMailer({ ...SMTP, ...RESEND });
    await mailer.send('khach@gmail.com', '654321');
    expect(resendCalls).toHaveLength(1);
    const call = resendCalls[0]!;
    expect(call.url).toBe(RESEND_API_URL);
    expect(call.headers).toMatchObject({ Authorization: 'Bearer re_test_key', 'Content-Type': 'application/json' });
    expect(call.hasSignal).toBe(true);
    expect(call.body).toMatchObject({ from: '"Tubu Tree" <ma@mail.tubutree.com>', to: ['khach@gmail.com'], subject: '654321 là mã đăng nhập Tubu Tree của bạn' });
    expect(String(call.body.html)).toContain('654321');
    expect(call.body.headers).toMatchObject({ 'Auto-Submitted': 'auto-generated' });
    expect(smtpSent).toHaveLength(0);
  });

  it.each([[500], [429], ['network' as const]])('Resend lỗi (%s): gửi lại cùng mã qua SMTP, ghi cảnh báo không chứa mã', async (status) => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { mailer, smtpSent, resendCalls } = makeMailer({ ...SMTP, ...RESEND }, { resendStatus: status });
    await mailer.send('khach@gmail.com', '777888');
    expect(resendCalls).toHaveLength(1);
    expect(smtpSent).toHaveLength(1);
    expect(smtpSent[0]!.subject).toContain('777888');
    const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('smtp');
    expect(logged).toContain('kh***@gmail.com');
    expect(logged).not.toContain('777888');
    warn.mockRestore();
  });

  it('cả Resend lẫn SMTP lỗi: ném một lỗi gộp, không chứa mã', async () => {
    const { mailer } = makeMailer({ ...SMTP, ...RESEND }, { resendStatus: 500, smtpFails: true });
    const err = await mailer.send('khach@gmail.com', '246810').catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('resend lỗi');
    expect((err as Error).message).toContain('smtp lỗi');
    expect((err as Error).message).not.toContain('246810');
  });

  it('chỉ Resend (không SMTP dự phòng): lỗi thì ném, không thử gì thêm', async () => {
    const { mailer, factory } = makeMailer(RESEND, { resendStatus: 422 });
    const err = await mailer.send('khach@gmail.com', '135790').catch((e: Error) => e);
    expect((err as Error).message).toContain('Resend trả HTTP 422 (validation_error)');
    // Thân lỗi Resend chép địa chỉ người nhận; lỗi này đi vào log nên không được mang theo địa chỉ.
    expect((err as Error).message).not.toContain('khach@gmail.com');
    expect(factory).not.toHaveBeenCalled();
  });

  it('chưa có nhà gửi nào: configured=false, send ném lỗi', async () => {
    const { mailer } = makeMailer({});
    expect(mailer.configured()).toBe(false);
    await expect(mailer.send('khach@gmail.com', '111222')).rejects.toThrow('Chưa có nhà gửi');
  });

  it('chọn Resend mà thiếu khoá: dùng SMTP, cảnh báo một lần', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { mailer, smtpSent, fetchImpl } = makeMailer({ ...SMTP, EMAIL_OTP_PROVIDER: 'resend' });
    await mailer.send('a@x.com', '123123');
    await mailer.send('b@x.com', '321321');
    expect(smtpSent).toHaveLength(2);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain('RESEND_API_KEY');
    warn.mockRestore();
  });

  it('nhà gửi chính chờ ngắn hơn khi còn nhà dự phòng, để tổng thời gian khách chờ không gấp đôi', () => {
    expect(EMAIL_OTP_PRIMARY_TIMEOUT_MS).toBeLessThan(EMAIL_OTP_SEND_TIMEOUT_MS);
    expect(EMAIL_OTP_PRIMARY_TIMEOUT_MS + EMAIL_OTP_SEND_TIMEOUT_MS).toBeLessThanOrEqual(25_000);
  });
});
