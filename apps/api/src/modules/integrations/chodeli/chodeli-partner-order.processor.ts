import { Processor, WorkerHost } from '@nestjs/bullmq';
import { UnrecoverableError, type Job } from 'bullmq';
import { ChodeliPartnerOrderAlertService } from './chodeli-partner-order.alert.service';
import {
  CHODELI_PARTNER_ORDER_CANCEL_JOB,
  CHODELI_PARTNER_ORDER_QUEUE,
  type ChodeliPartnerOrderJobData,
} from './chodeli-partner-order.queue';
import {
  CHODELI_CANCEL_MANUAL,
  ChodeliPartnerOrderSender,
  type ChodeliPartnerOrderOutcome,
} from './chodeli-partner-order.sender';

/** Ít luồng song song: ERP Chợ Deli là một hệ nhỏ, gửi dồn chỉ đổi lấy 429. */
@Processor(CHODELI_PARTNER_ORDER_QUEUE, { concurrency: 2 })
export class ChodeliPartnerOrderProcessor extends WorkerHost {
  constructor(
    private readonly sender: ChodeliPartnerOrderSender,
    private readonly alerts: ChodeliPartnerOrderAlertService,
  ) {
    super();
  }

  async process(job: Job<ChodeliPartnerOrderJobData>): Promise<ChodeliPartnerOrderOutcome> {
    const attempt = job.attemptsMade + 1;
    try {
      if (job.name !== CHODELI_PARTNER_ORDER_CANCEL_JOB)
        return await this.sender.deliver(job.data.code, attempt);
      return await this.sender.deliverCancel(job.data.code);
    } catch (err) {
      // Lỗi dứt khoát: báo Admin ngay (lỗi tạm do bộ quét báo sau 30 phút).
      if (err instanceof UnrecoverableError && err.message === CHODELI_CANCEL_MANUAL) {
        await this.alerts.alert(
          job.data.code,
          'cancel_manual',
          'từ chối nháp đơn này trên ERP rồi bấm Đã kiểm tay',
        );
      } else if (err instanceof UnrecoverableError) {
        const reason = err.message.replace(/^chodeli_(http_)?/, '').slice(0, 60);
        await this.alerts.alert(
          job.data.code,
          'rejected',
          `${job.name === CHODELI_PARTNER_ORDER_CANCEL_JOB ? 'huỷ đơn, ' : ''}${reason}`,
        );
      }
      throw err;
    }
  }
}
