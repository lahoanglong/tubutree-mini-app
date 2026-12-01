import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.validation';
import { OPS_EMAIL_KEYS } from '../../../config/ops-email-config';
import { defaultMailTransportFactory, OPS_MAIL_TRANSPORT, type MailTransportFactory } from '../../ops/smtp-transport';
import { OTP_MAIL_ENV_KEYS, ResendOtpProvider, resolveOtpMailPlan, SmtpOtpProvider, type OtpMailPlan, type OtpMailProvider, type OtpMailProviderName } from './email-otp.providers';
import { EMAIL_OTP_TTL_MS, maskEmail } from './email-otp.rules';
import { defaultWebLoginFetch, WEB_LOGIN_FETCH, type WebLoginFetch } from './web-login-fetch';

/** Thư mã đăng nhập phải tới nhanh hoặc báo lỗi nhanh: khách đang chờ trên màn nhập mã. */
export const EMAIL_OTP_SEND_TIMEOUT_MS = 15_000;
/** Nhà gửi chính khi còn nhà dự phòng phía sau: chờ ngắn hơn để tổng thời gian khách chờ không gấp đôi. */
export const EMAIL_OTP_PRIMARY_TIMEOUT_MS = 8_000;

export interface EmailOtpMessage {
  subject: string;
  text: string;
  html: string;
}

/** Thư ngắn, một việc: mã to dễ đọc, hạn dùng, câu bỏ qua nếu không phải mình. Không có link (khách không phải bấm gì, khó giả mạo). */
export function emailOtpMessage(code: string): EmailOtpMessage {
  const minutes = Math.round(EMAIL_OTP_TTL_MS / 60_000);
  const subject = `${code} là mã đăng nhập Tubu Tree của bạn`;
  const text = [
    'Chào bạn,',
    '',
    `Mã đăng nhập Tubu Tree của bạn: ${code}`,
    `Mã dùng một lần, hết hạn sau ${minutes} phút.`,
    '',
    'Nếu bạn không yêu cầu đăng nhập, hãy bỏ qua thư này. Tubu Tree không bao giờ hỏi mã này qua điện thoại hay tin nhắn.',
    '',
    'Tubu Tree',
  ].join('\n');
  const html = [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1c1917;max-width:480px;margin:0 auto;padding:24px 16px">',
    '<p style="margin:0 0 4px;font-size:18px;font-weight:bold;color:#14532d">Tubu Tree</p>',
    '<p style="margin:0 0 16px">Mã đăng nhập của bạn:</p>',
    `<p style="margin:0 0 16px;font-size:32px;font-weight:bold;letter-spacing:8px;color:#14532d">${code}</p>`,
    `<p style="margin:0 0 16px">Mã dùng một lần, hết hạn sau ${minutes} phút.</p>`,
    '<p style="margin:0;font-size:13px;color:#57534e">Nếu bạn không yêu cầu đăng nhập, hãy bỏ qua thư này. Tubu Tree không bao giờ hỏi mã này qua điện thoại hay tin nhắn.</p>',
    '</div>',
  ].join('');
  return { subject, text, html };
}

/** Che mọi dãy 6 số: lời lỗi của nhà gửi có thể kèm nguyên thư bị từ chối, mã không bao giờ được vào log. */
const hideCodes = (s: string) => s.replace(/\d{6}/g, '******');

/**
 * Gửi thư mã đăng nhập qua nhà gửi chọn bằng env (email-otp.providers.ts): mặc định SMTP chung với email báo động vận hành; `resend`
 * thì Resend trước, lỗi thì SMTP. Không cần OPS_ALERT_EMAIL_TO.
 */
@Injectable()
export class EmailOtpMailer {
  private readonly logger = new Logger(EmailOtpMailer.name);
  private readonly factory: MailTransportFactory;
  private readonly fetchImpl: WebLoginFetch;
  /** Lý do cấu hình nhà gửi đã báo (mỗi lý do một lần mỗi tiến trình). */
  private reportedProblem: string | null = null;

  constructor(
    private readonly config: ConfigService<Env, true>,
    @Optional() @Inject(OPS_MAIL_TRANSPORT) factory?: MailTransportFactory,
    @Optional() @Inject(WEB_LOGIN_FETCH) fetchImpl?: WebLoginFetch,
  ) {
    this.factory = factory ?? defaultMailTransportFactory;
    this.fetchImpl = fetchImpl ?? defaultWebLoginFetch;
  }

  private plan(): OtpMailPlan {
    const keys = [...OPS_EMAIL_KEYS, ...OTP_MAIL_ENV_KEYS];
    const plan = resolveOtpMailPlan(Object.fromEntries(keys.map((k) => [k, this.config.get(k, { infer: true })])));
    if (plan.problem && plan.problem !== this.reportedProblem) {
      this.reportedProblem = plan.problem;
      this.logger.warn(`Nhà gửi thư mã đăng nhập: ${plan.problem}; ${plan.order.length ? `dùng ${plan.order.join(' → ')}` : 'chưa gửi được thư'}`);
    }
    return plan;
  }

  private providers(plan: OtpMailPlan): OtpMailProvider[] {
    return plan.order.map((name) => (name === 'resend' ? new ResendOtpProvider(plan.resend!.apiKey, plan.resend!.from, this.fetchImpl) : new SmtpOtpProvider(plan.smtp!, this.factory)));
  }

  configured(): boolean {
    return this.plan().order.length > 0;
  }

  /** Thứ tự nhà gửi đang dùng (nhà đầu là chính), cho log và kiểm tra. */
  providerOrder(): OtpMailProviderName[] {
    return this.plan().order;
  }

  /**
   * Thử lần lượt từng nhà gửi; nhà trước lỗi thì gửi lại qua nhà sau (cùng một mã). Ném lỗi khi chưa cấu hình hoặc mọi nhà đều hỏng;
   * người gọi quyết định trả gì cho khách. Lỗi không bao giờ chứa mã.
   */
  async send(to: string, code: string): Promise<void> {
    const list = this.providers(this.plan());
    if (list.length === 0) throw new Error('Chưa có nhà gửi thư mã đăng nhập (SMTP hoặc Resend)');
    const msg = emailOtpMessage(code);
    const failures: string[] = [];
    for (const [i, provider] of list.entries()) {
      const timeoutMs = i < list.length - 1 ? EMAIL_OTP_PRIMARY_TIMEOUT_MS : EMAIL_OTP_SEND_TIMEOUT_MS;
      try {
        await provider.send({ to, ...msg }, timeoutMs);
        if (failures.length > 0) this.logger.warn(`Thư mã tới ${maskEmail(to)} đã gửi qua ${provider.name} sau khi ${failures.join('; ')}`);
        return;
      } catch (err) {
        failures.push(`${provider.name} lỗi: ${hideCodes(err instanceof Error ? err.message : String(err))}`);
      }
    }
    throw new Error(failures.join('; '));
  }
}
