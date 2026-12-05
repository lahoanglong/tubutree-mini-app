import { getQueueToken } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { AccountDeletionService, PARTNER_STORE_BLOCKERS } from './account-deletion.service';
import { ZaloConsentWebhookController } from './zalo-consent-webhook.controller';
import { CONSENT_REPLAY_STORE, MemoryConsentReplayStore, RedisConsentReplayStore } from './consent-replay.store';
import { QUEUE_NOTIFICATIONS } from '../../jobs/queues';
import { AdminAccountDeletionController } from './admin-account-deletion.controller';
import { ImageRegistryModule } from '../catalog/image-registry.module';
import { PancakeModule } from '../integrations/pancake/pancake.module';
import { SessionStateModule } from '../auth/session-state.module';
import { MerchantModule } from '../merchant/merchant.module';
import { MerchantFulfilmentService } from '../merchant/merchant-fulfilment.service';

@Module({
  imports: [ImageRegistryModule, PancakeModule, MerchantModule, SessionStateModule],
  controllers: [UsersController, AdminAccountDeletionController, ZaloConsentWebhookController],
  providers: [
    UsersService,
    AccountDeletionService,
    { provide: PARTNER_STORE_BLOCKERS, useExisting: MerchantFulfilmentService },
    // Kho nhớ webhook rút đồng ý đã xử lý nằm trên kết nối Redis sẵn có của BullMQ; app dựng không có QueueModule thì rơi về bộ nhớ tiến trình.
    {
      provide: CONSENT_REPLAY_STORE,
      inject: [{ token: getQueueToken(QUEUE_NOTIFICATIONS), optional: true }],
      useFactory: (q?: Queue) => (q ? new RedisConsentReplayStore(q) : new MemoryConsentReplayStore()),
    },
  ],
  exports: [UsersService],
})
export class UsersModule {}
