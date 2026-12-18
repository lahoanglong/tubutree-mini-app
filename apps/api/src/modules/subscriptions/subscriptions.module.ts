import { Module } from '@nestjs/common';
import { SubscriptionsService } from './subscriptions.service';
import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionBoxesService } from './subscription-boxes.service';
import { SubscriptionBoxesController } from './subscription-boxes.controller';
import { SubscriptionUpcomingService } from './subscription-upcoming.service';
import { SubscriptionMrrService } from './subscription-mrr.service';
import { SubscriptionsAdminController } from './subscriptions-admin.controller';
import { PancakeModule } from '../integrations/pancake/pancake.module';
import { WalletModule } from '../wallet/wallet.module';

// Pricing/Loyalty/SystemConfig/Notifications đều @Global — không cần import.
@Module({
  imports: [PancakeModule, WalletModule],
  controllers: [SubscriptionsController, SubscriptionBoxesController, SubscriptionsAdminController],
  providers: [SubscriptionsService, SubscriptionBoxesService, SubscriptionUpcomingService, SubscriptionMrrService],
  exports: [SubscriptionsService, SubscriptionBoxesService],
})
export class SubscriptionsModule {}
