import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.validation';
import { vnDateKey } from '../../../common/vn-time';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { deriveKeyHex } from '../../../common/crypto/derived-key';
import {
  CAPTCHA_FAILED_MESSAGE,
  CAPTCHA_REQUIRED_MESSAGE,
  OTP_EXPIRED_MESSAGE,
  OTP_LOCKED_MESSAGE,
  OTP_OTHER_BROWSER_MESSAGE,
  otpWrongMessage,
  type EmailOtpCaptcha,
} from './email-otp.service';
import { EMAIL_OTP_MAX_WRONG, EMAIL_OTP_TTL_MS, emailOtpBindingHash, generateEmailOtp, isEmailOtpBinding } from './email-otp.rules';
import type { EmailOtpLimit, EmailOtpStore } from './email-otp.store';
import {
  PhoneOtpDeliveryUncertainError,
  PhoneOtpSenderUnavailableError,
  PhoneOtpUndeliverableError,
  PHONE_OTP_SENDER,
  type PhoneOtpPurpose,
  type PhoneOtpSender,
  type PhoneOtpZaloDelivery,
} from './phone-otp.sender';
import { hashPhoneOtp, maskPhone, normalizePhoneVn, phoneE164, phoneIdentityHash, phoneStoreDay, phoneStoreIp } from './phone-otp.rules';
import { TurnstileVerifier } from './turnstile';

export const PHONE_OTP_STORE = Symbol('PHONE_OTP_STORE');

export const INVALID_PHONE_MESSAGE = 'Số điện thoại chưa đúng. Bạn nhập số di động Việt Nam (10 số, bắt đầu bằng 0) nhé.';
export const PHONE_CAPTCHA_UNAVAILABLE_MESSAGE = 'Chưa kiểm tra chống spam được nên chưa gửi mã qua số điện thoại. Bạn đăng nhập bằng Zalo, Google hoặc Email nhé.';
export const PHONE_LOGIN_UNAVAILABLE_MESSAGE = 'Đăng nhập bằng số điện thoại đang tạm ngưng. Bạn thử Google hoặc Email nhé.';
export const PHONE_LINK_UNDELIVERABLE_MESSAGE = 'Số này chưa nhận được tin Zalo từ Tubu Tree. Bạn kiểm tra lại số hoặc dùng số khác nhé.';
export const PHONE_OTP_USE_EMAIL_MESSAGE = 'Chưa gửi được mã qua Zalo tới số này. Bạn đăng nhập bằng Email nhé.';
export const PHONE_OTP_WEB_ONLY_MESSAGE = 'Đăng nhập bằng số điện thoại chỉ dùng trên trang web Tubu Tree. Bạn tải lại trang rồi thử lại nhé.';
export const PHONE_LINK_UNAVAILABLE_MESSAGE = 'Chưa gửi được mã tới số điện thoại. Bạn thử lại sau ít phút nhé.';
export const PHONE_LINK_CAPTCHA_UNAVAILABLE_MESSAGE = 'Chưa kiểm tra chống spam được nên chưa gửi mã. Bạn thử lại sau ít phút nhé.';
export const PHONE_LINK_WEB_ONLY_MESSAGE = 'Gắn số điện thoại bằng mã chỉ dùng trên trang web Tubu Tree. Bạn tải lại trang rồi thử lại nhé.';

/**
 * Mã gửi tới SĐT dùng cho hai việc: đăng nhập (W300, sau cờ env PHONE_OTP_ENABLED) và gắn số vào tài khoản đang đăng nhập (tubu-r60, sau cờ
 * `auth.phone_link_enabled`, controller kiểm). Cùng kho, cùng trần gửi; khoá băm mã khác nhau nên mã xin để đăng nhập không dùng để gắn được và ngược lại.
 * Mã gắn số còn buộc vào tài khoản đã xin (khoá băm theo id tài khoản): máy dùng chung đổi sang tài khoản khác thì mã cũ không gắn được.
 */
export type { PhoneOtpPurpose } from './phone-otp.sender';

const PURPOSE_TEXT = {
  login: {
    unavailableCode: 'PHONE_LOGIN_UNAVAILABLE',
    unavailable: PHONE_LOGIN_UNAVAILABLE_MESSAGE,
    captchaUnavailable: PHONE_CAPTCHA_UNAVAILABLE_MESSAGE,
    webOnlyCode: 'PHONE_OTP_WEB_ONLY',
    webOnly: PHONE_OTP_WEB_ONLY_MESSAGE,
    dailyCap: 'Đăng nhập bằng số điện thoại đang quá tải. Bạn thử lại sau hoặc đăng nhập bằng Google hoặc Email nhé.',
    secretLabel: 'phone-otp-code:v1',
  },
  link: {
    unavailableCode: 'PHONE_LINK_UNAVAILABLE',
    unavailable: PHONE_LINK_UNAVAILABLE_MESSAGE,
    captchaUnavailable: PHONE_LINK_CAPTCHA_UNAVAILABLE_MESSAGE,
    webOnlyCode: 'PHONE_LINK_WEB_ONLY',
    webOnly: PHONE_LINK_WEB_ONLY_MESSAGE,
    dailyCap: 'Gửi mã tới số điện thoại đang quá tải. Bạn thử lại sau nhé.',
    secretLabel: 'phone-link-code:v1',
  },
} as const;

function limitMessage(reason: EmailOtpLimit, retryAfterSec: number, purpose: PhoneOtpPurpose): string {
  if (reason === 'cooldown') {
    if (retryAfterSec < 90) return `Bạn đợi ${retryAfterSec} giây rồi bấm gửi lại mã nhé.`;
    return `Tubu vừa gửi mã tới số này. Bạn dùng mã mới nhất, hoặc đợi ${Math.ceil(retryAfterSec / 60)} phút để gửi lại nhé.`;
  }
  if (reason === 'daily_cap') return PURPOSE_TEXT[purpose].dailyCap;
  const minutes = Math.max(1, Math.ceil(retryAfterSec / 60));
  const wait = minutes >= 90 ? `${Math.ceil(minutes / 60)} giờ` : `${minutes} phút`;
  return `Bạn yêu cầu mã quá nhiều lần. Thử lại sau khoảng ${wait} nhé.`;
}

/** Cờ PHONE_OTP_ENABLED: chỉ `true`/`1` (không phân biệt hoa thường) mới bật; mặc định tắt. */
export function phoneOtpEnabled(env: { PHONE_OTP_ENABLED?: string }): boolean {
  const v = (env.PHONE_OTP_ENABLED ?? '').trim().toLowerCase();
  return v === 'true' || v === '1';
}

/**
 * Phản hồi xin mã: giống hệt nhau dù số có nhận được tin hay không (chống dò số nào có Zalo) và không chứa mã. Không có trường nào phụ thuộc số
 * ngoài số đã chuẩn hoá khách tự gõ.
 */
export interface PhoneOtpRequestResult {
  phone: string;
  /** Giây phải đợi trước khi bấm "Gửi lại mã". */
  resendAfterSec: number;
  expiresInSec: number;
  /** Chỉ kênh MSS mới có: khách nhận tin thường, lời mời kết bạn hay cả hai. Không có thì web giữ chữ "đã gửi qua Zalo". */
  zaloDelivery?: PhoneOtpZaloDelivery;
}

/**
 * Mã đăng nhập 6 số gửi tới số điện thoại (web, W300). Mã chỉ nằm trong Redis dưới dạng băm, không bao giờ ghi log hay trả về API. Đăng nhập xong
 * do AuthService.loginWithVerifiedPhone cấp token. Luôn sau cờ PHONE_OTP_ENABLED (mặc định tắt): tắt thì 404, không đụng kho, không gửi gì.
 */
@Injectable()
export class PhoneOtpService {
  private readonly logger = new Logger(PhoneOtpService.name);
  private dailyCapReported: string | null = null;

  constructor(
    private readonly config: ConfigService<Env, true>,
    @Optional() @Inject(PHONE_OTP_SENDER) private readonly sender?: PhoneOtpSender,
    @Optional() @Inject(PHONE_OTP_STORE) private readonly store?: EmailOtpStore,
    @Optional() private readonly turnstile?: TurnstileVerifier,
  ) {}

  enabled(): boolean {
    return phoneOtpEnabled({ PHONE_OTP_ENABLED: this.config.get('PHONE_OTP_ENABLED', { infer: true }) });
  }

  /** Cờ tắt thì như chưa có tính năng: 404, và không kiểm gì thêm. */
  assertEnabled(): void {
    if (!this.enabled()) throw new NotFoundException();
  }

  /** `accountId`: chỉ mã gắn số, buộc mã vào tài khoản đã xin. */
  private secret(purpose: PhoneOtpPurpose, accountId?: string): string {
    const label = PURPOSE_TEXT[purpose].secretLabel;
    return deriveKeyHex(this.config.get('JWT_ACCESS_SECRET', { infer: true }), purpose === 'link' ? `${label}:${accountId ?? ''}` : label);
  }

  private phoneOrThrow(raw: unknown): string {
    const phone = normalizePhoneVn(raw);
    if (!phone) throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'PHONE_INVALID', message: INVALID_PHONE_MESSAGE });
    return phone;
  }

  private unavailable(purpose: PhoneOtpPurpose): ServiceUnavailableException {
    const t = PURPOSE_TEXT[purpose];
    return new ServiceUnavailableException({ statusCode: 503, error: 'Service Unavailable', code: t.unavailableCode, message: t.unavailable });
  }

  private otherBrowser(): BadRequestException {
    return new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'PHONE_OTP_OTHER_BROWSER', message: OTP_OTHER_BROWSER_MESSAGE });
  }

  /**
   * Turnstile chạy trước khi đụng trần, như email-otp: token thiếu/sai không tiêu lượt, không tốn tin. Kênh `mss-bridge` (nhắn từ Zalo cá nhân của shop)
   * BẮT BUỘC qua kiểm tra (fail-closed): tắt, thiếu khoá hay Cloudflare không trả lời thì không gửi gì và khách được chỉ sang Zalo/Google/Email.
   * Kênh khác giữ luật cũ (Cloudflare không trả lời thì cho qua).
   */
  private async checkCaptcha(captcha: EmailOtpCaptcha, sender: PhoneOtpSender, purpose: PhoneOtpPurpose): Promise<void> {
    const mandatory = sender.requiresCaptcha === true || sender.name === 'mss-bridge';
    const failClosed = (why: string): never => {
      this.logger.error(`Gửi mã SĐT (${purpose}) qua MSS bị chặn vì không kiểm tra chống spam được (${why})`);
      throw new ServiceUnavailableException({ statusCode: 503, error: 'Service Unavailable', code: 'PHONE_CAPTCHA_UNAVAILABLE', message: PURPOSE_TEXT[purpose].captchaUnavailable });
    };
    if (!this.turnstile) {
      if (mandatory) failClosed('chưa nối Turnstile');
      return;
    }
    const out = await this.turnstile.verify(captcha.token, captcha.remoteIp);
    if (out.kind === 'missing') throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'CAPTCHA_REQUIRED', message: CAPTCHA_REQUIRED_MESSAGE });
    if (out.kind === 'rejected') throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'CAPTCHA_FAILED', message: CAPTCHA_FAILED_MESSAGE });
    if (mandatory && out.kind === 'off') failClosed('Turnstile tắt hoặc thiếu khoá');
    if (mandatory && out.kind === 'unreachable') failClosed(`Cloudflare: ${out.detail}`);
  }

  async request(rawPhone: unknown, ipKey: string, binding: string, now = new Date(), captcha: EmailOtpCaptcha = {}): Promise<PhoneOtpRequestResult> {
    this.assertEnabled();
    return this.issue('login', undefined, rawPhone, ipKey, binding, now, captcha);
  }

  /**
   * Mã gắn số vào tài khoản `accountId` đang đăng nhập (tubu-r60). Không theo cờ PHONE_OTP_ENABLED: controller đã kiểm cờ `auth.phone_link_enabled` và kênh gửi.
   * Tin gửi đi mang chữ "mã xác nhận gắn số", không phải "mã đăng nhập".
   */
  async requestLink(accountId: string, rawPhone: unknown, ipKey: string, binding: string, now = new Date(), captcha: EmailOtpCaptcha = {}): Promise<PhoneOtpRequestResult> {
    return this.issue('link', accountId, rawPhone, ipKey, binding, now, captcha);
  }

  /** Tin báo về chính số vừa gắn (tubu-r60). Kênh chưa gửi được loại tin này hay gửi lỗi thì ghi log số đã che rồi bỏ qua: việc gắn đã xong. */
  async sendLinkedNotice(phone: string): Promise<boolean> {
    const sender = this.sender;
    if (!sender?.sendLinkedNotice) {
      this.logger.warn(`Chưa gửi tin báo đã gắn số tới ${maskPhone(phone)}: kênh ${sender?.name ?? 'không có'} chưa hỗ trợ`);
      return false;
    }
    try {
      const sent = await sender.sendLinkedNotice(phoneE164(phone));
      if (!sent) this.logger.warn(`Chưa gửi tin báo đã gắn số tới ${maskPhone(phone)}: kênh ${sender.name} chưa có mẫu hay route cho tin này`);
      return sent;
    } catch (err) {
      this.logger.warn(`Gửi tin báo đã gắn số tới ${maskPhone(phone)} lỗi (${sender.name}): ${safeErrorText(err).replace(/\d{9,}/g, '***')}`);
      return false;
    }
  }

  private async issue(
    purpose: PhoneOtpPurpose,
    accountId: string | undefined,
    rawPhone: unknown,
    ipKey: string,
    binding: string,
    now: Date,
    captcha: EmailOtpCaptcha,
  ): Promise<PhoneOtpRequestResult> {
    const phone = this.phoneOrThrow(rawPhone);
    if (!isEmailOtpBinding(binding)) {
      const t = PURPOSE_TEXT[purpose];
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: t.webOnlyCode, message: t.webOnly });
    }
    const store = this.store;
    const sender = this.sender;
    if (!store || !sender) throw this.unavailable(purpose);
    await this.checkCaptcha(captcha, sender, purpose);

    const slot = { id: phoneIdentityHash(phone), ip: phoneStoreIp(ipKey), day: phoneStoreDay(vnDateKey(now)), binding: emailOtpBindingHash(binding) };
    const code = generateEmailOtp();
    let started;
    try {
      started = await store.start({ ...slot, codeHash: hashPhoneOtp(this.secret(purpose, accountId), phone, code) });
    } catch (err) {
      this.logger.error(`Kho mã SĐT lỗi khi cấp mã cho ${maskPhone(phone)}: ${err instanceof Error ? err.message : err}`);
      throw this.unavailable(purpose);
    }
    if (!started.ok) {
      if (started.reason === 'daily_cap' && this.dailyCapReported !== slot.day) {
        this.dailyCapReported = slot.day;
        this.logger.error(`Đăng nhập SĐT chạm trần ngày ${slot.day}: khách mới không nhận được mã tới hết ngày`);
      }
      const retryAfterSec = Math.max(1, Math.ceil(started.retryAfterMs / 1000));
      throw new HttpException(
        {
          statusCode: 429,
          error: 'Too Many Requests',
          code: started.reason === 'cooldown' ? 'PHONE_OTP_COOLDOWN' : 'PHONE_OTP_RATE_LIMITED',
          message: limitMessage(started.reason, retryAfterSec, purpose),
          retryAfterSec,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    let zaloDelivery: PhoneOtpZaloDelivery | undefined;
    try {
      const res = await sender.send(phoneE164(phone), code, purpose);
      // Kênh không báo được chi tiết (ZNS...) mà số không nhận tin: trả đúng phản hồi như khi tin đi được và vẫn tính một lượt, nên các kênh đó không lộ số nào có Zalo.
      // Riêng MSS có chủ ý báo `failed` (PhoneOtpUndeliverableError, xử lý ở nhánh catch): khách được chỉ sang Email, đổi lại mọi trần vẫn tính để chặn dò số hàng loạt.
      if (!res.delivered) this.logger.warn(`Tin mã OTP không tới được ${maskPhone(phone)} (nhà gửi ${sender.name})`);
      zaloDelivery = res.zaloDelivery;
    } catch (err) {
      const detail = err instanceof Error ? err.message.replace(/\d{6}/g, '******') : 'lỗi không rõ';
      if (err instanceof PhoneOtpDeliveryUncertainError) {
        // Giữ mã, trả như đã gửi: khách có thể đã nhận tin, cancel sẽ làm mã đúng bị báo hết hạn.
        this.logger.warn(`Không rõ tin mã OTP tới ${maskPhone(phone)} chưa (${sender.name}): ${detail}`);
        return { phone, resendAfterSec: Math.round(started.cooldownMs / 1000), expiresInSec: Math.round(EMAIL_OTP_TTL_MS / 1000) };
      }
      const undeliverable = err instanceof PhoneOtpUndeliverableError;
      if (undeliverable) this.logger.warn(`Tin mã OTP chưa tới được ${maskPhone(phone)} (${sender.name}): ${detail}`);
      else if (err instanceof PhoneOtpSenderUnavailableError) this.logger.warn(`Nhà gửi mã SĐT chưa dùng được (${sender.name}): ${detail}`);
      else this.logger.error(`Gửi mã đăng nhập tới ${maskPhone(phone)} thất bại (${sender.name}): ${detail}`);
      if (undeliverable) {
        // MSS đã tra số và báo không tới: chỉ xoá mã, GIỮ mọi bộ đếm trần và giãn cách. Hoàn lượt ở đây sẽ cho dò số miễn phí và để một IP đốt hết trần tra số của MSS.
        // `zone_busy` (MSS khoá gửi / hết trần tra số) không nói gì về số này: hoàn riêng trần theo số và giãn cách, vẫn giữ trần IP và tổng ngày.
        if (err.reason === 'zone_busy') await store.cancelCodeAndNumber(slot).catch(() => undefined);
        else await store.cancelCodeOnly(slot).catch(() => undefined);
        // Mã gắn số có câu riêng (không có Email thay thế cho một số đang muốn gắn), nên chỉ đăng nhập mới chỉ sang Email.
        if (purpose === 'login') {
          throw new ServiceUnavailableException({ statusCode: 503, error: 'Service Unavailable', code: 'PHONE_OTP_USE_EMAIL', message: PHONE_OTP_USE_EMAIL_MESSAGE });
        }
        throw new ServiceUnavailableException({ statusCode: 503, error: 'Service Unavailable', code: PURPOSE_TEXT.link.unavailableCode, message: PHONE_LINK_UNDELIVERABLE_MESSAGE });
      }
      // Lỗi của nhà gửi (không phụ thuộc số): hoàn đủ lượt để khách gửi lại ngay khi nhà gửi sống lại.
      await store.cancel(slot).catch(() => undefined);
      throw this.unavailable(purpose);
    }
    const base = { phone, resendAfterSec: Math.round(started.cooldownMs / 1000), expiresInSec: Math.round(EMAIL_OTP_TTL_MS / 1000) };
    return zaloDelivery ? { ...base, zaloDelivery } : base;
  }

  /** Mã đúng thì trả số nội địa đã chuẩn hoá (mã bị xoá ngay, dùng một lần); sai/hết hạn thì ném 400 kèm mã lỗi ổn định. */
  async verify(rawPhone: unknown, code: string, binding: string | undefined): Promise<string> {
    this.assertEnabled();
    return this.check('login', undefined, rawPhone, code, binding);
  }

  /** Xác minh mã gắn số (tubu-r60): mã xin bằng `requestLink` cho đúng tài khoản `accountId`; mã đăng nhập hay mã xin ở tài khoản khác không qua được. */
  async verifyLink(accountId: string, rawPhone: unknown, code: string, binding: string | undefined): Promise<string> {
    return this.check('link', accountId, rawPhone, code, binding);
  }

  private async check(purpose: PhoneOtpPurpose, accountId: string | undefined, rawPhone: unknown, code: string, binding: string | undefined): Promise<string> {
    const phone = this.phoneOrThrow(rawPhone);
    const store = this.store;
    if (!store) throw this.unavailable(purpose);
    if (!isEmailOtpBinding(binding)) throw this.otherBrowser();
    let res;
    try {
      res = await store.verify(phoneIdentityHash(phone), hashPhoneOtp(this.secret(purpose, accountId), phone, code), emailOtpBindingHash(binding));
    } catch (err) {
      this.logger.error(`Kho mã SĐT lỗi khi xác minh ${maskPhone(phone)}: ${err instanceof Error ? err.message : err}`);
      throw this.unavailable(purpose);
    }
    if (res.kind === 'ok') return phone;
    if (res.kind === 'unbound') throw this.otherBrowser();
    if (res.kind === 'wrong') {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'PHONE_OTP_WRONG', message: otpWrongMessage(res.attemptsLeft), attemptsLeft: res.attemptsLeft });
    }
    if (res.kind === 'locked') {
      this.logger.warn(`Mã đăng nhập SĐT của ${maskPhone(phone)} bị huỷ vì nhập sai (đủ ${EMAIL_OTP_MAX_WRONG} lần của mã, hoặc quá trần sai trong giờ)`);
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'PHONE_OTP_LOCKED', message: OTP_LOCKED_MESSAGE });
    }
    throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'PHONE_OTP_EXPIRED', message: OTP_EXPIRED_MESSAGE });
  }
}
