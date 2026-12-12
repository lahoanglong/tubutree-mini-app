import { Injectable, type NestMiddleware } from '@nestjs/common';
import { SystemConfigService } from '../../system-config/system-config.service';
import { PHONE_LINK_ENABLED_KEY } from '../../system-config/phone-link-enabled';
import { phoneLinkOff } from '../phone-link';
import { phoneLinkConfigured } from './web-login-config';

/** Đường dẫn gắn middleware; dạng `*` như PHONE_OTP_ROUTE_PATH (mẫu `(.*)` không khớp URL nào trên Express 4). */
export const PHONE_LINK_ROUTE_PATH = 'auth/phone-link/*';

/**
 * Cờ `auth.phone_link_enabled` tắt (mặc định) hay kênh gửi mã chưa sẵn sàng thì mọi route `/auth/phone-link/*` trả 404 TRƯỚC guard đăng nhập, throttle
 * và ValidationPipe: không đốt hạn mức, không lộ route. Đọc cờ lỗi thì coi là tắt.
 */
@Injectable()
export class PhoneLinkEnabledMiddleware implements NestMiddleware {
  constructor(private readonly systemConfig: SystemConfigService) {}

  async use(_req: unknown, _res: unknown, next: (error?: unknown) => void): Promise<void> {
    const flag = await this.systemConfig.get<unknown>(PHONE_LINK_ENABLED_KEY, false).catch(() => false);
    // Ném (không `next(err)`): proxy middleware của Nest bắt cả lỗi async và trả JSON 404 qua bộ lọc lỗi chung.
    if (!phoneLinkConfigured(flag)) throw phoneLinkOff();
    next();
  }
}
