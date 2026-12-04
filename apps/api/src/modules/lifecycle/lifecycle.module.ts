import { Module } from '@nestjs/common';
import { LifecycleService } from './lifecycle.service';
import { RemarketingService } from './remarketing.service';
import { ReviewInviteService } from './review-invite.service';
import { CouponClaimExpiryService } from './coupon-claim-expiry.service';
import { BrandFollowDigestService } from './brand-follow-digest.service';
import { ViewedPriceNoticeService } from './viewed-price-notice.service';

@Module({
  providers: [LifecycleService, RemarketingService, ReviewInviteService, CouponClaimExpiryService, BrandFollowDigestService, ViewedPriceNoticeService],
  exports: [LifecycleService, RemarketingService],
})
export class LifecycleModule {}
