import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { B2bGiftingAdminController, B2bGiftingController } from './b2b-gifting.controller';
import { B2bGiftingService } from './b2b-gifting.service';

@Module({
  imports: [NotificationsModule],
  controllers: [B2bGiftingController, B2bGiftingAdminController],
  providers: [B2bGiftingService],
})
export class B2bGiftingModule {}
