import { Module } from '@nestjs/common';
import { LifecycleService } from './lifecycle.service';
import { RemarketingService } from './remarketing.service';
import { ReviewInviteService } from './review-invite.service';
import { BrandFollowDigestService } from './brand-follow-digest.service';

@Module({
  providers: [LifecycleService, RemarketingService, ReviewInviteService, BrandFollowDigestService],
  exports: [LifecycleService, RemarketingService],
})
export class LifecycleModule {}
