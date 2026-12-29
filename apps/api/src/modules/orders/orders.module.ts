import { Module } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { OrdersController } from './orders.controller';
import { OrderReversalService } from './order-reversal.service';
import { OrderStatusService } from './order-status.service';
import { OrderCountsService } from './order-counts.service';
import { PurchasedItemsService } from './purchased-items.service';
import { RepurchaseDueService } from './repurchase-due.service';
import { PendingPaymentExpiryCron } from './pending-payment-expiry.cron';
import { DeliveredEffectsResyncCron } from './delivered-effects-resync.cron';
import { ReversalEffectsResyncCron } from './reversal-effects-resync.cron';
import { StaffOrderNoticeResyncCron } from './staff-order-notice-resync.cron';
import { OrderWaybillReminderCron } from './waybill-reminder.cron';
import { StaffOrderZaloCron } from './staff-order-zalo.cron';
import { PurchasedItemsController } from './purchased-items.controller';
import { CustomerRefundsService } from './customer-refunds.service';
import { CustomerRefundsAdminController } from './customer-refunds-admin.controller';
import { OrderReturnsService } from './order-returns.service';
import { ReturnsAdminController } from './returns-admin.controller';
import { ReturnImagesController } from './return-images.controller';
import { MssOrderStatusController } from './mss-order-status.controller';
import { MssPaymentRescueService } from './mss-payment-rescue.service';
import { OrderCodSwitchService } from './order-cod-switch.service';
import { OrderCustomerEditService } from './order-customer-edit.service';
import { PickListController } from './pick-list.controller';
import { PickListService } from './pick-list.service';
import { DeliveredReviewInvite } from './delivered-review-invite';
import { CartModule } from '../cart/cart.module';
import { FlashSaleModule } from '../flash-sale/flash-sale.module';
import { PancakeSyncHooksModule } from '../integrations/pancake/pancake-sync-hooks.module';
import { GameModule } from '../game/game.module';
import { WastePickupModule } from '../waste-exchange/pickup/waste-pickup.module';

@Module({
  imports: [CartModule, FlashSaleModule, PancakeSyncHooksModule, WastePickupModule, GameModule],
  controllers: [OrdersController, PurchasedItemsController, CustomerRefundsAdminController, ReturnsAdminController, ReturnImagesController, MssOrderStatusController, PickListController],
  providers: [
    OrdersService,
    OrderReversalService,
    OrderStatusService,
    OrderCountsService,
    PurchasedItemsService,
    RepurchaseDueService,
    CustomerRefundsService,
    OrderReturnsService,
    PendingPaymentExpiryCron,
    DeliveredEffectsResyncCron,
    ReversalEffectsResyncCron,
    StaffOrderNoticeResyncCron,
    OrderWaybillReminderCron,
    StaffOrderZaloCron,
    MssPaymentRescueService,
    OrderCodSwitchService,
    OrderCustomerEditService,
    PickListService,
    DeliveredReviewInvite,
  ],
  // Xuất cho AdminModule/MerchantModule/PancakeModule — nguồn ghi Order.status
  // dùng chung để không lặp lại khối restock/refund + guard chuyển trạng thái.
  exports: [OrderReversalService, OrderStatusService, OrdersService, PurchasedItemsService, CustomerRefundsService, OrderReturnsService, OrderCodSwitchService],
})
export class OrdersModule {}
