import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { CRON_TZ } from '../../common/cron-tz';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { safeErrorText } from '../../common/prisma-log-safe';
import { NotificationsService } from '../notifications/notifications.service';
import { notifyStaffNewOrder, STAFF_ORDER_KEY_PREFIX, STAFF_ORDER_TEMPLATE } from './staff-order-notify';

const LOCK_KEY = 'cron:orders.staff_notice_resync';
const MAX_PER_TICK = 200;
/** Ngắn hơn nhiều so với hạn giữ nhật ký tin (tối thiểu 30 ngày): tin đã gửi không bao giờ bị dọn mất rồi gửi lại. */
const WINDOW_MS = 7 * 864e5;
/** Migration lên cùng bản có lượt quét này: lúc nó chạy xong là mốc "đơn đặt sau khi lên bản". */
const RELEASE_MIGRATION = '20261227170000_ops_order_overdue_template';

export interface StaffNoticeSweep {
  found: number;
  sent: number;
  failed: number;
}
export type StaffNoticeResyncResult = { skipped: 'RUNNING' | 'LOCKED' } | StaffNoticeSweep;

/**
 * Gửi bù tin "đơn mới" cho ADMIN và KHO: đường trực tiếp chỉ gửi một lần ngay sau khi đặt hoặc tiền vào, nên lỗi DB hay tiến trình chết đúng lúc đó
 * là mất tin. Quét đơn (mọi nơi giao, mọi đường tạo đơn) còn cần chuẩn bị mà chưa ai có tin, rồi gửi qua đúng notifyStaffNewOrder: khoá theo mã đơn
 * nên hai lượt chạy chồng hay đường trực tiếp chạy cùng lúc đều không gửi trùng.
 */
@Injectable()
export class StaffOrderNoticeResyncCron {
  private readonly logger = new Logger(StaffOrderNoticeResyncCron.name);
  private running = false;
  private liveSince: Date | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  // Toàn thân bọc try/catch: @Cron không tự bắt lỗi — lỗi ném ra ngoài là unhandledRejection.
  @Cron('0 */5 * * * *', { name: 'orders.staff-notice-resync', timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 2 })
  async handleCron(): Promise<void> {
    try {
      const res = await this.resync();
      if (!('found' in res) || res.found === 0) return;
      const summary = `Gửi bù tin đơn mới cho nhân viên: thiếu ${res.found}, đã gửi ${res.sent}, lỗi ${res.failed}.`;
      if (res.failed > 0) this.logger.error(summary);
      else this.logger.log(summary);
    } catch (err) {
      this.logger.error(`Cron gửi bù tin đơn mới lỗi: ${safeErrorText(err)}`);
    }
  }

  async resync(now: Date = new Date()): Promise<StaffNoticeResyncResult> {
    if (this.running) { markCronSkipped('RUNNING'); return { skipped: 'RUNNING' }; }
    this.running = true;
    try {
      const run = await runExclusive(this.prisma, LOCK_KEY, () => this.sweep(now));
      if (!run.acquired) { markCronSkipped('LOCKED'); return { skipped: 'LOCKED' as const }; }
      return run.value;
    } finally {
      this.running = false;
    }
  }

  /** Một lượt quét KHÔNG giữ khoá cron (test chạy hai lượt song song để chứng minh khoá theo mã đơn đủ chặn trùng). */
  async sweep(now: Date): Promise<StaffNoticeSweep> {
    const out: StaffNoticeSweep = { found: 0, sent: 0, failed: 0 };
    const liveSince = await this.noticesLiveSince();
    if (!liveSince) {
      this.logger.warn(`Không có mốc migration ${RELEASE_MIGRATION}: chưa quét bù tin đơn mới.`);
      return out;
    }
    const from = new Date(Math.max(liveSince.getTime(), now.getTime() - WINDOW_MS));
    for (const { id } of await this.ordersWithoutNotice(from)) {
      const outcome = await notifyStaffNewOrder({ prisma: this.prisma, notifications: this.notifications, logger: this.logger }, id);
      if (outcome === 'SKIPPED') continue;
      out.found += 1;
      if (outcome === 'SENT') out.sent += 1;
      else out.failed += 1;
    }
    return out;
  }

  /** Mốc dưới của lượt quét; null (DB không dựng bằng migration) thì không quét, để không gửi dồn tin cho đơn cũ. */
  async noticesLiveSince(): Promise<Date | null> {
    if (this.liveSince) return this.liveSince;
    const rows = await this.prisma.$queryRaw<{ finishedAt: Date | null }[]>`
      SELECT max("finished_at") AS "finishedAt" FROM "_prisma_migrations"
       WHERE "migration_name" = ${RELEASE_MIGRATION} AND "rolled_back_at" IS NULL AND "finished_at" IS NOT NULL`;
    this.liveSince = rows[0]?.finishedAt ?? null;
    return this.liveSince;
  }

  /**
   * Chỉ đơn CONFIRMED, PACKED: đơn đã gửi đi thì đã có người xử lý, tin "cần chuẩn bị hàng" không còn đúng. Đi theo index (status, createdAt) của
   * orders và (templateCode, sentAt) của notification_logs. Tin không thể có trước đơn; lùi một giờ để đồng hồ lệch giữa các máy không làm sót.
   */
  private ordersWithoutNotice(from: Date): Promise<{ id: string }[]> {
    // Cột là timestamp không múi giờ (UTC): truyền Date thô thì phép so lệch theo TimeZone của phiên DB.
    const ordersFrom = from.toISOString();
    const logsFrom = new Date(from.getTime() - 3_600_000).toISOString();
    return this.prisma.$queryRaw<{ id: string }[]>`
      SELECT o."id" FROM "orders" o
       WHERE o."status" IN ('CONFIRMED', 'PACKED') AND o."createdAt" >= ${ordersFrom}::timestamp
         AND NOT EXISTS (
           SELECT 1 FROM "notification_logs" n
            WHERE n."templateCode" = ${STAFF_ORDER_TEMPLATE} AND n."sentAt" >= ${logsFrom}::timestamp AND n."channel" = 'INAPP'
              AND n."payload"->>'dedupeKey' = ${STAFF_ORDER_KEY_PREFIX} || o."code")
       ORDER BY o."createdAt" ASC, o."id" ASC
       LIMIT ${MAX_PER_TICK}`;
  }
}
