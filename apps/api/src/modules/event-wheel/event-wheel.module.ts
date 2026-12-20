import { Module } from '@nestjs/common';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { EventWheelAdminController } from './event-wheel-admin.controller';
import { EventWheelAdminService } from './event-wheel-admin.service';
import { EventWheelCampaignService } from './event-wheel-campaign.service';
import { EventWheelGiftService } from './event-wheel-gift';
import { EventWheelController } from './event-wheel.controller';
import { EventWheelService } from './event-wheel.service';

@Module({
  imports: [LoyaltyModule],
  controllers: [EventWheelController, EventWheelAdminController],
  providers: [EventWheelService, EventWheelAdminService, EventWheelCampaignService, EventWheelGiftService],
  exports: [EventWheelGiftService],
})
export class EventWheelModule {}
