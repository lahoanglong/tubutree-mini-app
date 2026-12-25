import { Module } from '@nestjs/common';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { EventWheelAdminController } from './event-wheel-admin.controller';
import { EventWheelAdminService } from './event-wheel-admin.service';
import { EventWheelCampaignService } from './event-wheel-campaign.service';
import { EventWheelGiftService } from './event-wheel-gift';
import { EventWheelGiftAlertService } from './event-wheel-gift-alert.service';
import { EventWheelShareModule } from './event-wheel-share.module';
import { EventWheelController } from './event-wheel.controller';
import { EventWheelService } from './event-wheel.service';

@Module({
  imports: [LoyaltyModule, EventWheelShareModule],
  controllers: [EventWheelController, EventWheelAdminController],
  providers: [EventWheelService, EventWheelAdminService, EventWheelCampaignService, EventWheelGiftService, EventWheelGiftAlertService],
  // EventWheelService.grantTickets là điểm nối cộng lượt cho nhánh nhiệm vụ (quiz, game, theo dõi kênh).
  exports: [EventWheelGiftService, EventWheelService],
})
export class EventWheelModule {}
