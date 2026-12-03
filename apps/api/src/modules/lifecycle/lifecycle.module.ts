import { Module } from '@nestjs/common';
import { LifecycleService } from './lifecycle.service';
import { RemarketingService } from './remarketing.service';
import { ReviewInviteService } from './review-invite.service';
import { CouponClaimExpiryService } from './coupon-claim-expiry.service';
import { BrandFollowDigestService } from './brand-follow-digest.service';

@Module({
  providers: [LifecycleService, RemarketingService, ReviewInviteService, CouponClaimExpiryService, BrandFollowDigestService],
  exports: [LifecycleService, RemarketingService],
})
export class LifecycleModule {}
