import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../common/cron-tz';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { notifyAdmins } from '../../common/notify-admins';
import { safeErrorText } from '../../common/prisma-log-safe';
import { vnDateKey } from '../../common/vn-time';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DEFAULT_WAREHOUSE_SCHEDULE, toWarehouseSchedule, WAREHOUSE_SCHEDULE_KEY } from '../system-config/shipping-eta';
import { SystemConfigService } from '../system-config/system-config.service';
import { findOrdersWithoutWaybill, isWarehouseWorkday, readWaybillReminderHours, waybillReminderList } from './waybill-reminder';

export type WaybillReminderResult = 'OFF_DAY' | 'EMPTY' | 'SENT' | 'FAILED';

/**
 * Nhắc ADMIN và nhân viên KHO các đơn đã xác nhận mà chưa có vận đơn, mỗi ngày kho mở một tin gộp cho tới khi đơn có vận đơn hoặc huỷ. Tin "đơn mới"
 * chỉ gửi một lần, còn đơn treo ở bản tin sáng chỉ hiện sau vài ngày: đơn bị bỏ lỡ lần đầu thì không ai được nhắc lại.
 */
@Injectable()
export class OrderWaybillReminderCron {
  private readonly logger = new Logger(OrderWaybillReminderCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  // Chạy lại mỗi giờ để lượt 09:10 rơi đúng lúc lên bản hay DB lỗi vẫn có tin trong ngày; khoá theo ngày chặn tin thứ hai.
  @Cron('0 10 9-16 * * *', { name: 'orders.waybill-reminder', timeZone: CRON_TZ })
  @TrackCron()
  async handleCron(): Promise<void> {
    try {
      const out = await this.run();
      if (out === 'OFF_DAY') markCronSkipped('OFF_DAY');
      else if (out === 'EMPTY') markCronSkipped('NOTHING_TO_DO');
    } catch (err) {
      this.logger.error(`Cron nhắc đơn chưa có vận đơn lỗi: ${safeErrorText(err)}`);
    }
  }

  async run(now: Date = new Date()): Promise<WaybillReminderResult> {
    const schedule = toWarehouseSchedule(await this.config.get<unknown>(WAREHOUSE_SCHEDULE_KEY, DEFAULT_WAREHOUSE_SCHEDULE));
    if (!isWarehouseWorkday(now, schedule)) return 'OFF_DAY';
    const hours = await readWaybillReminderHours(this.config);
    const orders = await findOrdersWithoutWaybill(this.prisma, hours, schedule, now);
    if (orders.length === 0) return 'EMPTY';
    const reached = await notifyAdmins(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      {
        template: 'OPS_ORDERS_NO_WAYBILL',
        audience: 'admins+kho',
        subject: `${orders.length} đơn chưa có vận đơn`,
        dedupeKey: `OPS_ORDERS_NO_WAYBILL:${vnDateKey(now)}`,
        data: () => ({
          count: String(orders.length),
          hours: String(hours),
          orders: waybillReminderList(orders),
          order_code: orders.length === 1 ? orders[0]!.code : '',
        }),
      },
    );
    if (reached > 0) return 'SENT';
    this.logger.error(`Có ${orders.length} đơn chưa có vận đơn mà không ai nhận được tin nhắc.`);
    return 'FAILED';
  }
}
