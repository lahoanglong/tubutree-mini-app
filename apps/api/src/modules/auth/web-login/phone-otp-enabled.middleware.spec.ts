import { NotFoundException } from '@nestjs/common';
import { PhoneOtpEnabledMiddleware } from './phone-otp-enabled.middleware';
import { AuthModule } from '../auth.module';
import { PhoneOtpService } from './phone-otp.service';

function mk(enabled: boolean) {
  const config = { get: (k: string) => (k === 'PHONE_OTP_ENABLED' ? (enabled ? 'true' : undefined) : undefined) };
  return new PhoneOtpEnabledMiddleware(new PhoneOtpService(config as never));
}

describe('PhoneOtpEnabledMiddleware (W319b)', () => {
  it('cờ tắt: ném 404, không gọi next (guard throttle và ValidationPipe không chạy)', () => {
    const next = jest.fn();
    expect(() => mk(false).use({}, {}, next)).toThrow(NotFoundException);
    expect(next).not.toHaveBeenCalled();
  });

  it('cờ bật: đi tiếp', () => {
    const next = jest.fn();
    mk(true).use({}, {}, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('AuthModule gắn middleware cho mọi phương thức của /auth/phone-otp/*', () => {
    const forRoutes = jest.fn();
    const apply = jest.fn(() => ({ forRoutes }));
    new AuthModule().configure({ apply } as never);
    expect(apply).toHaveBeenCalledWith(PhoneOtpEnabledMiddleware);
    expect(forRoutes).toHaveBeenCalledWith({ path: 'auth/phone-otp/(.*)', method: expect.anything() });
  });
});
