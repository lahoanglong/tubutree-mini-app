import { type MiddlewareConsumer, Module, type NestModule, RequestMethod } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import {
  QUEUE_GOMDON_EVENTS,
  QUEUE_GOMDON_PUSH,
  QUEUE_NOTIFICATIONS,
  QUEUE_NOTIFICATIONS_INAPP_RETRY,
  QUEUE_PANCAKE_EVENTS,
  QUEUE_PANCAKE_PUSH,
  QUEUE_SUPPORT_CHAT_FORWARD,
  QUEUE_SUPPORT_CHAT_NOTIFY,
  QUEUE_ZALO_OA_EVENTS,
} from '../../jobs/queues';
import { ChodeliPartnerOrderModule } from '../integrations/chodeli/chodeli-partner-order.module';
import { GomdonModule } from '../integrations/gomdon/gomdon.module';
import { MssModule } from '../integrations/mss/mss.module';
import { MerchantModule } from '../merchant/merchant.module';
import { CronRunService } from './cron-run.service';
import { DailyDigestService } from './daily-digest.service';
import { LedgerDriftCron } from './ledger-drift.cron';
import { OpsController } from './ops.controller';
import { OpsEmailService } from './ops-email.service';
import { OPS_QUEUES, OpsHealthService } from './ops-health.service';
import { OpsInboxService } from './ops-inbox.service';
import { OpsWebhookEventsService } from './ops-webhook-events.service';
import { ServerErrorCounterService, ServerErrorCountMiddleware } from './server-error-counter.service';
import { ServerErrorSharedService } from './server-error-shared.service';

const QUEUES = [QUEUE_PANCAKE_PUSH, QUEUE_PANCAKE_EVENTS, QUEUE_GOMDON_PUSH, QUEUE_GOMDON_EVENTS, QUEUE_NOTIFICATIONS, QUEUE_NOTIFICATIONS_INAPP_RETRY, QUEUE_ZALO_OA_EVENTS, QUEUE_SUPPORT_CHAT_FORWARD, QUEUE_SUPPORT_CHAT_NOTIFY];

@Module({
  imports: [ChodeliPartnerOrderModule, GomdonModule, MerchantModule, MssModule],
  controllers: [OpsController],
  providers: [
    { provide: OPS_QUEUES, inject: QUEUES.map((q) => getQueueToken(q)), useFactory: (...queues: Queue[]) => queues },
    CronRunService,
    DailyDigestService,
    LedgerDriftCron,
    OpsEmailService,
    OpsHealthService,
    OpsInboxService,
    OpsWebhookEventsService,
    ServerErrorCounterService,
    ServerErrorSharedService,
  ],
  exports: [OpsHealthService],
})
export class OpsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(ServerErrorCountMiddleware).forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}
