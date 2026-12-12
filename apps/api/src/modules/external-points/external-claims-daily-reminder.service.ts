import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../common/cron-tz';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { notifyAdmins } from '../../common/notify-admins';
import { formatVnDate, vnDateKey } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { CONTESTED_RESULT } from './external-claim.rules';
import { reviewQueueWhere } from './external-points-attention';

/** Cờ riêng của lời nhắc; chủ yêu cầu MẶC ĐỊNH BẬT (12/12). Chỉ gửi tài khoản nội bộ (ADMIN + nhân viên CSKH), không gửi khách. */
export const EXTERNAL_CLAIMS_DAILY_REMINDER_KEY = 'ops.external_claims_daily_reminder_enabled';
export const EXTERNAL_CLAIMS_DAILY_REMINDER_TEMPLATE = 'OPS_EXTERNAL_CLAIMS_DAILY';
export const EXTERNAL_CLAIMS_DAILY_REMINDER_CRON = '0 0 9 * * *';

export interface ExternalClaimsBacklog {
  /** Claim REVIEW và claim đã cộng đang tranh chấp (cùng điều kiện với lọc "Đang kiểm duyệt"). */
  claims: number;
  /** Ảnh đơn chưa có trên Pancake đang chờ kiểm (R52). */
  photos: number;
  /** Lượt nhận đơn đang tranh chấp còn mở (R52). */
  contests: number;
  oldestAt: Date | null;
}

/**
 * R52 (chủ chốt 12/12: "nhớ nhắc admin tích hàng ngày"): 09:00 giờ VN mỗi ngày báo ADMIN và nhân viên CSKH số việc tích điểm đơn sàn đang chờ
 * và việc chờ lâu nhất, nút mở thẳng tab "Tích điểm đơn sàn" (mặc định lọc Đang kiểm duyệt). Không có việc chờ thì không gửi. Một tin mỗi người
 * mỗi ngày (khoá chống trùng theo ngày VN, nhiều máy chủ cùng chạy cũng chỉ một tin). Lời nhắc chỉ có số đếm và ngày, không tên hay SĐT khách.
 */
@Injectable()
export class ExternalClaimsDailyReminderService {
  private readonly logger = new Logger(ExternalClaimsDailyReminderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  @Cron(EXTERNAL_CLAIMS_DAILY_REMINDER_CRON, { name: 'external-claims.daily-reminder', timeZone: CRON_TZ })
  @TrackCron()
  async daily(): Promise<void> {
    const out = await this.run();
    if (out === 'DISABLED') markCronSkipped('DISABLED');
    else if (out === 'EMPTY') markCronSkipped('NOTHING_TO_DO');
  }

  async backlog(): Promise<ExternalClaimsBacklog> {
    const contestWhere = { result: CONTESTED_RESULT, resolvedAt: null };
    const [claims, photos, contests, oldestClaim, oldestPhoto, oldestContest] = await Promise.all([
      this.prisma.externalPointsClaim.count({ where: reviewQueueWhere }),
      this.prisma.externalPhotoClaim.count({ where: { state: 'REVIEW' } }),
      this.prisma.externalClaimAttempt.count({ where: contestWhere }),
      this.prisma.externalPointsClaim.findFirst({ where: reviewQueueWhere, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      this.prisma.externalPhotoClaim.findFirst({ where: { state: 'REVIEW' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      this.prisma.externalClaimAttempt.findFirst({ where: contestWhere, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    ]);
    const times = [oldestClaim, oldestPhoto, oldestContest].map((r) => r?.createdAt.getTime()).filter((t): t is number => typeof t === 'number');
    return { claims, photos, contests, oldestAt: times.length ? new Date(Math.min(...times)) : null };
  }

  /** DISABLED = cờ tắt; EMPTY = không có việc chờ (không gửi); SENT = đã gửi. */
  async run(now: Date = new Date()): Promise<'DISABLED' | 'EMPTY' | 'SENT'> {
    if ((await this.config.get<boolean>(EXTERNAL_CLAIMS_DAILY_REMINDER_KEY, true)) === false) return 'DISABLED';
    const b = await this.backlog();
    const total = b.claims + b.photos + b.contests;
    if (total === 0) return 'EMPTY';
    const parts = [b.claims > 0 ? `${b.claims} claim` : null, b.photos > 0 ? `${b.photos} ảnh đơn` : null, b.contests > 0 ? `${b.contests} lượt tranh chấp` : null].filter(Boolean);
    await notifyAdmins(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      {
        template: EXTERNAL_CLAIMS_DAILY_REMINDER_TEMPLATE,
        audience: 'admins+cskh',
        subject: 'nhắc duyệt tích điểm đơn sàn',
        dedupeKey: `ext-claims-daily:${vnDateKey(now)}`,
        data: () => ({ count: String(total), detail: parts.join(', '), oldest: formatVnDate(b.oldestAt ?? now) }),
      },
    );
    return 'SENT';
  }
}
