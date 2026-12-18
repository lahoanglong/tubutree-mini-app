import { getQueueToken } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { QUEUE_NOTIFICATIONS } from '../../jobs/queues';
import { FLASH_ADMISSION_STORE, FlashAdmissionService, RedisFlashAdmissionStore } from './flash-admission';
import { FlashSaleService } from './flash-sale.service';
import { FlashSaleController } from './flash-sale.controller';
import { FlashSaleAdminController } from './flash-sale-admin.controller';
import { FlashAllowanceController } from './flash-allowance.controller';
import { FlashAllowanceService } from './flash-allowance.service';
import { LifecycleModule } from '../lifecycle/lifecycle.module';

@Module({
  imports: [LifecycleModule],
  controllers: [FlashSaleController, FlashAllowanceController, FlashSaleAdminController],
  providers: [
    FlashSaleService,
    FlashAllowanceService,
    FlashAdmissionService,
    // Cổng vào Giờ vàng nằm trên kết nối Redis sẵn có của BullMQ. App dựng không có QueueModule (vài test) thì không có kho: cổng cho qua.
    {
      provide: FLASH_ADMISSION_STORE,
      inject: [{ token: getQueueToken(QUEUE_NOTIFICATIONS), optional: true }],
      useFactory: (q?: Queue) => (q ? new RedisFlashAdmissionStore(q) : undefined),
    },
  ],
  exports: [FlashSaleService, FlashAdmissionService],
})
export class FlashSaleModule {}
