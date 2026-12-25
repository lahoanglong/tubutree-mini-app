import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ChodeliPartnerFailedOrders } from './chodeli-partner-failed-orders';
import { ChodeliPartnerOrderAlertService } from './chodeli-partner-order.alert.service';
import { ChodeliPartnerOrderAdminController } from './chodeli-partner-order.admin.controller';
import { ChodeliPartnerOrderProcessor } from './chodeli-partner-order.processor';
import { CHODELI_PARTNER_ORDER_QUEUE } from './chodeli-partner-order.queue';
import { ChodeliPartnerOrderSender } from './chodeli-partner-order.sender';
import { ChodeliPartnerOrderSweeper } from './chodeli-partner-order.sweeper';

/** Cầu đẩy đơn `cho-deli` sang ERP Chợ Deli. Cờ `PARTNER_B2C_ORDER_WEBHOOK_ENABLED` mặc định tắt: module vẫn nạp, cron thoát ngay, không có lời gọi ra ngoài. */
@Module({
  imports: [BullModule.registerQueue({ name: CHODELI_PARTNER_ORDER_QUEUE })],
  controllers: [ChodeliPartnerOrderAdminController],
  providers: [ChodeliPartnerFailedOrders, ChodeliPartnerOrderAlertService, ChodeliPartnerOrderSender, ChodeliPartnerOrderSweeper, ChodeliPartnerOrderProcessor],
  exports: [ChodeliPartnerFailedOrders],
})
export class ChodeliPartnerOrderModule {}
