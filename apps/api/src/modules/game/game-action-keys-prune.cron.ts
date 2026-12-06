import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { CRON_TZ } from '../../common/cron-tz';
import { PrismaService } from '../../prisma/prisma.service';

/** Khoá chống gửi trùng chỉ cần sống đủ lâu cho lần thử lại sau lỗi mạng (phút đến giờ); 30 ngày là dư, quá hạn này bảng chỉ phình thêm. */
export const GAME_ACTION_KEYS_KEEP_DAYS = 30;
const BATCH_SIZE = 5_000;
const BATCH_PAUSE_MS = 200;

/** Mỗi đêm xoá khoá chống gửi trùng của game (spin, vé giữ lửa) quá 30 ngày, theo lô nhỏ có LIMIT như các cron dọn khác. */
@Injectable()
export class GameActionKeysPruneCron {
  private readonly logger = new Logger(GameActionKeysPruneCron.name);
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  // @Cron không tự bắt lỗi: lỗi ném ra ngoài là unhandledRejection.
  @Cron('0 55 4 * * *', { name: 'game-action-keys.prune', timeZone: CRON_TZ })
  @TrackCron()
  async handleCron(): Promise<void> {
    try {
      const { deleted } = await this.run();
      if (deleted > 0) this.logger.log(`Dọn khoá chống gửi trùng của game quá ${GAME_ACTION_KEYS_KEEP_DAYS} ngày: xoá ${deleted} dòng.`);
    } catch (err) {
      this.logger.error(`Cron dọn khoá chống gửi trùng của game lỗi: ${err instanceof Error ? (err.stack ?? err.message) : err}`);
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
      const cutoff = new Date(now.getTime() - GAME_ACTION_KEYS_KEEP_DAYS * 86_400_000);
      // Khoá lượt chạy (cron_leases), không giữ kết nối DB: nhiều instance cùng lên lịch thì chỉ một chạy.
      const run = await runExclusive(this.prisma, 'cron:game-action-keys.prune', async () => {
        let deleted = 0;
        for (;;) {
          const n = await this.prisma.$executeRaw`
            DELETE FROM game_action_keys WHERE id IN (SELECT id FROM game_action_keys WHERE "createdAt" < ${cutoff} LIMIT ${batchSize})`;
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
