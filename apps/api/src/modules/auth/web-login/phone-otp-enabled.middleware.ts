import { Injectable, type NestMiddleware } from '@nestjs/common';
import { PhoneOtpService } from './phone-otp.service';

/**
 * Cờ PHONE_OTP_ENABLED tắt thì mọi route `/auth/phone-otp/*` trả 404 TRƯỚC khi guard chống dồn (throttle) và ValidationPipe chạy: thân sai không còn nhận 400 và
 * không đốt hạn mức. Middleware chạy trước guard và pipe, nên kiểm cờ ở handler là quá muộn.
 */
/**
 * Đường dẫn gắn middleware. KHÔNG dùng `auth/phone-otp/(.*)`: Express 4 biên dịch nó thành mẫu cần một dấu `.` sau `/` nên không khớp URL nào
 * (đã kiểm bằng ứng dụng Nest thật). `*` thì khớp mọi đuôi.
 */
export const PHONE_OTP_ROUTE_PATH = 'auth/phone-otp/*';

@Injectable()
export class PhoneOtpEnabledMiddleware implements NestMiddleware {
  constructor(private readonly phoneOtp: PhoneOtpService) {}

  use(_req: unknown, _res: unknown, next: (error?: unknown) => void): void {
    this.phoneOtp.assertEnabled();
    next();
  }
}
