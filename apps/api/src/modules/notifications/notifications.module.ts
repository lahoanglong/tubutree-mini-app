import { Global, Module } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { NotificationFeedService } from './notification-feed.service';
import { NotificationTemplatesAdminController } from './notification-templates-admin.controller';
import { PromoConsentGapController } from './promo-consent-gap.controller';
import { NotificationTemplatesAdminService } from './notification-templates-admin.service';
import { ZnsClient } from '../integrations/zns/zns.client';
import { ZaloOaTokenService } from '../integrations/zns/zalo-oa-token.service';
import { ZaloOaTokenCron } from '../integrations/zns/zalo-oa-token.cron';
import { ZnsStuckLogCron } from './zns-stuck-log.cron';
import { RefillReminderService } from './refill-reminder.service';
import { OrderConfirmEmailService } from './order-email/order-confirm-email.service';

@Global()
@Module({
  controllers: [NotificationsController, NotificationTemplatesAdminController, PromoConsentGapController],
  providers: [NotificationsService, NotificationFeedService, NotificationTemplatesAdminService, ZnsClient, ZaloOaTokenService, ZaloOaTokenCron, ZnsStuckLogCron, RefillReminderService, OrderConfirmEmailService],
  // ZaloOaTokenService cũng cần cho ZaloOaMessageClient (module zalo-oa, CSKH quick-reply/auto-reply). OrderConfirmEmailService: đường lui tin đơn MSS.
  // RefillReminderService: màn xem trước tin nhắc (LifecycleModule) đếm bằng chính hàm chọn người của nó.
  exports: [NotificationsService, ZaloOaTokenService, OrderConfirmEmailService, RefillReminderService],
})
export class NotificationsModule {}
