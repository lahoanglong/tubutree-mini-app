import { Injectable, type NestMiddleware } from '@nestjs/common';
import { PhoneOtpService } from './phone-otp.service';

/**
 * Cờ PHONE_OTP_ENABLED tắt thì mọi route `/auth/phone-otp/*` trả 404 TRƯỚC khi guard chống dồn (throttle) và ValidationPipe chạy: thân sai không còn nhận 400 và
 * không đốt hạn mức. Middleware chạy trước guard và pipe, nên kiểm cờ ở handler là quá muộn.
 */
@Injectable()
export class PhoneOtpEnabledMiddleware implements NestMiddleware {
  constructor(private readonly phoneOtp: PhoneOtpService) {}

  use(_req: unknown, _res: unknown, next: (error?: unknown) => void): void {
    this.phoneOtp.assertEnabled();
    next();
  }
}
