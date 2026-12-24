import { Module } from '@nestjs/common';
import { ZalopayService } from './zalopay.service';
import { BankTransferService } from './bank-transfer.service';
import { ZaloCheckoutService } from './zalo-checkout.service';
import { ZaloCodCron } from './zalo-cod.cron';
import { ZaloCodService } from './zalo-cod.service';
import { ZaloOrderStatusService } from './zalo-order-status.service';
import { PaymentController } from './payment.controller';
import { ZalopayReconcileCron } from './zalopay-reconcile.cron';
import { ZaloCheckoutReconcileCron } from './zalo-checkout-reconcile.cron';
import { PancakeSyncHooksModule } from '../pancake/pancake-sync-hooks.module';

@Module({
  imports: [PancakeSyncHooksModule],
  controllers: [PaymentController],
  providers: [
    ZalopayService,
    BankTransferService,
    ZaloCodService,
    ZaloCheckoutService,
    ZaloOrderStatusService,
    ZalopayReconcileCron,
    ZaloCheckoutReconcileCron,
    ZaloCodCron,
  ],
  exports: [ZalopayService, BankTransferService, ZaloCheckoutService],
})
export class PaymentModule {}
