import { Module } from '@nestjs/common';
import { LifecycleService } from './lifecycle.service';
import { RemarketingService } from './remarketing.service';
import { ReviewInviteService } from './review-invite.service';
import { CouponClaimExpiryService } from './coupon-claim-expiry.service';
import { BrandFollowDigestService } from './brand-follow-digest.service';
import { ViewedPriceNoticeService } from './viewed-price-notice.service';
import { CartRecoveryService } from './cart-recovery.service';
import { ReorderCycleReminderService } from './reorder-cycle-reminder.service';
import { ReminderPreviewController } from './reminder-preview.controller';
import { ReminderPreviewService } from './reminder-preview.service';
import { RepurchaseCallController } from './repurchase-call.controller';
import { RepurchaseCallService } from './repurchase-call.service';

@Module({
  controllers: [ReminderPreviewController, RepurchaseCallController],
  providers: [
    RepurchaseCallService,
    LifecycleService,
    RemarketingService,
    CartRecoveryService,
    ReviewInviteService,
    CouponClaimExpiryService,
    BrandFollowDigestService,
    ViewedPriceNoticeService,
    ReorderCycleReminderService,
    ReminderPreviewService,
  ],
  exports: [LifecycleService, RemarketingService],
})
export class LifecycleModule {}
