import { Module } from '@nestjs/common';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { MemberPricingController } from './member-pricing.controller';
import { MemberPricingService } from './member-pricing.service';

@Module({
  imports: [LoyaltyModule],
  controllers: [MemberPricingController],
  providers: [MemberPricingService],
})
export class MemberPricingModule {}
