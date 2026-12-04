import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { ZaloService } from './zalo.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { StaffModule } from '../staff/staff.module';
import { VouchersModule } from '../vouchers/vouchers.module';
import { ExternalPointsModule } from '../external-points/external-points.module';
import { QUEUE_NOTIFICATIONS } from '../../jobs/queues';
import { WebLoginController } from './web-login/web-login.controller';
import { EmailOtpService } from './web-login/email-otp.service';
import { EmailOtpMailer } from './web-login/email-otp.mailer';
import { EMAIL_OTP_STORE, RedisEmailOtpStore } from './web-login/email-otp.store';
import { PHONE_OTP_STORE, PhoneOtpService } from './web-login/phone-otp.service';
import { PHONE_OTP_LIMITS } from './web-login/phone-otp.rules';
import { PHONE_OTP_SENDER, phoneOtpSenderFor } from './web-login/phone-otp.sender';
import { GoogleOAuthService } from './web-login/google-oauth.service';
import { TurnstileVerifier } from './web-login/turnstile';

@Module({
  imports: [PassportModule, JwtModule.register({}), StaffModule, VouchersModule, ExternalPointsModule],
  controllers: [AuthController, WebLoginController],
  providers: [
    AuthService,
    ZaloService,
    JwtStrategy,
    EmailOtpService,
    EmailOtpMailer,
    TurnstileVerifier,
    GoogleOAuthService,
    PhoneOtpService,
    // Nhà gửi mã SĐT: bản giả chỉ khi PHONE_OTP_SENDER=fake ngoài production, còn lại ZNS nháp (không gửi tin nào) cho tới khi chủ chốt kênh (LOGIN-5).
    { provide: PHONE_OTP_SENDER, useFactory: () => phoneOtpSenderFor(process.env) },
    // Mã SĐT cùng kho Redis với mã email, khoá riêng (danh tính băm, ngày và IP gắn tiền tố `p:`), trần gửi chặt hơn vì mỗi tin tốn phí.
    {
      provide: PHONE_OTP_STORE,
      inject: [{ token: getQueueToken(QUEUE_NOTIFICATIONS), optional: true }],
      useFactory: (q?: Queue) => (q ? new RedisEmailOtpStore(q, PHONE_OTP_LIMITS) : undefined),
    },
    // Mã email nằm trên kết nối Redis sẵn có của BullMQ. App dựng không có QueueModule (vài test) thì không có kho: đăng nhập email trả 503.
    {
      provide: EMAIL_OTP_STORE,
      inject: [{ token: getQueueToken(QUEUE_NOTIFICATIONS), optional: true }],
      useFactory: (q?: Queue) => (q ? new RedisEmailOtpStore(q) : undefined),
    },
  ],
  exports: [AuthService],
})
export class AuthModule {}
