import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { PrismaService } from '../../../prisma/prisma.service';
import { CRON_TZ } from '../../../common/cron-tz';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';
import { RECONCILE_WINDOW_HOURS, ZaloCheckoutService } from './zalo-checkout.service';

export type ZaloCheckoutReconcileResult =
  | { skipped: 'RUNNING' | 'NOT_CONFIGURED' }
  | { scanned: number; paid: number; failed: number; pending: number; errors: number };

/**
 * Callback Checkout SDK có thể thất lạc và Mini App có thể bị tắt trước khi đồng bộ. Cron hỏi Zalo (get-status) các lần thử đã biết mã đơn Zalo
 * mà chưa ghi nhận tiền, trong 48 giờ, qua đúng đường của callback (ZaloCheckoutService.applyStatus). Lần thử đã ghi thất bại vẫn được hỏi lại,
 * thưa hơn, vì thành công muộn của cùng lệnh vẫn có thể về. Lần thử chưa biết mã đơn Zalo (Mini App chưa kịp báo) thì không tra được.
 */
@Injectable()
export class ZaloCheckoutReconcileCron {
  private readonly logger = new Logger(ZaloCheckoutReconcileCron.name);
  private running = false;
  static readonly MIN_AGE_MINUTES = 3;
  static readonly REQUERY_GAP_MINUTES = 4;
  static readonly FAILED_REQUERY_GAP_MINUTES = 60;
  static readonly BATCH_SIZE = 50;

  constructor(
    private readonly prisma: PrismaService,
    private readonly checkout: ZaloCheckoutService,
  ) {}

  @Cron('40 */5 * * * *', { name: 'payments.zalo-checkout-reconcile', timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 2 })
  async handleCron(): Promise<void> {
    try {
      const res = await this.reconcile();
      if ('scanned' in res && res.scanned > 0) {
        this.logger.log(`Đối soát Checkout Zalo: hỏi ${res.scanned} lệnh — đã trả hoặc đã chọn COD ${res.paid}, thất bại ${res.failed}, chưa trả ${res.pending}, lỗi ${res.errors}.`);
      }
    } catch (err) {
      this.logger.error(`Cron đối soát Checkout Zalo lỗi: ${safeErrorText(err)}`);
    }
  }

  async reconcile(now: Date = new Date()): Promise<ZaloCheckoutReconcileResult> {
    if (!this.checkout.configured) {
      markCronSkipped('NOT_CONFIGURED');
      return { skipped: 'NOT_CONFIGURED' };
    }
    if (this.running) {
      markCronSkipped('RUNNING');
      return { skipped: 'RUNNING' };
    }
    this.running = true;
    try {
      const ago = (min: number) => new Date(now.getTime() - min * 60_000);
      const attempts = await this.prisma.paymentAttempt.findMany({
        where: {
          provider: 'ZALO_CHECKOUT',
          succeededAt: null,
          // Đơn đã huỷ/lệch tiền: applyGatewayPayment đã đóng lệnh, hỏi tiếp chỉ thêm tải.
          resolvedAt: null,
          gatewayOrderId: { not: null },
          createdAt: { gte: new Date(now.getTime() - RECONCILE_WINDOW_HOURS * 3_600_000), lte: ago(ZaloCheckoutReconcileCron.MIN_AGE_MINUTES) },
          OR: [
            { failedAt: null, OR: [{ lastQueriedAt: null }, { lastQueriedAt: { lte: ago(ZaloCheckoutReconcileCron.REQUERY_GAP_MINUTES) } }] },
            { failedAt: { not: null }, OR: [{ lastQueriedAt: null }, { lastQueriedAt: { lte: ago(ZaloCheckoutReconcileCron.FAILED_REQUERY_GAP_MINUTES) } }] },
          ],
        },
        select: { id: true, appTransId: true, gatewayOrderId: true },
        orderBy: [{ lastQueriedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
        take: ZaloCheckoutReconcileCron.BATCH_SIZE,
      });
      const result = { scanned: attempts.length, paid: 0, failed: 0, pending: 0, errors: 0 };
      for (const a of attempts) {
        try {
          const status = await this.checkout.reconcileAttempt(a.appTransId, a.gatewayOrderId!);
          if (status === 'PAID' || status === 'CONFIRMED') result.paid += 1;
          else if (status === 'FAILED') result.failed += 1;
          else result.pending += 1;
        } catch (err) {
          result.errors += 1;
          this.logger.warn(`Không tra được Checkout Zalo ${a.appTransId}: ${safeErrorText(err)}`);
        }
        await this.prisma.paymentAttempt.update({ where: { id: a.id }, data: { lastQueriedAt: now } });
      }
      return result;
    } finally {
      this.running = false;
    }
  }
}
