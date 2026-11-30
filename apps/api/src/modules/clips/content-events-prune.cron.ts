import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { CRON_TZ } from '../../common/cron-tz';
import { PrismaService } from '../../prisma/prisma.service';

/** Thống kê Cẩm nang chỉ cho chọn tối đa 366 ngày, nhưng 6 tháng đã đủ để so mùa vụ; quá hạn này bảng chỉ phình thêm. */
export const CONTENT_EVENTS_KEEP_DAYS = 180;
const BATCH_SIZE = 5_000;
const BATCH_PAUSE_MS = 200;

/**
 * Mỗi đêm xoá sự kiện chạm nội dung quá 180 ngày, theo lô nhỏ có LIMIT để không giữ khoá dòng lâu (cùng cách với data-retention).
 * Đơn đã đóng dấu nguồn ở `orders`, nên xoá sự kiện không làm mất doanh thu đã quy cho bài/video.
 */
@Injectable()
export class ContentEventsPruneCron {
  private readonly logger = new Logger(ContentEventsPruneCron.name);
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  // @Cron không tự bắt lỗi: lỗi ném ra ngoài là unhandledRejection.
  @Cron('0 50 4 * * *', { name: 'content-events.prune', timeZone: CRON_TZ })
  @TrackCron()
  async handleCron(): Promise<void> {
    try {
      const { deleted } = await this.run();
      if (deleted > 0) this.logger.log(`Dọn sự kiện Cẩm nang quá ${CONTENT_EVENTS_KEEP_DAYS} ngày: xoá ${deleted} dòng.`);
    } catch (err) {
      this.logger.error(`Cron dọn sự kiện Cẩm nang lỗi: ${err instanceof Error ? (err.stack ?? err.message) : err}`);
    }
  }

  async run(now: Date = new Date(), opts: { batchSize?: number; pauseMs?: number } = {}): Promise<{ deleted: number }> {
    if (this.running) {
      markCronSkipped('RUNNING');
      return { deleted: 0 };
    }
    this.running = true;
    try {
      const batchSize = opts.batchSize ?? BATCH_SIZE;
      const pauseMs = opts.pauseMs ?? BATCH_PAUSE_MS;
      const cutoff = new Date(now.getTime() - CONTENT_EVENTS_KEEP_DAYS * 86_400_000);
      // Khoá lượt chạy (cron_leases), không giữ kết nối DB: nhiều instance cùng lên lịch thì chỉ một chạy.
      const run = await runExclusive(this.prisma, 'cron:content-events.prune', async () => {
        let deleted = 0;
        for (;;) {
          const n = await this.prisma.$executeRaw`
            DELETE FROM content_events WHERE id IN (SELECT id FROM content_events WHERE "createdAt" < ${cutoff} LIMIT ${batchSize})`;
          deleted += n;
          if (n < batchSize) return deleted;
          await new Promise((r) => setTimeout(r, pauseMs));
        }
      });
      if (!run.acquired) {
        markCronSkipped('LOCKED');
        return { deleted: 0 };
      }
      return { deleted: run.value };
    } finally {
      this.running = false;
    }
  }
}
