import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';
import { CRON_TZ } from '../../../common/cron-tz';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { ZaloCodService } from './zalo-cod.service';
import { ZaloOrderStatusService } from './zalo-order-status.service';

/** Hai việc nền của đơn COD qua Checkout SDK: khớp nốt notify chưa khớp, và báo kết quả đơn về Zalo. Nhiều tiến trình chạy chồng vẫn an toàn vì mỗi dòng được nhận phần trong DB. */
@Injectable()
export class ZaloCodCron {
  private readonly logger = new Logger(ZaloCodCron.name);
  private resolving = false;
  private reporting = false;

  constructor(
    private readonly cod: ZaloCodService,
    private readonly reports: ZaloOrderStatusService,
  ) {}

  @Cron('15 * * * * *', { name: 'payments.zalo-cod-notify', timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 5 })
  async resolveNotifies(): Promise<void> {
    if (!this.cod.configured) return markCronSkipped('NOT_CONFIGURED');
    if (this.resolving) return markCronSkipped('RUNNING');
    this.resolving = true;
    try {
      await this.cod.resolvePending();
    } catch (err) {
      this.logger.error(`Cron khớp notify COD của Zalo lỗi: ${safeErrorText(err)}`);
    } finally {
      this.resolving = false;
    }
  }

  @Cron('45 * * * * *', { name: 'payments.zalo-order-status', timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 5 })
  async reportOutcomes(): Promise<void> {
    if (!this.cod.configured) return markCronSkipped('NOT_CONFIGURED');
    if (this.reporting) return markCronSkipped('RUNNING');
    this.reporting = true;
    try {
      await this.reports.collect();
      const res = await this.reports.send();
      if (res.sent + res.failed > 0) this.logger.log(`Báo kết quả đơn COD cho Zalo: gửi được ${res.sent}, chưa được ${res.failed}.`);
    } catch (err) {
      this.logger.error(`Cron báo kết quả đơn COD cho Zalo lỗi: ${safeErrorText(err)}`);
    } finally {
      this.reporting = false;
    }
  }
}
