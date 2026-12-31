import { Module } from '@nestjs/common';
import { AdminService } from './admin.service';
import { AdminController } from './admin.controller';
import { AdminUsersController } from './admin-users.controller';
import { AccountMergeController } from './account-merge/account-merge.controller';
import { AccountMergeService } from './account-merge/account-merge.service';
import { ImageRegistryModule } from '../catalog/image-registry.module';
import { UserBlockService } from './user-block.service';
import { AdminEngagementController } from './admin-engagement.controller';
import { AdminEngagementService } from './admin-engagement.service';
import { AdminGameSeasonController } from './admin-game-season.controller';
import { AdminGameSeasonService } from './admin-game-season.service';
import { AdminGameQuizController } from './admin-game-quiz.controller';
import { GameQuizService } from '../game/game-quiz.service';
import { AdminGameMiniController } from './admin-game-mini.controller';
import { GameMiniAdminService } from '../game/mini/game-mini-admin.service';
import { GameMiniContentService } from '../game/mini/game-mini-content.service';
import { AdminCouponBatchController } from './admin-coupon-batch.controller';
import { AdminCouponBatchService } from './admin-coupon-batch.service';
import { AdminReportsController } from './admin-reports.controller';
import { AdminReportsService } from './admin-reports.service';
import { CatalogModule } from '../catalog/catalog.module';
import { OrdersModule } from '../orders/orders.module';
import { StaffModule } from '../staff/staff.module';
import { MerchantModule } from '../merchant/merchant.module';
// Thao tác vận đơn thu gom (tạo lại / huỷ) + tình trạng tích hợp — dùng GomdonOrderService/GomdonClient
// đã export. GomdonModule không import ngược AdminModule nên không có vòng phụ thuộc.
import { GomdonModule } from '../integrations/gomdon/gomdon.module';
import { GoLiveController } from './golive/golive.controller';
import { GoLiveCockpitService } from './golive/golive-cockpit.service';
import { GoLivePilotService } from './golive/golive-pilot.service';
import { BulkOpsController } from './bulk-ops/bulk-ops.controller';
import { OrderBulkStatusService } from './bulk-ops/order-bulk-status.service';
import { PancakeReconcileController } from './pancake-reconcile/pancake-reconcile.controller';
import { PancakeCatalogDiffService } from './pancake-reconcile/pancake-catalog-diff.service';
import { PancakeSyncHooksModule } from '../integrations/pancake/pancake-sync-hooks.module';
import { AccountingExportController } from './accounting-export/accounting-export.controller';
import { OrderStaffNoteController } from './order-staff-note.controller';
import { ReviewImageModerationController } from './review-image-moderation.controller';
import { ReviewImageModerationService } from './review-image-moderation';
import { ReviewImageAssessmentService } from '../reviews/review-image-assessment.service';
import { ProductBulkController } from './bulk-ops/product-bulk.controller';
import { ProductBulkService } from './bulk-ops/product-bulk.service';
import { FlashSaleModule } from '../flash-sale/flash-sale.module';
import { OrderStaffNoteService } from './order-staff-note.service';
import { OrderZaloMessagesController } from './order-zalo-messages.controller';
import { OrderZaloMessagesService } from './order-zalo-messages.service';
import { MssAdminCommandsController } from './mss-admin-commands.controller';
import { MssAdminCommandsService } from './mss-admin-commands.service';
import { CampaignReadinessController } from './campaign-readiness.controller';
import { CustomerRetentionController } from './customer-retention.controller';
import { CustomerRetentionService } from './customer-retention.service';
import { CampaignAlertService } from './campaign-alert.service';
import { CampaignReadinessService } from './campaign-readiness.service';
import { ZonesReadinessController } from './zones-readiness.controller';
import { ZonesReadinessService } from './zones-readiness.service';
import { ScreenViewsController } from './screen-views/screen-views.controller';
import { ScreenViewsService } from './screen-views/screen-views.service';
import { AdminOrderDeleteController } from './admin-order-delete.controller';
import { AdminOrderDeleteService } from './admin-order-delete.service';

@Module({
  imports: [ImageRegistryModule, CatalogModule, FlashSaleModule, OrdersModule, StaffModule, GomdonModule, MerchantModule, PancakeSyncHooksModule],
  controllers: [ScreenViewsController, ZonesReadinessController,AdminController, ProductBulkController, AdminUsersController, AccountMergeController, AdminEngagementController, AdminGameSeasonController, AdminGameQuizController, AdminGameMiniController, AdminCouponBatchController, AdminReportsController, GoLiveController, BulkOpsController, PancakeReconcileController, AccountingExportController, OrderStaffNoteController, OrderZaloMessagesController, CampaignReadinessController, CustomerRetentionController, ReviewImageModerationController, MssAdminCommandsController, AdminOrderDeleteController],
  providers: [AdminOrderDeleteService, ScreenViewsService,ZonesReadinessService,PancakeCatalogDiffService, ProductBulkService, AdminService, UserBlockService, AccountMergeService, AdminEngagementService, AdminGameSeasonService, GameQuizService, GameMiniAdminService, GameMiniContentService, AdminCouponBatchService, AdminReportsService, GoLiveCockpitService, GoLivePilotService, OrderBulkStatusService, OrderStaffNoteService, OrderZaloMessagesService, CampaignReadinessService, CustomerRetentionService, CampaignAlertService, ReviewImageModerationService, ReviewImageAssessmentService, MssAdminCommandsService],
})
export class AdminModule {}
