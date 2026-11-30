import { OPS_EMAIL_KEYS, parseEmailSender, resolveSmtpSenderConfig, type OpsEmailSender, type SmtpSenderConfig } from '../../../config/ops-email-config';
import { AUTO_MAIL_HEADERS, withTimeout, type MailTransport, type MailTransportFactory } from '../../ops/smtp-transport';
import { postJson, type WebLoginFetch } from './web-login-fetch';

/** Một thư mã đăng nhập đã dựng xong (emailOtpMessage) kèm người nhận. */
export interface OtpMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type OtpMailProviderName = 'resend' | 'smtp';

/** Một nhà gửi thư. Ném lỗi khi không gửi được; lời lỗi có thể kèm thân trả về của nhà gửi (người gọi che mã trước khi ghi log). */
export interface OtpMailProvider {
  readonly name: OtpMailProviderName;
  send(mail: OtpMail, timeoutMs: number): Promise<void>;
}

export const OTP_MAIL_ENV_KEYS = ['EMAIL_OTP_PROVIDER', 'RESEND_API_KEY', 'EMAIL_OTP_FROM'] as const;
export const RESEND_API_URL = 'https://api.resend.com/emails';

type EnvLike = Record<string, unknown>;
const read = (env: EnvLike, k: string) => (typeof env[k] === 'string' ? (env[k] as string).trim() : '');

type ReadySmtp = Extract<SmtpSenderConfig, { state: 'ready' }>;

export interface OtpMailPlan {
  /** Thứ tự thử: nhà gửi đầu là chính, nhà sau chỉ dùng khi nhà trước lỗi. Rỗng = chưa gửi được thư mã đăng nhập. */
  order: OtpMailProviderName[];
  resend: { apiKey: string; from: OpsEmailSender } | null;
  smtp: ReadySmtp | null;
  /** Đã chọn EMAIL_OTP_PROVIDER mà không dùng được (thiếu khoá, giá trị lạ): lý do để ghi cảnh báo; null khi ổn. */
  problem: string | null;
}

/**
 * Chọn nhà gửi thư mã đăng nhập theo env. Mặc định (trống hoặc `smtp`) là SMTP như cũ. `resend` thì gửi qua Resend trước, Resend lỗi
 * thì gửi lại qua SMTP nếu SMTP sẵn sàng. Chọn `resend` mà thiếu RESEND_API_KEY hay EMAIL_OTP_FROM sai thì quay về SMTP và báo `problem`,
 * không làm hỏng đăng nhập đang chạy.
 */
export function resolveOtpMailPlan(env: EnvLike): OtpMailPlan {
  const smtpCfg = resolveSmtpSenderConfig(Object.fromEntries(OPS_EMAIL_KEYS.map((k) => [k, env[k]])));
  const smtp = smtpCfg.state === 'ready' ? smtpCfg : null;
  const choice = read(env, 'EMAIL_OTP_PROVIDER').toLowerCase();
  let resend: OtpMailPlan['resend'] = null;
  let problem: string | null = null;
  if (choice === 'resend') {
    const apiKey = read(env, 'RESEND_API_KEY');
    const fromRaw = read(env, 'EMAIL_OTP_FROM');
    const from = fromRaw ? parseEmailSender(fromRaw) : null;
    if (!apiKey) problem = 'EMAIL_OTP_PROVIDER=resend nhưng RESEND_API_KEY còn trống';
    else if (!from) problem = 'EMAIL_OTP_PROVIDER=resend nhưng EMAIL_OTP_FROM trống hoặc sai dạng (vd Tubu Tree <ma@mail.tubutree.com>)';
    else resend = { apiKey, from };
  } else if (choice && choice !== 'smtp') {
    problem = `EMAIL_OTP_PROVIDER="${choice}" không hợp lệ (chỉ nhận smtp hoặc resend)`;
  }
  const order: OtpMailProviderName[] = [];
  if (resend) order.push('resend');
  if (smtp) order.push('smtp');
  return { order, resend, smtp, problem };
}

/** Tên hiển thị đặt trong nháy kép (dấu phẩy hay chấm trong tên không làm hỏng địa chỉ người gửi). */
function formatSender(from: OpsEmailSender, fallbackName: string): string {
  const name = (from.name ?? fallbackName).replace(/["\\\r\n]/g, '');
  return `"${name}" <${from.address}>`;
}

/** Resend: một lệnh HTTPS, không cần thư viện. https://resend.com/docs/api-reference/emails/send-email */
export class ResendOtpProvider implements OtpMailProvider {
  readonly name = 'resend' as const;

  constructor(
    private readonly apiKey: string,
    private readonly from: OpsEmailSender,
    private readonly fetchImpl: WebLoginFetch,
  ) {}

  async send(mail: OtpMail, timeoutMs: number): Promise<void> {
    const res = await postJson(
      this.fetchImpl,
      RESEND_API_URL,
      { Authorization: `Bearer ${this.apiKey}` },
      {
        from: formatSender(this.from, 'Tubu Tree'),
        to: [mail.to],
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        headers: { ...AUTO_MAIL_HEADERS },
      },
      timeoutMs,
    );
    if (!res.ok) throw new Error(`Resend trả HTTP ${res.status}${resendErrorName(res.text)}`);
  }
}

/** Chỉ lấy `name` (vd. "validation_error") từ thân lỗi Resend: `message` có thể chép nguyên địa chỉ người nhận vào log. */
function resendErrorName(body: string): string {
  try {
    const name = (JSON.parse(body) as { name?: unknown } | null)?.name;
    return typeof name === 'string' && /^[a-z_]{1,40}$/.test(name) ? ` (${name})` : '';
  } catch {
    return '';
  }
}

/** SMTP như trước (cùng SMTP_* với email báo động vận hành): mỗi thư một kết nối, đóng ngay sau khi gửi. */
export class SmtpOtpProvider implements OtpMailProvider {
  readonly name = 'smtp' as const;

  constructor(
    private readonly cfg: ReadySmtp,
    private readonly factory: MailTransportFactory,
  ) {}

  async send(mail: OtpMail, timeoutMs: number): Promise<void> {
    let transport: MailTransport | undefined;
    try {
      transport = this.factory(this.cfg.smtp);
      await withTimeout(
        transport.sendMail({
          from: { name: this.cfg.from.name ?? 'Tubu Tree', address: this.cfg.from.address },
          to: [mail.to],
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
          headers: { ...AUTO_MAIL_HEADERS },
        }),
        timeoutMs,
      );
    } finally {
      try {
        transport?.close();
      } catch {
        /* đóng kết nối là dọn dẹp, không đổi kết quả gửi */
      }
    }
  }
}
