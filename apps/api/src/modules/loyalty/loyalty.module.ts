import { Global, Module } from '@nestjs/common';
import { LoyaltyService } from './loyalty.service';
import { LoyaltyController } from './loyalty.controller';
import { LoyaltyCron } from './loyalty.cron';
import { LoyaltyExpiryService } from './loyalty-expiry.service';
import { TierDropNoticeService } from './tier-drop-notice.service';
import { GoodwillCreditController } from './goodwill-credit.controller';
import { GoodwillCreditService } from './goodwill-credit.service';
import { GoodwillNoticeService } from './goodwill-notice.service';
import { RefillSwapRewardService } from './refill-swap-reward.service';
import { ZaloOaMessageClient } from '../integrations/zalo-oa/zalo-oa-message.client';
import { VouchersModule } from '../vouchers/vouchers.module';

@Global()
@Module({
  imports: [VouchersModule],
  controllers: [LoyaltyController, GoodwillCreditController],
  providers: [LoyaltyService, LoyaltyCron, LoyaltyExpiryService, TierDropNoticeService, GoodwillCreditService, GoodwillNoticeService, RefillSwapRewardService, ZaloOaMessageClient],
  exports: [LoyaltyService],
})
export class LoyaltyModule {}
