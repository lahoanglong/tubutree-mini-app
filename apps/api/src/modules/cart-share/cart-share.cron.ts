import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { CRON_TZ } from '../../common/cron-tz';
import { safePrismaLogText } from '../../common/prisma-log-safe';
import { PrismaService } from '../../prisma/prisma.service';
import { CartShareService } from './cart-share.service';

@Injectable()
export class CartShareCron {
  private readonly logger = new Logger(CartShareCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly shares: CartShareService,
  ) {}

  @Cron('0 25 * * * *', { timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 2 })
  async purge(): Promise<void> {
    try {
      const run = await runExclusive(this.prisma, 'cart-share-purge', () => this.shares.purgeExpired());
      if (!run.acquired) return markCronSkipped('LOCKED');
      if (run.value > 0) this.logger.log(`Xoá ${run.value} link giỏ hàng quá hạn.`);
    } catch (err) {
      this.logger.error(`Dọn link giỏ hàng lỗi: ${safePrismaLogText(err instanceof Error ? err : new Error('không rõ')).summary}`);
    }
  }
}
