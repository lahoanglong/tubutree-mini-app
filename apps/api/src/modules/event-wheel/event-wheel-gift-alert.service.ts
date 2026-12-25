import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { CRON_TZ } from '../../common/cron-tz';
import { notifyAdmins } from '../../common/notify-admins';
import { vnDateKey } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { clipText, OPS_NOTICE_MAX, opsAlertLine } from '../ops/ops-alert-line';
import { giftStockRows } from './event-wheel-gift-stock';

const TITLE = 'Quà vòng quay thiếu hàng';

/**
 * Quà đã trúng không giữ kho, hàng quà vẫn bán bình thường nên tồn có thể tụt dưới số quà khách đang giữ. Mỗi giờ trong ngày làm việc xét mọi
 * quà còn hạn và báo ADMIN trong app; khoá chống trùng theo món và ngày VN nên mỗi món tối đa một tin một ngày. Không gửi khách, không giữ kho.
 */
@Injectable()
export class EventWheelGiftAlertService {
  private readonly logger = new Logger(EventWheelGiftAlertService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  @Cron('0 25 8-21 * * *', { name: 'event-wheel.gift-shortage', timeZone: CRON_TZ })
  @TrackCron()
  async hourly(): Promise<void> {
    if ((await this.run()) === 0) markCronSkipped('NOTHING_TO_DO');
  }

  /** Số món đang thiếu hàng cho quà đã trúng. */
  async run(now: Date = new Date()): Promise<number> {
    const short = (await giftStockRows(this.prisma, { now })).filter((r) => r.missing > 0);
    for (const r of short) {
      const stock = r.sellable ? `kho còn ${r.stock}` : 'món đang ngừng bán';
      const summary = opsAlertLine({
        name: clipText(r.label, 60),
        detail: `${r.held} quà đã trúng chưa giao, ${stock}, thiếu ${r.missing}`,
        where: 'Admin › Sự kiện quay quà',
        max: OPS_NOTICE_MAX - TITLE.length - 2,
      });
      await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        {
          template: 'OPS_HEALTH_ALERT',
          subject: `quà vòng quay thiếu hàng (${r.variationId})`,
          dedupeKey: `wheel-gift-short:${r.variationId}:${vnDateKey(now)}`,
          data: () => ({ title: TITLE, summary }),
        },
      );
    }
    return short.length;
  }
}
