import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { CRON_TZ } from '../../common/cron-tz';
import { safePrismaLogText } from '../../common/prisma-log-safe';
import { PrismaService } from '../../prisma/prisma.service';
import { RestockGuestService } from './restock-guest.service';

@Injectable()
export class RestockGuestCron {
  private readonly logger = new Logger(RestockGuestCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly guest: RestockGuestService,
  ) {}

  @Cron('30 */5 * * * *', { timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 2 })
  async sweep(): Promise<void> {
    try {
      const run = await runExclusive(this.prisma, 'restock-guest', async () => {
        const purged = await this.guest.purgeExpired();
        await this.guest.markRestocked();
        return { purged, moved: await this.guest.convertVerified() };
      });
      if (!run.acquired) return markCronSkipped('LOCKED');
      const { purged, moved } = run.value;
      if (purged + moved > 0) this.logger.log(`Báo hàng về của khách chưa đăng nhập: xoá ${purged} dòng quá hạn, chuyển ${moved} dòng sang tài khoản.`);
    } catch (err) {
      // Chỉ bản tóm tắt: thông báo lỗi của Postgres có thể chép nguyên giá trị cột phone.
      this.logger.error(`Dọn số báo hàng về lỗi: ${safePrismaLogText(err instanceof Error ? err : new Error('không rõ')).summary}`);
    }
  }
}
