import { Module } from '@nestjs/common';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { EventWheelAdminController } from './event-wheel-admin.controller';
import { EventWheelAdminService } from './event-wheel-admin.service';
import { EventWheelGiftService } from './event-wheel-gift';
import { EventWheelShareService } from './event-wheel-share';
import { EventWheelController } from './event-wheel.controller';
import { EventWheelService } from './event-wheel.service';

@Module({
  imports: [LoyaltyModule],
  controllers: [EventWheelController, EventWheelAdminController],
  providers: [EventWheelService, EventWheelAdminService, EventWheelGiftService, EventWheelShareService],
  exports: [EventWheelGiftService],
})
export class EventWheelModule {}
