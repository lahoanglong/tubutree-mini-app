import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { MssRequestError, type MssClient } from '../../integrations/mss/mss.client';
import type { ZnsClient } from '../../integrations/zns/zns.client';
import { znsRejectedHttpStatus } from '../../integrations/zns/zns-result';
import { EMAIL_OTP_TTL_MS } from './email-otp.rules';
import { PhoneOtpDeliveryUncertainError, PhoneOtpSenderUnavailableError, type PhoneOtpSendResult, type PhoneOtpSender } from './phone-otp.sender';

/**
 * Hai kênh gửi mã đăng nhập bằng SĐT (TB-71). Quy tắc chung: mã OTP chỉ nằm trong thân gửi đi (tin nhắn / template_data), KHÔNG vào log, thông báo lỗi
 * hay khoá idempotency. Số không nhận được tin → `delivered:false`; nhà gửi hỏng hay chưa cấu hình (lỗi của MỌI số) → ném PhoneOtpSenderUnavailableError.
 */

/** SĐT nội địa 0xxxxxxxxx từ dạng +84xxxxxxxxx mà service truyền vào (MSS và ZNS đều nhận dạng nội địa). */
export function localPhoneOf(phoneE164: string): string {
  return /^\+84\d{9}$/.test(phoneE164) ? `0${phoneE164.slice(3)}` : phoneE164;
}

const OTP_RUN = /\d{4,}/;

const OTP_TTL_MINUTES = Math.round(EMAIL_OTP_TTL_MS / 60_000);

/** Chữ gửi người ĐÃ là bạn của shop. Chứa mã thành một dãy liền (MSS trả 400 nếu không có dãy 4+ chữ số liền). */
export function mssOtpText(code: string): string {
  return `Mã đăng nhập Tubu Tree của bạn là ${code}. Mã dùng một lần, có hiệu lực trong ${OTP_TTL_MINUTES} phút. Đừng chia sẻ mã này cho bất kỳ ai.`;
}

/**
 * Lời mời kết bạn gửi người CHƯA là bạn: chủ chốt (W423) là người lạ CHỈ nhận lời mời kèm mã, không nhận tin thường. Khi họ đồng ý, MSS gửi lại mã đúng một lần
 * (nếu mã còn hạn). MSS bắt buộc có dãy 4+ chữ số liền (che mã trong hộp thư) và tối đa 150 ký tự.
 */
export function mssOtpInviteText(code: string): string {
  return `Tubu Tree: mã đăng nhập của bạn là ${code}, dùng trong ${OTP_TTL_MINUTES} phút. Chấp nhận kết bạn để shop gửi lại mã một lần nữa.`;
}

export const MSS_LOGIN_OTP_PATH = '/login-otp/send';

interface MssAnswer {
  status?: unknown;
  retryAfterSeconds?: unknown;
}

/**
 * Gửi mã qua route `POST /api/ext/tubu/v1/login-otp/send` của MSS (hợp đồng TB-04, nhánh MSS feat/mss-w176-otp-mask), bằng MssClient (ký HMAC, cầu dao, hạn chờ 5 giây,
 * không tự thử lại). MSS luôn trả cùng một dạng `processed` cho bạn, người lạ, số không có Zalo hay chặn riêng tư nên `processed` = coi như đã gửi; MSS không cho biết gì hơn.
 */
export class MssBridgeSender implements PhoneOtpSender {
  readonly name = 'mss-bridge';
  readonly requiresCaptcha = true;

  constructor(private readonly mss: Pick<MssClient, 'request' | 'isConfigured'>) {}

  async send(phoneE164: string, code: string): Promise<PhoneOtpSendResult> {
    if (!this.mss.isConfigured()) throw new PhoneOtpSenderUnavailableError('MSS chưa cấu hình đủ biến môi trường');
    if (!OTP_RUN.test(code)) throw new Error('mã OTP không có dãy 4 chữ số liền: MSS sẽ từ chối');
    const body = {
      phone: localPhoneOf(phoneE164),
      text: mssOtpText(code),
      inviteText: mssOtpInviteText(code),
      // Mã gửi lại khi khách đồng ý kết bạn chỉ còn dùng được trong hạn này.
      codeExpiresInSeconds: Math.round(EMAIL_OTP_TTL_MS / 1000),
      // Ngẫu nhiên mỗi lần gửi (nút "gửi lại" là một lần gửi mới); không suy từ mã hay số để khoá không lộ gì.
      idempotencyKey: `tubu-otp-${randomUUID()}`,
    };
    let data: MssAnswer | null;
    try {
      const res = await this.mss.request<MssAnswer>('POST', MSS_LOGIN_OTP_PATH, { body, op: 'POST login-otp' });
      data = res.data;
    } catch (err) {
      if (err instanceof MssRequestError) {
        // Hết hạn chờ / đứt mạng: MSS có thể đã gửi tin cho khách. Giữ mã, không cancel.
        if (err.kind === 'timeout' || err.kind === 'network') throw new PhoneOtpDeliveryUncertainError(`MSS không rõ kết quả (${err.kind})`);
        // 404 = MSS tắt tính năng này; mọi lỗi tạm (mạng, cầu dao, 5xx, 429) và lỗi chữ ký đều là lỗi của nhà gửi, không phải của số.
        if (err.transient || err.kind === 'unauthorized' || err.kind === 'not_configured' || err.status === 404) {
          throw new PhoneOtpSenderUnavailableError(`MSS không gửi được (${err.kind}${err.status ? ` HTTP ${err.status}` : ''})`);
        }
        throw new Error(`MSS từ chối yêu cầu (${err.kind}${err.status ? ` HTTP ${err.status}` : ''}${err.details.code ? ` ${err.details.code}` : ''})`);
      }
      throw new PhoneOtpSenderUnavailableError('MSS lỗi không rõ');
    }
    if (data?.status === 'processed') return { delivered: true };
    if (data?.status === 'retry_later') {
      // Trần riêng của MSS (30 số/ngày, 5 lần/số/ngày) hoặc khoá gửi: khách thấy "tạm ngưng", lượt giữ chỗ được trả lại.
      const wait = typeof data.retryAfterSeconds === 'number' ? ` ${data.retryAfterSeconds}s` : '';
      throw new PhoneOtpSenderUnavailableError(`MSS báo thử lại sau${wait}`);
    }
    throw new PhoneOtpSenderUnavailableError('MSS trả phản hồi không nhận ra');
  }
}

/**
 * Mã lỗi ZNS chung cho cả OA (mẫu/quyền, hạn mức, ví): lỗi của nhà gửi, khách thấy "tạm ngưng" và lượt được hoàn. Cùng các lỗi ZnsClient đánh dấu `retryable` (hệ thống, token) và lỗi
 * không có mã. MỌI mã khác 0 còn lại coi là của riêng số nhận (không có Zalo, tắt ZNS, từ chối loại tin...) → `delivered:false`: khách thấy cùng phản hồi như số nhận được,
 * không dò được số nào có Zalo. Bảng mã chính thức của Zalo chỉ đọc được khi đăng nhập: danh sách này CHƯA đối chiếu bảng thật (chủ/đối tác xác nhận trước khi bật).
 */
export const ZNS_OA_WIDE_ERROR_CODES: ReadonlySet<number> = new Set([-109, -117, -137]);

export class ZnsOtpSender implements PhoneOtpSender {
  readonly name = 'zns';
  private readonly logger = new Logger(ZnsOtpSender.name);

  constructor(
    private readonly zns: Pick<ZnsClient, 'sendTemplate'>,
    /** Mã mẫu ZNS OTP đã được Zalo duyệt; tham số của mẫu phải là `otp`. */
    private readonly templateId: string,
  ) {}

  async send(phoneE164: string, code: string): Promise<PhoneOtpSendResult> {
    if (!this.templateId) throw new PhoneOtpSenderUnavailableError('thiếu mã mẫu ZNS OTP (PHONE_OTP_ZNS_TEMPLATE_ID)');
    const res = await this.zns.sendTemplate(localPhoneOf(phoneE164), this.templateId, { otp: code });
    if (res.ok) return { delivered: true };
    if (res.code === null) {
      // Không có mã Zalo: chưa cấu hình (chắc chắn chưa gửi) hoặc không có phản hồi (có thể đã gửi, đã tính phí).
      if (/chưa cấu hình/.test(res.reason)) throw new PhoneOtpSenderUnavailableError('ZNS chưa cấu hình');
      // HTTP 4xx không kèm mã Zalo: ZNS đã từ chối (khoá/đường dẫn/yêu cầu sai), chắc chắn chưa gửi → hoàn lượt, không giữ mã như thể đã gửi.
      const rejected = znsRejectedHttpStatus(res);
      if (rejected !== null) throw new PhoneOtpSenderUnavailableError(`ZNS từ chối (HTTP ${rejected})`);
      throw new PhoneOtpDeliveryUncertainError('ZNS không rõ kết quả (không có phản hồi hợp lệ)');
    }
    if (res.retryable || ZNS_OA_WIDE_ERROR_CODES.has(res.code)) throw new PhoneOtpSenderUnavailableError(`ZNS không gửi được (mã ${res.code})`);
    this.logger.warn(`ZNS không gửi được tới số này (mã ${res.code})`);
    return { delivered: false };
  }
}
