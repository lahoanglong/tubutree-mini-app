import { Controller, Get } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { NotificationsService } from './notifications.service';

/**
 * Chỉ đọc, chỉ ADMIN (không mở cho nhân viên): số khách bật nhận khuyến mãi nhưng chưa có mốc đồng ý, để chủ xem trước khi bật cờ
 * `notify.promo_require_confirmed_enabled`. Không ghi gì, không trả danh tính khách.
 */
@Roles('ADMIN')
@Controller('admin/notifications')
export class PromoConsentGapController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('promo-consent-gap')
  gap() {
    return this.notifications.promoConsentGap();
  }
}
