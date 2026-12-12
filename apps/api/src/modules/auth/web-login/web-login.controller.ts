import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import type { JwtPayload, LoginResponse } from '@tubutree/shared-types';
import type { Env } from '../../../config/env.validation';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { Public } from '../../../common/decorators/public.decorator';
import { SystemConfigService } from '../../system-config/system-config.service';
import { PHONE_LINK_ENABLED_KEY } from '../../system-config/phone-link-enabled';
import { phoneLinkOff, type PhoneLinkResponse } from '../phone-link';
import { phoneLinkConfigured } from './web-login-config';
import { AccountSendThrottle, AuthThrottle, ThrottleRefusalMessage, clientIp, throttleIpTracker, type AuthIdentity } from '../../../common/throttle/throttle.config';
import { buildCorsPolicy, staticWebOrigins, type CorsPolicy } from '../../../common/cors';
import { AuthService } from '../auth.service';
import { cookieBase, deliverRefreshToken, readCookie, wantsCookieAuth } from '../refresh-cookie';
import { EMAIL_OTP_WEB_ONLY_MESSAGE, EmailOtpService, type EmailOtpRequestResult } from './email-otp.service';
import { EMAIL_OTP_BINDING_COOKIE, EMAIL_OTP_BINDING_TTL_MS, isEmailOtpBinding, newEmailOtpBinding, normalizeEmail } from './email-otp.rules';
import {
  decodeFlowCookie,
  encodeFlowCookie,
  GOOGLE_CALLBACK_PATH,
  GOOGLE_CODE_MESSAGE,
  GOOGLE_SESSION_MESSAGE,
  GOOGLE_STATE_COOKIE,
  GOOGLE_STATE_TTL_MS,
  GoogleOAuthService,
  sameState,
} from './google-oauth.service';
import { normalizePhoneVn } from './phone-otp.rules';
import { PHONE_LINK_WEB_ONLY_MESSAGE, PHONE_OTP_WEB_ONLY_MESSAGE, PhoneOtpService, type PhoneOtpRequestResult } from './phone-otp.service';
import { EmailOtpRequestDto, EmailOtpVerifyDto, GoogleCallbackDto, PhoneLinkRequestDto, PhoneLinkVerifyDto, PhoneOtpRequestDto, PhoneOtpVerifyDto } from './web-login.dto';

/** Trần xin mã gắn số theo tài khoản (R63): 5 lượt mỗi giờ. */
export const PHONE_LINK_ACCOUNT_LIMIT = 5;
export const PHONE_LINK_ACCOUNT_TTL_MS = 60 * 60_000;

function bodyField(req: Request, field: string): string | undefined {
  const v = (req.body as Record<string, unknown> | undefined)?.[field];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** Cookie gắn mã với trình duyệt: chỉ đọc khi web tự nhận bằng `x-client: web` (cùng lớp chống CSRF với cookie refresh). */
function otpBindingOf(req: Request): string | undefined {
  if (!wantsCookieAuth(req)) return undefined;
  const v = readCookie(req, EMAIL_OTP_BINDING_COOKIE);
  return isEmailOtpBinding(v) ? v : undefined;
}

/**
 * Đếm theo hộp thư (đã chuẩn hoá) kèm cookie trình duyệt, chưa có cookie thì kèm IP: người lạ biết email của khách gửi dồn mã sai hay xin mã
 * chỉ hết suất của chính họ, không làm khách bị 429 (W80-01). Nhiều máy chung wifi/CGNAT vẫn không ăn chung suất vì mỗi người một email.
 * Trần theo hộp thư nằm ở kho mã (giãn cách gửi, trần mỗi giờ, 400 thư/ngày) và Turnstile; IP là trần nới rộng của AuthThrottle.
 */
const emailIdentity: AuthIdentity = (req) => {
  const raw = bodyField(req, 'email');
  if (!raw) return undefined;
  const email = normalizeEmail(raw) ?? raw.trim().toLowerCase();
  const binding = otpBindingOf(req);
  return binding ? `${email}|b:${binding}` : `${email}|ip:${throttleIpTracker(req)}`;
};
/** Như emailIdentity nhưng theo số điện thoại đã chuẩn hoá: đếm theo (số + trình duyệt), chưa có cookie thì (số + IP). */
const phoneIdentity: AuthIdentity = (req) => {
  const raw = bodyField(req, 'phone');
  if (!raw) return undefined;
  const phone = normalizePhoneVn(raw) ?? raw.trim();
  const binding = otpBindingOf(req);
  return binding ? `phone:${phone}|b:${binding}` : `phone:${phone}|ip:${throttleIpTracker(req)}`;
};
const googleIdentity: AuthIdentity = (req) => bodyField(req, 'state');

/**
 * Đăng nhập trên web không cần Zalo: mã 6 số qua email và Google. Cấp đúng cặp token + cookie refresh như /auth/zalo-oauth, nên giỏ,
 * đơn, quét mã, Điểm Xanh và Vườn Xanh chạy y như tài khoản Zalo.
 */
@Controller('auth')
export class WebLoginController {
  private readonly isWebOrigin: CorsPolicy['isWebOrigin'];

  constructor(
    private readonly auth: AuthService,
    private readonly otp: EmailOtpService,
    private readonly phoneOtp: PhoneOtpService,
    private readonly google: GoogleOAuthService,
    private readonly config: ConfigService<Env, true>,
    private readonly systemConfig: SystemConfigService,
  ) {
    const isProd = this.config.get('NODE_ENV', { infer: true }) === 'production';
    this.isWebOrigin = buildCorsPolicy(isProd, staticWebOrigins(this.config.get('CORS_ORIGINS', { infer: true }))).isWebOrigin;
  }

  private refreshTtlDays(): number {
    return this.config.get('JWT_REFRESH_TTL_DAYS', { infer: true });
  }

  /** Chỉ trang /dang-nhap/google của chính web shop (CORS_ORIGINS, gian hàng, localhost khi dev); mọi thứ khác là null. */
  private googleCallbackUrl(raw: unknown): string | null {
    if (typeof raw !== 'string' || raw.length > 512) return null;
    let u: URL;
    try {
      u = new URL(raw);
    } catch {
      return null;
    }
    if (u.pathname !== GOOGLE_CALLBACK_PATH || u.search || u.hash || u.username || u.password) return null;
    if (!this.isWebOrigin(u.origin)) return null;
    return `${u.origin}${GOOGLE_CALLBACK_PATH}`;
  }

  /**
   * POST /api/auth/email-otp/request — gửi mã 6 số tới email. Không bao giờ trả mã trong thân. Mã gắn với trình duyệt xin mã qua cookie
   * HttpOnly (W80-01, cấp mới khi chưa có), nên chỉ web (`x-client: web`) xin được: nơi khác không giữ được cookie thì mã gửi đi là mã chết.
   */
  @Public()
  @AuthThrottle(emailIdentity)
  @Post('email-otp/request')
  @HttpCode(HttpStatus.OK)
  async requestEmailOtp(@Body() dto: EmailOtpRequestDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<EmailOtpRequestResult> {
    if (!wantsCookieAuth(req)) {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'EMAIL_OTP_WEB_ONLY', message: EMAIL_OTP_WEB_ONLY_MESSAGE });
    }
    const binding = otpBindingOf(req) ?? newEmailOtpBinding();
    res.cookie(EMAIL_OTP_BINDING_COOKIE, binding, { ...cookieBase(), maxAge: EMAIL_OTP_BINDING_TTL_MS });
    return this.otp.request(dto.email, throttleIpTracker(req), binding, new Date(), { token: dto.captchaToken, remoteIp: clientIp(req) });
  }

  /** POST /api/auth/email-otp/verify — mã đúng thì đăng nhập (tài khoản có sẵn theo email, hoặc tạo mới). */
  @Public()
  @AuthThrottle(emailIdentity)
  @Post('email-otp/verify')
  @HttpCode(HttpStatus.OK)
  async verifyEmailOtp(@Body() dto: EmailOtpVerifyDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<LoginResponse> {
    const email = await this.otp.verify(dto.email, dto.code, otpBindingOf(req));
    const r = await this.auth.loginWithVerifiedEmail(email, { referralCode: dto.referralCode, firstTouch: dto.firstTouch });
    return deliverRefreshToken(req, res, r, this.refreshTtlDays());
  }

  /**
   * POST /api/auth/phone-otp/request — gửi mã 6 số tới số điện thoại (W300). Cờ PHONE_OTP_ENABLED tắt (mặc định) thì 404 trước mọi việc khác: không
   * gửi gì, không đụng kho. Phản hồi giống nhau dù số có nhận được tin hay không; không bao giờ trả mã trong thân.
   */
  @Public()
  @AuthThrottle(phoneIdentity)
  @Post('phone-otp/request')
  @HttpCode(HttpStatus.OK)
  async requestPhoneOtp(@Body() dto: PhoneOtpRequestDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<PhoneOtpRequestResult> {
    this.phoneOtp.assertEnabled();
    if (!wantsCookieAuth(req)) {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'PHONE_OTP_WEB_ONLY', message: PHONE_OTP_WEB_ONLY_MESSAGE });
    }
    const binding = otpBindingOf(req) ?? newEmailOtpBinding();
    res.cookie(EMAIL_OTP_BINDING_COOKIE, binding, { ...cookieBase(), maxAge: EMAIL_OTP_BINDING_TTL_MS });
    return this.phoneOtp.request(dto.phone, throttleIpTracker(req), binding, new Date(), { token: dto.captchaToken, remoteIp: clientIp(req) });
  }

  /** POST /api/auth/phone-otp/verify — mã đúng thì đăng nhập vào tài khoản đã xác minh số này, hoặc tạo mới; không gộp tài khoản nào. */
  @Public()
  @AuthThrottle(phoneIdentity)
  @Post('phone-otp/verify')
  @HttpCode(HttpStatus.OK)
  async verifyPhoneOtp(@Body() dto: PhoneOtpVerifyDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<LoginResponse> {
    const phone = await this.phoneOtp.verify(dto.phone, dto.code, otpBindingOf(req));
    const r = await this.auth.loginWithVerifiedPhone(phone, { referralCode: dto.referralCode, firstTouch: dto.firstTouch });
    return deliverRefreshToken(req, res, r, this.refreshTtlDays());
  }

  /** Cờ `auth.phone_link_enabled` tắt (mặc định), đọc lỗi, hay kênh gửi mã chưa sẵn sàng: 404 như chưa có tính năng. */
  private async assertPhoneLinkOpen(): Promise<void> {
    const flag = await this.systemConfig.get<unknown>(PHONE_LINK_ENABLED_KEY, false).catch(() => false);
    if (!phoneLinkConfigured(flag)) throw phoneLinkOff();
  }

  /**
   * POST /api/auth/phone-link/request — cần đăng nhập (tubu-r60). Gửi mã 6 số tới số khách muốn gắn vào tài khoản đang dùng, qua kênh
   * PHONE_OTP_CHANNEL; Turnstile, trần gửi theo số/IP/ngày và cookie gắn trình duyệt y như xin mã đăng nhập SĐT. Chưa kiểm số thuộc ai ở bước này:
   * phản hồi giống nhau cho mọi số hợp lệ, người không giữ SIM không dò được số nào đã có tài khoản. Trần riêng theo tài khoản (R63): một tài khoản đổi IP,
   * đổi số vẫn chỉ xin được PHONE_LINK_ACCOUNT_LIMIT mã mỗi giờ (mỗi mã là một tin tốn phí tới một người).
   */
  @AuthThrottle(phoneIdentity)
  @AccountSendThrottle(PHONE_LINK_ACCOUNT_LIMIT, PHONE_LINK_ACCOUNT_TTL_MS)
  @ThrottleRefusalMessage({
    code: 'PHONE_LINK_RATE_LIMITED',
    message: (m) => `Bạn xin mã quá nhiều lần. Thử lại sau khoảng ${m} phút nhé.`,
  })
  @Post('phone-link/request')
  @HttpCode(HttpStatus.OK)
  async requestPhoneLink(
    @CurrentUser() user: JwtPayload,
    @Body() dto: PhoneLinkRequestDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PhoneOtpRequestResult> {
    await this.assertPhoneLinkOpen();
    if (!wantsCookieAuth(req)) {
      throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'PHONE_LINK_WEB_ONLY', message: PHONE_LINK_WEB_ONLY_MESSAGE });
    }
    const phone = normalizePhoneVn(dto.phone);
    // Số sai dạng để PhoneOtpService báo đúng câu; số đúng dạng thì xét tài khoản trước khi tốn tin.
    if (phone) await this.auth.assertCanRequestPhoneLink(user.sub, phone);
    const binding = otpBindingOf(req) ?? newEmailOtpBinding();
    res.cookie(EMAIL_OTP_BINDING_COOKIE, binding, { ...cookieBase(), maxAge: EMAIL_OTP_BINDING_TTL_MS });
    return this.phoneOtp.requestLink(user.sub, dto.phone, throttleIpTracker(req), binding, new Date(), { token: dto.captchaToken, remoteIp: clientIp(req) });
  }

  /**
   * POST /api/auth/phone-link/verify — cần đăng nhập (tubu-r60). Mã đúng thì gắn số vào chính tài khoản của phiên này (AuthService.linkVerifiedPhone):
   * số đã thuộc tài khoản khác thì 409 PHONE_LINKED_ELSEWHERE, không gộp. Trả cặp token mới như /auth/link-zalo.
   * Xét tài khoản TRƯỚC khi tiêu mã (R63): tài khoản không gắn được thì mã còn nguyên. Mã buộc vào tài khoản đã xin (PhoneOtpService.verifyLink).
   * Gắn xong thì gửi tin báo về chính số đó ("không phải bạn thì nhắn Tubu Tree"), không chờ và không làm hỏng phản hồi nếu gửi lỗi.
   */
  @AuthThrottle(phoneIdentity)
  @Post('phone-link/verify')
  @HttpCode(HttpStatus.OK)
  async verifyPhoneLink(
    @CurrentUser() user: JwtPayload,
    @Body() dto: PhoneLinkVerifyDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PhoneLinkResponse> {
    await this.assertPhoneLinkOpen();
    const typed = normalizePhoneVn(dto.phone);
    if (typed) await this.auth.assertCanVerifyPhoneLink(user.sub, typed);
    const phone = await this.phoneOtp.verifyLink(user.sub, dto.phone, dto.code, otpBindingOf(req));
    const { phoneLink, ...r } = await this.auth.linkVerifiedPhone(user.sub, phone);
    if (phoneLink === 'LINKED') void this.phoneOtp.sendLinkedNotice(phone);
    return { ...deliverRefreshToken(req, res, r, this.refreshTtlDays()), phoneLink };
  }

  /**
   * GET /api/auth/google/start?redirect_uri=<web>/dang-nhap/google — trình duyệt mở thẳng (điều hướng cấp cao): đặt cookie lượt đăng
   * nhập rồi chuyển tới Google. Chưa cấu hình Google thì quay về trang web với `?error=google_unavailable` để trang nói rõ.
   */
  @Public()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @Get('google/start')
  googleStart(@Query('redirect_uri') redirectUri: string | undefined, @Res() res: Response): void {
    const target = this.googleCallbackUrl(redirectUri);
    if (!target) throw new BadRequestException('Địa chỉ quay lại sau khi đăng nhập Google không hợp lệ.');
    if (!this.google.configured()) {
      res.redirect(HttpStatus.FOUND, `${target}?error=google_unavailable`);
      return;
    }
    const { url, flow } = this.google.start(target);
    res.cookie(GOOGLE_STATE_COOKIE, encodeFlowCookie(flow), { ...cookieBase(), maxAge: GOOGLE_STATE_TTL_MS });
    res.redirect(HttpStatus.FOUND, url);
  }

  /** POST /api/auth/google/callback — trang /dang-nhap/google gửi `code` + `state`; chỉ trình duyệt đã bấm "Đăng nhập với Google" (có cookie) mới qua. */
  @Public()
  @AuthThrottle(googleIdentity)
  @Post('google/callback')
  @HttpCode(HttpStatus.OK)
  async googleCallback(@Body() dto: GoogleCallbackDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<LoginResponse> {
    // Header tuỳ biến ép preflight nên trang lạ không POST được kèm cookie; Mini App không dùng đường này.
    if (!wantsCookieAuth(req)) throw new BadRequestException('Đăng nhập Google chỉ dùng trên web.');
    const flow = decodeFlowCookie(readCookie(req, GOOGLE_STATE_COOKIE));
    res.clearCookie(GOOGLE_STATE_COOKIE, cookieBase());
    if (!flow || !sameState(flow.state, dto.state) || this.googleCallbackUrl(flow.redirectUri) !== flow.redirectUri) {
      throw new UnauthorizedException({ statusCode: 401, error: 'Unauthorized', code: 'GOOGLE_STATE_MISMATCH', message: GOOGLE_SESSION_MESSAGE });
    }
    const profile = await this.google.exchange(dto.code, flow);
    const email = normalizeEmail(profile.email);
    if (!email) throw new UnauthorizedException({ statusCode: 401, error: 'Unauthorized', code: 'GOOGLE_CODE_REJECTED', message: GOOGLE_CODE_MESSAGE });
    const r = await this.auth.loginWithVerifiedEmail(email, {
      name: profile.name,
      avatarUrl: profile.picture,
      referralCode: dto.referralCode,
      firstTouch: dto.firstTouch,
    });
    return deliverRefreshToken(req, res, r, this.refreshTtlDays());
  }
}
