import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { CronLeaderModule } from './common/cron-leader/cron-leader.module';
import { APP_GUARD } from '@nestjs/core';
import { validateEnv } from './config/env.validation';
import { PrismaModule } from './prisma/prisma.module';
import { QueueModule } from './jobs/queue.module';
import { SystemConfigModule } from './modules/system-config/system-config.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { LoyaltyModule } from './modules/loyalty/loyalty.module';
import { CouponsModule } from './modules/coupons/coupons.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AdminGrowthModule } from './modules/admin-growth/admin-growth.module';
import { DataRetentionModule } from './modules/data-retention/data-retention.module';
import { AuthModule } from './modules/auth/auth.module';
import { SessionStateModule } from './modules/auth/session-state.module';
import { HealthModule } from './modules/health/health.module';
import { UsersModule } from './modules/users/users.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { EcoImpactModule } from './modules/eco-impact/eco-impact.module';
import { ReferralModule } from './modules/referral/referral.module';
import { CartModule } from './modules/cart/cart.module';
import { CheckoutModule } from './modules/checkout/checkout.module';
import { GuestCheckoutModule } from './modules/checkout/guest/guest-checkout.module';
import { EventWheelModule } from './modules/event-wheel/event-wheel.module';
import { EventQuestsModule } from './modules/event-quests/event-quests.module';
import { OrdersModule } from './modules/orders/orders.module';
import { MeSummaryModule } from './modules/me-summary/me-summary.module';
import { MemberPricingModule } from './modules/member-pricing/member-pricing.module';
import { DataExportModule } from './modules/data-export/data-export.module';
import { GameModule } from './modules/game/game.module';
import { DailyCheckInModule } from './modules/daily-check-in/daily-check-in.module';
import { FeedModule } from './modules/feed/feed.module';
import { AiAdvisorModule } from './modules/ai-advisor/ai-advisor.module';
import { FaqModule } from './modules/faq/faq.module';
import { ArticlesModule } from './modules/articles/articles.module';
import { ArticleAutopilotModule } from './modules/article-autopilot/article-autopilot.module';
import { ArticleIdeasModule } from './modules/article-ideas/article-ideas.module';
import { ClipsModule } from './modules/clips/clips.module';
import { SearchStatsModule } from './modules/search-stats/search-stats.module';
import { GroupBuyModule } from './modules/groupbuy/groupbuy.module';
import { WasteExchangeModule } from './modules/waste-exchange/waste-exchange.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { WishlistModule } from './modules/wishlist/wishlist.module';
import { RestockAlertsModule } from './modules/restock-alerts/restock-alerts.module';
import { ShortLinksModule } from './modules/short-links/short-links.module';
import { CartShareModule } from './modules/cart-share/cart-share.module';
import { VouchersModule } from './modules/vouchers/vouchers.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { LifecycleModule } from './modules/lifecycle/lifecycle.module';
import { AffiliateModule } from './modules/affiliate/affiliate.module';
import { CashbackModule } from './modules/cashback/cashback.module';
import { WalletModule } from './modules/wallet/wallet.module';
import { DealerModule } from './modules/dealer/dealer.module';
import { B2bGiftingModule } from './modules/b2b-gifting/b2b-gifting.module';
import { AdminModule } from './modules/admin/admin.module';
import { PancakeModule } from './modules/integrations/pancake/pancake.module';
import { GomdonModule } from './modules/integrations/gomdon/gomdon.module';
import { MssModule } from './modules/integrations/mss/mss.module';
import { ChodeliPartnerOrderModule } from './modules/integrations/chodeli/chodeli-partner-order.module';
import { PaymentModule } from './modules/integrations/payment/payment.module';
import { StorefrontModule } from './modules/storefront/storefront.module';
import { MerchantModule } from './modules/merchant/merchant.module';
import { FlowerPartnerModule } from './modules/flower-partner/flower-partner.module';
import { BrandModule } from './modules/brand/brand.module';
import { StaffModule } from './modules/staff/staff.module';
import { FlowerProofModule } from './modules/flower-proof/flower-proof.module';
import { FlashSaleModule } from './modules/flash-sale/flash-sale.module';
import { CampaignsModule } from './modules/campaigns/campaigns.module';
import { BundlesModule } from './modules/bundles/bundles.module';
import { MerchShelvesModule } from './modules/merch-shelves/merch-shelves.module';
import { ContentKitModule } from './modules/content-kit/content-kit.module';
import { AcademyModule } from './modules/academy/academy.module';
import { CskhModule } from './modules/cskh/cskh.module';
import { SupportChatModule } from './modules/support-chat/support-chat.module';
import { ExternalPointsModule } from './modules/external-points/external-points.module';
import { ChodeliSyncModule } from './modules/integrations/chodeli/chodeli-sync.module';
import { PartnerSyncModule } from './modules/integrations/partner-catalog-sync/partner-sync.module';
import { OpsModule } from './modules/ops/ops.module';
import { CspReportModule } from './modules/csp-report/csp-report.module';
import { ZaloOaModule } from './modules/integrations/zalo-oa/zalo-oa.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { AppThrottlerGuard } from './common/throttle/app-throttler.guard';
import { throttlerRootModule } from './common/throttle/throttle.config';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ScheduleModule.forRoot(),
    CronLeaderModule,
    throttlerRootModule(),
    PrismaModule,
    SessionStateModule,
    QueueModule,
    // Global cross-cutting
    SystemConfigModule,
    PricingModule,
    LoyaltyModule,
    CouponsModule,
    NotificationsModule,
    AnalyticsModule,
    AdminGrowthModule,
    DataRetentionModule,
    // Features
    AuthModule,
    HealthModule,
    UsersModule,
    CatalogModule,
    EcoImpactModule,
    ReferralModule,
    CartModule,
    CheckoutModule,
    GuestCheckoutModule,
    EventWheelModule,
    EventQuestsModule,
    OrdersModule,
    MeSummaryModule,
    MemberPricingModule,
    DataExportModule,
    GameModule,
    DailyCheckInModule,
    FeedModule,
    FaqModule,
    ArticlesModule,
    SearchStatsModule,
    ArticleIdeasModule,
    ArticleAutopilotModule,
    ClipsModule,
    AiAdvisorModule,
    GroupBuyModule,
    WasteExchangeModule,
    ReviewsModule,
    WishlistModule,
    RestockAlertsModule,
    ShortLinksModule,
    CartShareModule,
    VouchersModule,
    SubscriptionsModule,
    LifecycleModule,
    AffiliateModule,
    CashbackModule,
    WalletModule,
    DealerModule,
    B2bGiftingModule,
    AdminModule,
    PancakeModule,
    GomdonModule,
    MssModule,
    ChodeliPartnerOrderModule,
    PaymentModule,
    StorefrontModule,
    MerchantModule,
    FlowerPartnerModule,
    BrandModule,
    StaffModule,
    FlowerProofModule,
    FlashSaleModule,
    CampaignsModule,
    BundlesModule,
    MerchShelvesModule,
    ContentKitModule,
    AcademyModule,
    CskhModule,
    SupportChatModule,
    ExternalPointsModule,
    ChodeliSyncModule,
    PartnerSyncModule,
    OpsModule,
    CspReportModule,
    ZaloOaModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
  ],
})
export class AppModule {}
