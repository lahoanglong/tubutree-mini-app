import { Logger } from '@nestjs/common';
import { maskPhone } from './phone-otp.rules';

/**
 * Cổng gửi mã đăng nhập bằng số điện thoại (W300). Kênh thật (ZNS qua Zalo OA hoặc bridge riêng) do chủ chốt ở LOGIN-5; đêm này chỉ có bản giả và bản
 * ZNS nháp KHÔNG gọi mạng. Cố ý KHÔNG nối vào apps/zalo-bridge (bridge CSKH dùng chung): nhắn người lạ bằng tài khoản cá nhân có thể trái điều khoản Zalo
 * và làm khoá tài khoản CSKH.
 */
export interface PhoneOtpSendResult {
  /**
   * Tin đã tới tay nhà gửi chưa. `false` = nhà gửi báo số không nhận được (không có Zalo, chưa kết bạn...). Service coi hai kết quả như nhau với khách
   * (cùng một phản hồi, cùng một lượt tính trần) để không ai dò được số nào có Zalo.
   */
  delivered: boolean;
}

export interface PhoneOtpSender {
  readonly name: string;
  /** Ném lỗi khi nhà gửi hỏng hay chưa cấu hình (không phụ thuộc số); số không nhận được tin thì trả `delivered:false`, không ném. */
  send(phoneE164: string, code: string): Promise<PhoneOtpSendResult>;
}

export const PHONE_OTP_SENDER = Symbol('PHONE_OTP_SENDER');

/** Nhà gửi chưa dùng được (chưa cấu hình / bản nháp): lỗi của MỌI số, nên khách thấy "đang tạm ngưng", không lộ gì về số. */
export class PhoneOtpSenderUnavailableError extends Error {}

export interface FakeSentMessage {
  to: string;
  code: string;
}

/**
 * Bản giả cho test và máy dev: ghi tin vào bộ nhớ, ghi log số đã che và KHÔNG ghi mã khi chạy production. `undeliverable` mô phỏng số không nhận được tin.
 * Không bao giờ được nối ở production (xem phoneOtpSenderFor).
 */
export class FakePhoneOtpSender implements PhoneOtpSender {
  readonly name = 'fake';
  readonly sent: FakeSentMessage[] = [];
  private readonly logger = new Logger(FakePhoneOtpSender.name);

  constructor(private readonly opts: { undeliverable?: ReadonlySet<string>; logCode?: boolean } = {}) {}

  async send(to: string, code: string): Promise<PhoneOtpSendResult> {
    if (this.opts.undeliverable?.has(to)) return { delivered: false };
    this.sent.push({ to, code });
    this.logger.log(`[fake] mã OTP gửi tới ${maskPhone(`0${to.slice(3)}`)}${this.opts.logCode ? `: ${code}` : ''}`);
    return { delivered: true };
  }
}

export interface ZnsOtpConfig {
  /** Mã mẫu ZNS OTP đã được Zalo duyệt (chủ cấp qua Quản trị, LOGIN-5). */
  templateId: string;
}

/** Thân yêu cầu ZNS một tin OTP: số 84xxxxxxxxx, mã mẫu, tham số `otp`. https://developers.zalo.me/docs/zalo-notification-service/ */
export function buildZnsOtpPayload(cfg: ZnsOtpConfig, e164: string, code: string): { phone: string; template_id: string; template_data: { otp: string } } {
  return { phone: e164.replace(/^\+/, ''), template_id: cfg.templateId, template_data: { otp: code } };
}

/**
 * ZNS (Zalo OA) NHÁP: chỉ dựng được thân yêu cầu, KHÔNG gọi mạng. `send` luôn ném PhoneOtpSenderUnavailableError cho tới khi LOGIN-5 hoàn thiện
 * (cần chủ chọn kênh, Zalo duyệt mẫu OTP, khoá và OA do chủ cấp). Có chủ đích để đặt PHONE_OTP_ENABLED=true khi chưa có kênh thật không gửi nhầm ra ngoài.
 */
export class ZnsPhoneOtpSender implements PhoneOtpSender {
  readonly name = 'zns-draft';

  constructor(private readonly cfg: ZnsOtpConfig | null = null) {}

  payloadFor(e164: string, code: string): ReturnType<typeof buildZnsOtpPayload> | null {
    return this.cfg ? buildZnsOtpPayload(this.cfg, e164, code) : null;
  }

  async send(_phoneE164: string, _code: string): Promise<PhoneOtpSendResult> {
    throw new PhoneOtpSenderUnavailableError('ZNS OTP chưa hoàn thiện (LOGIN-5): chưa gửi tin nào');
  }
}

/**
 * Chọn nhà gửi theo env: bản giả chỉ khi PHONE_OTP_SENDER=fake VÀ không phải production; mọi trường hợp khác là ZNS nháp (không gửi gì).
 */
export function phoneOtpSenderFor(env: { PHONE_OTP_SENDER?: string; NODE_ENV?: string }): PhoneOtpSender {
  if ((env.PHONE_OTP_SENDER ?? '').trim().toLowerCase() === 'fake' && env.NODE_ENV !== 'production') return new FakePhoneOtpSender({ logCode: true });
  return new ZnsPhoneOtpSender();
}
