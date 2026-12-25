import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { CRON_TZ } from '../../common/cron-tz';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { safeErrorText } from '../../common/prisma-log-safe';
import { AffiliateService } from '../affiliate/affiliate.service';
import { releasableHolds } from './guest-invite';

const MAX_PER_TICK = 200;
const LOCK_KEY = 'cron:referral.hold_release';

export type HoldReleaseResult = { skipped: 'LOCKED' } | { released: number; failed: number };

/**
 * Xét thưởng giới thiệu cho đơn đã giao đang chờ người mời xác minh SĐT (guest-invite.ts). Đi đúng đường xét thưởng lúc giao đơn nên mọi luật
 * (chống tự mời, trần tháng, đơn đã trả) áp dụng theo dữ liệu lúc này; idempotent theo reason. Xét xong, có thưởng hay không, thì bỏ dòng chờ;
 * lỗi thì để lại và xếp sau các dòng chưa thử.
 */
@Injectable()
export class ReferralHoldReleaseCron {
  private readonly logger = new Logger(ReferralHoldReleaseCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly affiliate: AffiliateService,
  ) {}

  // Toàn thân bọc try/catch: @Cron không tự bắt lỗi — lỗi ném ra ngoài là unhandledRejection.
  @Cron('30 */10 * * * *', { name: 'referral.hold-release', timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 2 })
  async handleCron(): Promise<void> {
    try {
      const res = await this.release();
      if ('released' in res && res.released > 0) this.logger.log(`Xét thưởng giới thiệu đang chờ: xong ${res.released} đơn.`);
    } catch (err) {
      this.logger.error(`Cron xét thưởng giới thiệu đang chờ lỗi: ${safeErrorText(err)}`);
    }
  }

  async release(): Promise<HoldReleaseResult> {
    const run = await runExclusive(this.prisma, LOCK_KEY, () => this.sweep());
    if (!run.acquired) {
      markCronSkipped('LOCKED');
      return { skipped: 'LOCKED' };
    }
    return run.value;
  }

  private async sweep(): Promise<{ released: number; failed: number }> {
    let released = 0;
    let failed = 0;
    for (const orderId of await releasableHolds(this.prisma, MAX_PER_TICK)) {
      try {
        const { held } = await this.affiliate.grantReferralReward(orderId);
        if (held) {
          await this.prisma.referralRewardHold.updateMany({ where: { orderId }, data: { triedAt: new Date() } });
          continue;
        }
        await this.prisma.referralRewardHold.deleteMany({ where: { orderId } });
        released += 1;
      } catch (err) {
        failed += 1;
        this.logger.error(`Đơn ${orderId}: xét thưởng giới thiệu đang chờ lỗi — ${safeErrorText(err)}`);
        await this.prisma.referralRewardHold.updateMany({ where: { orderId }, data: { triedAt: new Date() } }).catch(() => undefined);
      }
    }
    return { released, failed };
  }
}
