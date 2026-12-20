import { Logger } from '@nestjs/common';
import { maskPhone } from './phone-otp.rules';
import { MssBridgeSender, ZnsOtpSender } from './phone-otp.channels';

/**
 * Cổng gửi mã đăng nhập bằng số điện thoại (W300, TB-71). Kênh thật: ZnsOtpSender (Zalo OA) và MssBridgeSender (qua MSS), chọn bằng PHONE_OTP_CHANNEL, xem phone-otp.channels.ts;
 * bản giả và bản ZNS nháp KHÔNG gọi mạng. Cố ý KHÔNG nối vào apps/zalo-bridge (bridge CSKH dùng chung): nhắn người lạ bằng tài khoản cá nhân có thể trái điều khoản Zalo
 * và làm khoá tài khoản CSKH.
 */
export interface PhoneOtpSendResult {
  /**
   * Tin đã tới tay nhà gửi chưa. `false` = nhà gửi báo số không nhận được (không có Zalo, chưa kết bạn...). Service coi hai kết quả như nhau với khách
   * (cùng một phản hồi, cùng một lượt tính trần) để không ai dò được số nào có Zalo.
   */
  delivered: boolean;
  /** Chỉ kênh MSS mới biết: tin thường, lời mời kết bạn hay cả hai. MSS cũ không báo thì bỏ trống (web giữ chữ cũ). */
  zaloDelivery?: PhoneOtpZaloDelivery;
}

export type PhoneOtpZaloDelivery = 'message' | 'invite' | 'invite_and_message';

/**
 * Mục đích của mã: đăng nhập (W300) hay gắn số vào tài khoản đang đăng nhập (tubu-r60). Tin gửi đi phải nói đúng mục đích: mã gắn số mang chữ "Mã đăng nhập"
 * thì người nhận dễ bị dụ đọc mã cho kẻ đang gắn số của họ vào tài khoản khác.
 */
export type PhoneOtpPurpose = 'login' | 'link';

export interface PhoneOtpSender {
  readonly name: string;
  /** true = kênh nhắn từ Zalo cá nhân của shop: Turnstile bắt buộc, fail-closed (phone-otp.service.ts). */
  readonly requiresCaptcha?: boolean;
  /**
   * Ném lỗi khi nhà gửi hỏng hay chưa cấu hình (không phụ thuộc số); số không nhận được tin thì trả `delivered:false`, không ném. Kênh không có chữ riêng cho
   * `purpose` (ZNS thiếu mẫu gắn số) thì ném PhoneOtpSenderUnavailableError, không gửi chữ của mục đích khác.
   */
  send(phoneE164: string, code: string, purpose?: PhoneOtpPurpose): Promise<PhoneOtpSendResult>;
  /**
   * Tin báo về chính số vừa được gắn vào một tài khoản (tubu-r60): "không phải bạn thì nhắn Tubu Tree". Trả false khi kênh chưa gửi được loại tin này
   * (MSS chưa có route tin thường; ZNS thiếu mẫu báo). Không ném vì lỗi của nhà gửi: việc gắn đã xong.
   */
  sendLinkedNotice?(phoneE164: string): Promise<boolean>;
}

export const PHONE_OTP_SENDER = Symbol('PHONE_OTP_SENDER');

/** Nhà gửi chưa dùng được (chưa cấu hình / bản nháp): lỗi của MỌI số, nên khách thấy "đang tạm ngưng", không lộ gì về số. */
export class PhoneOtpSenderUnavailableError extends Error {}

/**
 * Không biết tin đã đi hay chưa (hết hạn chờ, đứt kết nối giữa chừng): nhà gửi có thể đã gửi và tính phí. Service GIỮ mã và trả như thành công, KHÔNG cancel:
 * cancel sẽ xoá mã trong khi khách đã nhận tin, rồi nhập mã thì gặp "hết hạn".
 */
export class PhoneOtpDeliveryUncertainError extends Error {}

/**
 * Nhà gửi chạy bình thường nhưng chắc chắn chưa có gì tới tay khách (MSS báo `failed`, hoặc `retry_later` vì chạm trần riêng của MSS). Service huỷ mã,
 * trả lại lượt và chỉ khách sang đăng nhập bằng Email; khác Unavailable ở chỗ khách được báo rõ lối đi thay vì "tạm ngưng".
 */
export class PhoneOtpUndeliverableError extends Error {
  /**
   * `not_delivered`: MSS đã tra số này và báo không tới (hoặc trả giá trị lạ). `zone_busy`: khoá gửi / trần tra số của CẢ vùng MSS, không nói gì về số của khách,
   * nên service hoàn trần theo số và giãn cách, chỉ giữ trần IP và tổng ngày.
   */
  constructor(
    message: string,
    readonly reason: 'not_delivered' | 'zone_busy' = 'not_delivered',
  ) {
    super(message);
  }
}

export interface FakeSentMessage {
  to: string;
  code: string;
  purpose: PhoneOtpPurpose;
}

/**
 * Bản giả cho test và máy dev: ghi tin vào bộ nhớ, ghi log số đã che và KHÔNG ghi mã khi chạy production. `undeliverable` mô phỏng số không nhận được tin.
 * Không bao giờ được nối ở production (xem phoneOtpSenderFor).
 */
export class FakePhoneOtpSender implements PhoneOtpSender {
  readonly name = 'fake';
  readonly sent: FakeSentMessage[] = [];
  readonly notices: string[] = [];
  private readonly logger = new Logger(FakePhoneOtpSender.name);

  constructor(private readonly opts: { undeliverable?: ReadonlySet<string>; logCode?: boolean } = {}) {}

  async send(to: string, code: string, purpose: PhoneOtpPurpose = 'login'): Promise<PhoneOtpSendResult> {
    if (this.opts.undeliverable?.has(to)) return { delivered: false };
    this.sent.push({ to, code, purpose });
    this.logger.log(`[fake] mã OTP (${purpose}) gửi tới ${maskPhone(`0${to.slice(3)}`)}${this.opts.logCode ? `: ${code}` : ''}`);
    return { delivered: true };
  }

  async sendLinkedNotice(to: string): Promise<boolean> {
    this.notices.push(to);
    this.logger.log(`[fake] tin báo đã gắn số gửi tới ${maskPhone(`0${to.slice(3)}`)}`);
    return true;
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

export type PhoneOtpChannel = 'fake' | 'mss' | 'zns';

/** Kênh gửi mã: PHONE_OTP_CHANNEL (fake | mss | zns), mặc định fake. Giá trị lạ coi như fake. */
export function phoneOtpChannelOf(env: { PHONE_OTP_CHANNEL?: string; PHONE_OTP_SENDER?: string }): PhoneOtpChannel {
  const v = (env.PHONE_OTP_CHANNEL ?? '').trim().toLowerCase();
  return v === 'mss' || v === 'zns' ? v : 'fake';
}

/** Bản giả (ghi mã vào log) phải được bật RÕ: PHONE_OTP_CHANNEL=fake hoặc tên cũ PHONE_OTP_SENDER=fake. Không đặt gì = kênh fake nhưng KHÔNG gửi, không ghi mã (ZNS nháp). */
export function phoneOtpFakeRequested(env: { PHONE_OTP_CHANNEL?: string; PHONE_OTP_SENDER?: string }): boolean {
  const channel = (env.PHONE_OTP_CHANNEL ?? '').trim().toLowerCase();
  // Tên cũ chỉ có hiệu lực khi PHONE_OTP_CHANNEL để trống: kênh gõ sai + biến cũ còn sót không được âm thầm bật bản giả.
  if (channel === '') return (env.PHONE_OTP_SENDER ?? '').trim().toLowerCase() === 'fake';
  return channel === 'fake';
}

export type PhoneOtpSenderEnv = {
  PHONE_OTP_CHANNEL?: string;
  PHONE_OTP_SENDER?: string;
  PHONE_OTP_ZNS_TEMPLATE_ID?: string;
  /** Mẫu ZNS riêng cho mã gắn số (tubu-r60), tham số `otp`. Thiếu thì kênh ZNS không gửi mã gắn số. */
  PHONE_OTP_ZNS_LINK_TEMPLATE_ID?: string;
  /** Mẫu ZNS báo "số này vừa gắn vào một tài khoản" (tubu-r60), tham số `time`. Thiếu thì không gửi tin báo. */
  PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID?: string;
  NODE_ENV?: string;
};

export function isZnsTemplateId(v: string | undefined): boolean {
  return /^\d{1,20}$/.test((v ?? '').trim());
}

export interface PhoneOtpSenderDeps {
  mss?: ConstructorParameters<typeof MssBridgeSender>[0];
  zns?: ConstructorParameters<typeof ZnsOtpSender>[0];
}

/**
 * Chọn nhà gửi theo env. Bản giả chỉ khi được bật rõ VÀ ngoài production (không đặt gì, hoặc ở production, kênh fake = ZNS nháp, không gửi gì). Kênh mss/zns thiếu phụ thuộc hay thiếu cấu hình
 * (MSS chưa đủ biến, ZNS thiếu PHONE_OTP_ZNS_TEMPLATE_ID) cũng rơi về ZNS nháp: bật cờ nhầm không gửi tin ra ngoài và phoneLoginConfigured trả false.
 */
export function phoneOtpSenderFor(
  env: PhoneOtpSenderEnv,
  deps: PhoneOtpSenderDeps = {},
): PhoneOtpSender {
  const channel = phoneOtpChannelOf(env);
  if (channel === 'mss' && deps.mss?.isConfigured()) return new MssBridgeSender(deps.mss);
  if (channel === 'zns' && deps.zns && isZnsTemplateId(env.PHONE_OTP_ZNS_TEMPLATE_ID)) {
    return new ZnsOtpSender(deps.zns, env.PHONE_OTP_ZNS_TEMPLATE_ID!.trim(), {
      link: isZnsTemplateId(env.PHONE_OTP_ZNS_LINK_TEMPLATE_ID) ? env.PHONE_OTP_ZNS_LINK_TEMPLATE_ID!.trim() : '',
      linkedNotice: isZnsTemplateId(env.PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID) ? env.PHONE_OTP_ZNS_LINKED_NOTICE_TEMPLATE_ID!.trim() : '',
    });
  }
  if (channel === 'fake' && phoneOtpFakeRequested(env) && env.NODE_ENV !== 'production') return new FakePhoneOtpSender({ logCode: true });
  return new ZnsPhoneOtpSender();
}
