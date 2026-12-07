import { Module } from '@nestjs/common';
import { CouponsModule } from '../coupons/coupons.module';
import { FlashSaleModule } from '../flash-sale/flash-sale.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { MemberPricingController } from './member-pricing.controller';
import { MemberPricingService } from './member-pricing.service';

@Module({
  imports: [LoyaltyModule, CouponsModule, FlashSaleModule],
  controllers: [MemberPricingController],
  providers: [MemberPricingService],
})
export class MemberPricingModule {}
