import { Global, Module } from '@nestjs/common';
import { CouponsService } from './coupons.service';
import { CouponCleanupCron } from './coupon-cleanup.cron';
import { CouponClaimService } from './coupon-claim.service';
import { CouponCollectService } from './coupon-collect.service';
import { CouponAbuseGuard } from './coupon-abuse.service';
import { CouponsController } from './coupons.controller';

@Global()
@Module({
  controllers: [CouponsController],
  providers: [CouponsService, CouponCleanupCron, CouponClaimService, CouponCollectService, CouponAbuseGuard],
  exports: [CouponsService, CouponClaimService, CouponCollectService, CouponAbuseGuard],
})
export class CouponsModule {}
