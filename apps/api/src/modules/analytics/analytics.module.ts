import { Global, Module } from '@nestjs/common';
import { AnalyticsEventsService } from './analytics-events.service';
import { AnalyticsAggregationService } from './analytics-aggregation.service';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsAdminController } from './analytics-admin.controller';
import { LaunchWatchService } from './launch-watch.service';
import { NoelMetricsController } from './noel-metrics.controller';
import { NoelMetricsService } from './noel-metrics.service';
import { PromoRoiController } from './promo-roi.controller';
import { PromoRoiService } from './promo-roi.service';
import { PurchaseFunnelService } from './purchase-funnel.service';
import { THROTTLE_REFUSAL_COUNTER } from '../../common/throttle/throttle.config';
import { ThrottleRefusalCounterService } from './throttle-refusal-counter.service';
import { WebhookRejectCounterService } from './webhook-reject-counter.service';
import { VitalsAdminController } from './vitals/vitals-admin.controller';
import { VitalsIngestGate } from './vitals/vitals-ingest.gate';
import { VitalsSummaryService } from './vitals/vitals-summary.service';
import { ZoneCheckoutFunnelService } from './zone-checkout-funnel';

@Global()
@Module({
  controllers: [AnalyticsController, AnalyticsAdminController, NoelMetricsController, PromoRoiController, VitalsAdminController],
  providers: [
    AnalyticsEventsService,
    AnalyticsAggregationService,
    LaunchWatchService,
    PurchaseFunnelService,
    NoelMetricsService,
    PromoRoiService,
    WebhookRejectCounterService,
    ThrottleRefusalCounterService,
    { provide: THROTTLE_REFUSAL_COUNTER, useExisting: ThrottleRefusalCounterService },
    VitalsIngestGate,
    VitalsSummaryService,
    ZoneCheckoutFunnelService,
  ],
  exports: [AnalyticsEventsService, WebhookRejectCounterService, PurchaseFunnelService, THROTTLE_REFUSAL_COUNTER],
})
export class AnalyticsModule {}
