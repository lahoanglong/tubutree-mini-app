import { Module } from '@nestjs/common';
import { PancakeSyncHooksModule } from '../integrations/pancake/pancake-sync-hooks.module';
import { ExternalChatService } from './external-chat.service';
import { ExternalClaimCron } from './external-claim.cron';
import { ExternalClaimLookupService } from './external-claim-lookup.service';
import { ExternalClaimPollService } from './external-claim-poll.service';
import { ExternalClaimService } from './external-claim.service';
import { ExternalClaimsAdminController } from './external-claims-admin.controller';
import { ExternalClaimsAdminService } from './external-claims-admin.service';
import { ExternalClaimsDailyReminderService } from './external-claims-daily-reminder.service';
import { ExternalClaimsNoPhoneBatchService } from './external-claims-no-phone-batch.service';
import { ExternalClaimsStaleBatchService } from './external-claims-stale-batch.service';
import { ExternalClaimsController, ExternalGuestClaimsController } from './external-claims.controller';
import { ExternalOrdersAdminController } from './external-orders-admin.controller';
import { ExternalOrdersAdminService } from './external-orders-admin.service';
import { ExternalPointsReadinessService } from './external-points-readiness';
import { ExternalPhotoClaimService } from './external-photo-claim.service';
import { ExternalGuestPhotoClaimsController, ExternalPhotoClaimsAdminController, ExternalPhotoClaimsController } from './external-photo-claims.controller';
import { TurnstileVerifier } from '../auth/web-login/turnstile';

@Module({
  imports: [PancakeSyncHooksModule],
  controllers: [
    ExternalOrdersAdminController,
    ExternalClaimsController,
    ExternalGuestClaimsController,
    ExternalClaimsAdminController,
    ExternalPhotoClaimsController,
    ExternalGuestPhotoClaimsController,
    ExternalPhotoClaimsAdminController,
  ],
  providers: [
    // R61 E3: Turnstile cho lối gửi ảnh đơn khi chưa đăng nhập (cùng cấu hình TURNSTILE_* với đăng nhập web).
    TurnstileVerifier,
    ExternalOrdersAdminService,
    ExternalClaimService,
    ExternalClaimLookupService,
    ExternalClaimPollService,
    ExternalClaimsAdminService,
    ExternalClaimsStaleBatchService,
    ExternalClaimsNoPhoneBatchService,
    ExternalChatService,
    ExternalClaimCron,
    ExternalPointsReadinessService,
    ExternalPhotoClaimService,
    ExternalClaimsDailyReminderService,
  ],
  exports: [ExternalChatService],
})
export class ExternalPointsModule {}
