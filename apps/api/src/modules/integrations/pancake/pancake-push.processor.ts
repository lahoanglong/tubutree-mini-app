import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Optional } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { PrismaService } from '../../../prisma/prisma.service';
import { clearAttentionAfterBothCancelled } from './pancake-attention';
import { PANCAKE_CANCEL, PancakeOrderService } from './pancake-order.service';
import { QUEUE_PANCAKE_PUSH } from '../../../jobs/queues';
import { PANCAKE_JOB_CANCEL, PANCAKE_JOB_COD_SWITCH, PANCAKE_JOB_CUSTOMER_EDIT, PANCAKE_JOB_DELETE, PANCAKE_JOB_PAYMENT,PANCAKE_JOB_STAFF_NOTE } from './pancake-queue';
import { PancakeCancelRefusedError, pancakeErrorText } from './pancake-outbound';
import { classifyPushError, isPermanentPushError, PUSH_ERROR_KIND } from './pancake-push-error';

/**
 * Worker queue pancake-push (outbound). Retry+backoff (5 lần, exponential 2s) do BullMQ tự quản qua
 * defaultJobOptions (jobs/queue.module.ts). Ném lỗi tiếp để BullMQ đếm attempt.
 *  - push: tạo đơn. Mỗi lần lỗi ghi lý do lên đơn (admin thấy); lần cuối chốt FAILED + "Cần xử lý Pancake" (lỗi tạm
 *    của đơn mới thì chưa — xem PancakeOrderService.PUSH_ATTENTION_GRACE_MINUTES). Thiếu dữ liệu người nhận hay Pancake
 *    từ chối dứt khoát (4xx) thì dừng ngay (thử lại không giúp gì); cron cứu hộ vẫn thử lại thưa dần.
 *  - payment / cancel: cập nhật "đã thanh toán" / huỷ đơn Pancake; lần cuối báo admin xử lý tay (Pancake từ chối lệnh huỷ
 *    thì chốt và báo ngay lượt đầu).
 *  - cod-switch: khách đổi đơn chuyển khoản sang COD → sửa ghi chú/thẻ đơn Pancake; lần cuối báo admin sửa tay.
 *  - customer-edit: khách tự sửa địa chỉ/ghi chú → sửa đơn Pancake rồi đọc lại; lần cuối (hoặc đọc lại lệch) báo admin sửa tay.
 *  - staff-note: ghi chú nội bộ cho kho đổi (cờ pancake.staff_note_enabled) → PUT lại ghi chú đơn Pancake; lần cuối chỉ ghi log lỗi.
 */
@Processor(QUEUE_PANCAKE_PUSH)
export class PancakePushProcessor extends WorkerHost {
  private readonly logger = new Logger(PancakePushProcessor.name);

  constructor(
    private readonly pancakeOrder: PancakeOrderService,
    @Optional() private readonly prisma?: PrismaService,
  ) {
    super();
  }

  /** `cancelOnPancake` trả về êm cả khi chưa huỷ được (đã giao vận chuyển, Pancake chưa cấu hình), nên đọc lại kết quả đã ghi rồi mới gỡ. */
  private async settleAttentionIfBothCancelled(orderId: string): Promise<void> {
    if (!this.prisma) return;
    try {
      const row = await this.prisma.order.findUnique({ where: { id: orderId }, select: { status: true, pancakeCancelStatus: true } });
      const goneOnPancake = row?.pancakeCancelStatus === PANCAKE_CANCEL.CANCELLED || row?.pancakeCancelStatus === PANCAKE_CANCEL.NOT_FOUND;
      if (row?.status === 'CANCELLED' && goneOnPancake) await clearAttentionAfterBothCancelled(this.prisma, orderId);
    } catch (err) {
      this.logger.warn(`Không gỡ được "Cần xử lý Pancake" của đơn ${orderId} đã huỷ ở cả hai bên: ${pancakeErrorText(err)}`);
    }
  }

  async process(job: Job<{ orderId: string }>): Promise<void> {
    const attempts = job.opts.attempts ?? 1;
    const final = job.attemptsMade + 1 >= attempts;
    const { orderId } = job.data;

    if (job.name === PANCAKE_JOB_DELETE) {
      await this.pancakeOrder.deleteOnPancake(orderId, final);
      return;
    }
    if (job.name === PANCAKE_JOB_CANCEL) {
      try {
        await this.pancakeOrder.cancelOnPancake(orderId, final);
      } catch (err) {
        // Đã ghi FAILED + báo huỷ tay ngay lượt này: BullMQ thử lại 4 lần nữa cũng nhận cùng lời từ chối.
        if (err instanceof PancakeCancelRefusedError) throw new UnrecoverableError(pancakeErrorText(err));
        throw err;
      }
      await this.settleAttentionIfBothCancelled(orderId);
      return;
    }
    if (job.name === PANCAKE_JOB_COD_SWITCH) {
      try {
        await this.pancakeOrder.syncCodSwitch(orderId, final);
      } catch (err) {
        if (classifyPushError(err) === PUSH_ERROR_KIND.CONFIG) throw new UnrecoverableError(pancakeErrorText(err));
        throw err;
      }
      return;
    }
    if (job.name === PANCAKE_JOB_CUSTOMER_EDIT) {
      try {
        await this.pancakeOrder.syncCustomerEdit(orderId, final);
      } catch (err) {
        if (classifyPushError(err) === PUSH_ERROR_KIND.CONFIG) throw new UnrecoverableError(pancakeErrorText(err));
        throw err;
      }
      return;
    }
    // Phải đứng trước nhánh cuối: tên job lạ rơi xuống pushOrder.
    if (job.name === PANCAKE_JOB_STAFF_NOTE) {
      try {
        await this.pancakeOrder.syncStaffNote(orderId, final);
      } catch (err) {
        if (classifyPushError(err) === PUSH_ERROR_KIND.CONFIG) throw new UnrecoverableError(pancakeErrorText(err));
        throw err;
      }
      return;
    }
    if (job.name === PANCAKE_JOB_PAYMENT) {
      try {
        await this.pancakeOrder.syncPayment(orderId, final);
      } catch (err) {
        // Khoá API sai: thử lại 4 lần nữa cũng 401/403, chỉ thêm tải lên Pancake.
        if (classifyPushError(err) === PUSH_ERROR_KIND.CONFIG) throw new UnrecoverableError(pancakeErrorText(err));
        throw err;
      }
      return;
    }

    try {
      await this.pancakeOrder.pushOrder(orderId);
    } catch (err) {
      // Thiếu dữ liệu người nhận, khoá API sai (401/403) hay Pancake từ chối dứt khoát (4xx, không phải mất kết nối/5xx/408/429, và 409/425 khi tạo đơn):
      // thử lại ngay không giúp gì. Một nguồn phân loại: pancake-push-error.ts.
      const unrecoverable = isPermanentPushError(classifyPushError(err));
      if (final || unrecoverable) {
        this.logger.error(`Đẩy Pancake THẤT BẠI (lần ${job.attemptsMade + 1}) cho đơn ${orderId}: ${pancakeErrorText(err)}`);
      }
      await this.pancakeOrder
        .markPushFailure(orderId, err, final || unrecoverable)
        .catch((e) => this.logger.error(`Không ghi được lỗi đẩy Pancake cho đơn ${orderId}: ${pancakeErrorText(e)}`));
      if (unrecoverable) throw new UnrecoverableError(pancakeErrorText(err));
      throw err;
    }
  }
}
