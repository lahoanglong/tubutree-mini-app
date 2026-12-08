import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module';
import { CheckoutModule } from '../checkout/checkout.module';
import { CouponsModule } from '../coupons/coupons.module';
import { FlashSaleModule } from '../flash-sale/flash-sale.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { MemberAutoCouponService } from './member-auto-coupon.service';
import { MemberPricingController } from './member-pricing.controller';
import { MemberPricingService } from './member-pricing.service';
import { PricingPreviewController } from './pricing-preview.controller';
import { PricingPreviewService } from './pricing-preview.service';

@Module({
  imports: [LoyaltyModule, CouponsModule, FlashSaleModule, CartModule, CheckoutModule],
  controllers: [MemberPricingController, PricingPreviewController],
  providers: [MemberPricingService, MemberAutoCouponService, PricingPreviewService],
})
export class MemberPricingModule {}
