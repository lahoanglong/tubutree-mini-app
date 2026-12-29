import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { StaffOrderZaloNotice } from '@prisma/client';
import { runExclusive } from '../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { CRON_TZ } from '../../common/cron-tz';
import { safeErrorText } from '../../common/prisma-log-safe';
import { PrismaService } from '../../prisma/prisma.service';
import { newEventId } from '../integrations/mss/mss-order-event-body';
import { MSS_MAX_ATTEMPTS, nextRetryAt } from '../integrations/mss/mss-order-event-types';
import { MssClient, MssRequestError } from '../integrations/mss/mss.client';
import {
  buildStaffOrderEventBody,
  findUnqueuedStaffOrderNotices,
  isStaffNoticeStale,
  MSS_STAFF_EVENTS_PATH,
  readStaffOrderFacts,
  readStaffZaloSettings,
  staffOrderIdempotencyKey,
  type StaffOrderZaloKind,
  type StaffZaloRecipient,
} from './staff-order-zalo';

const LOCK_KEY = 'cron:orders.staff_zalo';
const SEND_BATCH = 20;
/** Sau một ngày thì tin "đơn mới" không còn ích, và tin nhắc đơn chưa có vận đơn đã lo phần còn lại. */
const GIVE_UP_MS = 24 * 3_600_000;

export interface StaffOrderZaloStats {
  queued: number;
  sent: number;
  skipped: number;
  failed: number;
  expired: number;
}
type Outcome = 'SENT' | 'SKIPPED' | 'FAILED' | 'UNREACHABLE';

/**
 * Báo đơn mới và đơn khách tự huỷ tới một nhóm hoặc một người qua Zalo (MSS nhắn), sau cờ `mss.staff_order_zalo_enabled`. Quét đơn đã ghi trong DB
 * mỗi phút thay vì gọi từ luồng đặt hàng: MSS chậm hay hỏng không chạm được tới đơn của khách, và mọi đường tạo đơn đều được phủ. Mỗi đơn một dòng
 * cho mỗi loại tin (khoá duy nhất), gửi lại dùng cùng Idempotency-Key.
 */
@Injectable()
export class StaffOrderZaloCron {
  private readonly logger = new Logger(StaffOrderZaloCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: MssClient,
  ) {}

  @Cron('30 * * * * *', { name: 'orders.staff-zalo-notice', timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 3 })
  async handleCron(): Promise<void> {
    await this.tick(new Date());
  }

  async tick(now: Date): Promise<void> {
    try {
      // Cờ tắt thì không giành khoá, không ghi gì mỗi phút.
      if (!this.client.isConfigured() || !(await readStaffZaloSettings(this.prisma, now))) return markCronSkipped('DISABLED');
      const run = await runExclusive(this.prisma, LOCK_KEY, () => this.run(now));
      if (!run.acquired) return markCronSkipped('LOCKED');
      if (run.value === 'DISABLED') return markCronSkipped('DISABLED');
      if (Object.values(run.value).every((n) => n === 0)) return markCronSkipped('NOTHING_TO_DO');
      this.logger.log(`Tin Zalo báo đơn cho người phụ trách: ${JSON.stringify(run.value)}`);
    } catch (err) {
      this.logger.error(`Cron báo đơn qua Zalo lỗi: ${safeErrorText(err)}`);
    }
  }

  async run(now: Date): Promise<StaffOrderZaloStats | 'DISABLED'> {
    const settings = await readStaffZaloSettings(this.prisma, now);
    if (!settings || !this.client.isConfigured()) return 'DISABLED';
    const queued = await this.enqueue(settings.since, now);
    const expired = await this.expire(now);
    const stats: StaffOrderZaloStats = { queued, sent: 0, skipped: 0, failed: 0, expired };
    const due = await this.prisma.staffOrderZaloNotice.findMany({
      where: { status: 'PENDING', nextAttemptAt: { lte: now } },
      orderBy: [{ nextAttemptAt: 'asc' }, { id: 'asc' }],
      take: SEND_BATCH,
    });
    for (const row of due) {
      const outcome = await this.deliver(row, settings.recipient, now);
      if (outcome === 'SENT') stats.sent++;
      else if (outcome === 'SKIPPED') stats.skipped++;
      else stats.failed++;
      // MSS không trả lời được: các dòng còn lại vẫn PENDING, lượt sau gửi.
      if (outcome === 'UNREACHABLE') break;
    }
    return stats;
  }

  private async enqueue(since: Date, now: Date): Promise<number> {
    const found = await findUnqueuedStaffOrderNotices(this.prisma, since, now);
    if (found.length === 0) return 0;
    const created = await this.prisma.staffOrderZaloNotice.createMany({
      data: found.map((f) => ({ orderId: f.orderId, kind: f.kind, eventId: newEventId(now.getTime()), nextAttemptAt: now, createdAt: now })),
      skipDuplicates: true,
    });
    return created.count;
  }

  private async expire(now: Date): Promise<number> {
    const { count } = await this.prisma.staffOrderZaloNotice.updateMany({
      where: { status: 'PENDING', createdAt: { lt: new Date(now.getTime() - GIVE_UP_MS) } },
      data: { status: 'DEAD' },
    });
    if (count > 0) this.logger.error(`${count} tin Zalo báo đơn không gửi được sau 24 giờ, thôi gửi; tin trong app vẫn có.`);
    return count;
  }

  private async deliver(row: StaffOrderZaloNotice, recipient: StaffZaloRecipient, now: Date): Promise<Outcome> {
    const kind = row.kind as StaffOrderZaloKind;
    const attempts = row.attempts + 1;
    try {
      const order = await readStaffOrderFacts(this.prisma, row.orderId);
      if (!order || isStaffNoticeStale(kind, order)) {
        await this.prisma.staffOrderZaloNotice.update({ where: { id: row.id }, data: { status: 'SKIPPED' } });
        return 'SKIPPED';
      }
      await this.client.request('POST', MSS_STAFF_EVENTS_PATH, {
        body: buildStaffOrderEventBody({ kind, eventId: row.eventId, occurredAt: row.createdAt, recipient, order }),
        idempotencyKey: staffOrderIdempotencyKey(kind, row.orderId),
        eventId: row.eventId,
        op: 'POST staff-events',
        // Route ghi mới của MSS chỉ nhận chữ ký v2 (gắn method, path, Idempotency-Key).
        bound: true,
        // Luồng phụ: MSS chưa mở endpoint (404/503) không được ngắt cầu dao của tin đơn gửi khách.
        noCircuit: true,
      });
      await this.prisma.staffOrderZaloNotice.update({
        where: { id: row.id },
        data: { status: 'SENT', attempts, sentAt: now, lastError: null, lastHttpStatus: null },
      });
      return 'SENT';
    } catch (err) {
      const mss = err instanceof MssRequestError ? err : null;
      const reason = mss ? (mss.details.code ?? mss.kind) : 'internal';
      this.logger.error(`Gửi tin Zalo ${kind} sang MSS lỗi (${reason}), lần ${attempts}, sẽ gửi lại${mss ? '' : `: ${safeErrorText(err)}`}`);
      await this.prisma.staffOrderZaloNotice.update({
        where: { id: row.id },
        data: {
          attempts,
          // Cả 4xx cũng thử lại tới hết hạn: người nhận khai sai hay cổng MSS chưa mở đều sửa được mà không mất tin.
          nextAttemptAt: nextRetryAt(Math.min(attempts, MSS_MAX_ATTEMPTS - 1), now.getTime(), mss?.details.retryAfterSec)!,
          lastError: reason,
          lastHttpStatus: mss?.status ?? null,
        },
      });
      return mss?.transient ? 'UNREACHABLE' : 'FAILED';
    }
  }
}
