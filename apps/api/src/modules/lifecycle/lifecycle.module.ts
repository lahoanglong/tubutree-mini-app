import { Module } from '@nestjs/common';
import { LifecycleService } from './lifecycle.service';
import { RemarketingService } from './remarketing.service';
import { ReviewInviteService } from './review-invite.service';
import { CouponClaimExpiryService } from './coupon-claim-expiry.service';
import { BrandFollowDigestService } from './brand-follow-digest.service';
import { ViewedPriceNoticeService } from './viewed-price-notice.service';
import { CartRecoveryService } from './cart-recovery.service';
import { ReorderCycleReminderService } from './reorder-cycle-reminder.service';

@Module({
  providers: [
    LifecycleService,
    RemarketingService,
    CartRecoveryService,
    ReviewInviteService,
    CouponClaimExpiryService,
    BrandFollowDigestService,
    ViewedPriceNoticeService,
    ReorderCycleReminderService,
  ],
  exports: [LifecycleService, RemarketingService],
})
export class LifecycleModule {}
