import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../../common/cron-tz';
import { runExclusive } from '../../../common/cron-leader/run-exclusive';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';
import { PrismaService } from '../../../prisma/prisma.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { buildMirrorBody, MssMirrorBodyError } from './mss-order-mirror-body';
import { MssClient, MssRequestError } from './mss.client';
import { MSS_CLAIM_STALE_MS, nextRetryAt } from './mss-order-event-types';
import { MSS_ORDER_MIRROR_KEY } from './mss-flag-keys';
import { safeErrorText } from '../../../common/prisma-log-safe';

export const MSS_MIRROR_SEND_BATCH = 20;
/** MSS bảo chờ hoặc cầu dao ngắt: các dòng còn lại của lượt trả về hàng chờ, không gửi tiếp. */
const BACK_OFF_MS = 60_000;
const BACK_OFF_KINDS: ReadonlySet<string> = new Set(['circuit_open', 'unavailable', 'rate_limited', 'not_configured', 'timeout', 'network']);

export interface MirrorClaimedRow {
  id: string;
  orderId: string;
  orderCode: string;
  sequence: number;
  attempts: number;
  /** Băm của bản đã gửi thành công gần nhất (null: chưa có / dòng cũ). */
  syncedBodyHash: string | null;
}

export interface MirrorRunStats {
  sent: number;
  skipped: number;
  retried: number;
  dead: number;
  /** Dòng được touch nhưng băm trường phản chiếu không đổi: không gọi MSS. */
  unchanged: number;
}

type Settle = { status: 'SENT'; orderUpdatedAt: Date; bodyHash: string | null } | { status: 'UNCHANGED'; orderUpdatedAt: Date } | { status: 'SKIPPED' | 'DEAD'; error: string; httpStatus?: number; orderUpdatedAt?: Date } | { status: 'RETRY'; at: Date; error: string; httpStatus?: number };

/**
 * Gửi bản sao đơn sang MSS (`PUT /orders/{mã}/mirror`) mỗi phút, qua MssClient (ký HMAC, cầu dao `mss-circuit`). Cờ tắt hoặc thiếu biến
 * MSS thì không gửi gì (dòng chờ nằm yên). Thân dựng lại từ đơn lúc gửi nên luôn là bản mới nhất; `sequence` của dòng quyết định MSS có nhận
 * hay không. Lỗi gửi không bao giờ chạm đơn khách: sender chỉ đọc đơn và ghi dòng outbox của chính nó.
 */
@Injectable()
export class MssOrderMirrorSender {
  private readonly logger = new Logger(MssOrderMirrorSender.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: MssClient,
    private readonly config: SystemConfigService,
  ) {}

  @Cron('* * * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async tick(): Promise<void> {
    if (this.running) {
      markCronSkipped('RUNNING');
      return;
    }
    this.running = true;
    try {
      // Cờ tắt: không giành khoá cron, không ghi dòng cronRun mỗi phút trên mỗi bản sao.
      if ((await this.config.get<unknown>(MSS_ORDER_MIRROR_KEY, false)) !== true) return;
      const run = await runExclusive(this.prisma, 'cron:mss.order_mirror', () => this.runOnce(new Date()));
      if (!run.acquired) {
        markCronSkipped('LOCKED');
        return;
      }
      if (Object.values(run.value).some((n) => n > 0)) this.logger.log(`mss_order_mirror_run ${JSON.stringify(run.value)}`);
    } catch (err) {
      this.logger.error(`Gửi phản chiếu đơn MSS lỗi: ${safeErrorText(err)}`);
    } finally {
      this.running = false;
    }
  }

  async runOnce(now: Date): Promise<MirrorRunStats> {
    const stats: MirrorRunStats = { sent: 0, skipped: 0, retried: 0, dead: 0, unchanged: 0 };
    if ((await this.config.get<unknown>(MSS_ORDER_MIRROR_KEY, false)) !== true || !this.client.isConfigured()) return stats;
    const rows = await this.claim(now);
    for (let i = 0; i < rows.length; i++) {
      const outcome = await this.deliverSafely(rows[i]!, now);
      if (outcome === 'back_off') {
        stats.retried++;
        await this.release(rows.slice(i + 1), now);
        break;
      }
      if (outcome === 'SENT') stats.sent++;
      else if (outcome === 'UNCHANGED') stats.unchanged++;
      else if (outcome === 'SKIPPED') stats.skipped++;
      else if (outcome === 'RETRY') stats.retried++;
      else stats.dead++;
    }
    return stats;
  }

  /** Dòng tới hạn (hoặc SENDING bị bỏ dở quá 2 phút), nhận bằng một câu UPDATE ... SKIP LOCKED để hai instance không nhận trùng. */
  private async claim(now: Date): Promise<MirrorClaimedRow[]> {
    const staleBefore = new Date(now.getTime() - MSS_CLAIM_STALE_MS);
    return this.prisma.$queryRaw<MirrorClaimedRow[]>`
      UPDATE "mss_order_mirror_outbox" SET "status" = 'SENDING', "claimedAt" = ${now}, "updatedAt" = ${now},
        "attempts" = CASE WHEN "status" = 'SENDING' THEN "attempts" + 1 ELSE "attempts" END
      WHERE "id" IN (
        SELECT "id" FROM "mss_order_mirror_outbox"
        WHERE ("status" = 'PENDING' AND "nextAttemptAt" <= ${now}) OR ("status" = 'SENDING' AND "claimedAt" < ${staleBefore})
        ORDER BY "nextAttemptAt" ASC LIMIT ${MSS_MIRROR_SEND_BATCH} FOR UPDATE SKIP LOCKED)
      RETURNING "id", "orderId", "orderCode", "sequence", "attempts", "syncedBodyHash"`;
  }

  /** Lỗi ngoài dự kiến của một dòng (DB, bug) không bỏ cả lượt: dòng đó tính một lần thử và lùi lịch, các dòng khác vẫn đi. */
  private async deliverSafely(row: MirrorClaimedRow, now: Date): Promise<'SENT' | 'UNCHANGED' | 'SKIPPED' | 'RETRY' | 'DEAD' | 'back_off'> {
    try {
      return await this.deliver(row, now);
    } catch (err) {
      this.logger.error(`Phản chiếu đơn ${row.orderCode} lỗi ngoài dự kiến: ${safeErrorText(err)}`);
      const attempts = row.attempts + 1;
      const at = nextRetryAt(attempts, now.getTime());
      try {
        return await this.settle(row, at ? { status: 'RETRY', at, error: 'internal_error' } : { status: 'DEAD', error: 'retries_exhausted' }, attempts);
      } catch {
        return 'RETRY';
      }
    }
  }

  private async deliver(row: MirrorClaimedRow, now: Date): Promise<'SENT' | 'UNCHANGED' | 'SKIPPED' | 'RETRY' | 'DEAD' | 'back_off'> {
    const order = await this.prisma.order.findUnique({
      where: { id: row.orderId },
      select: {
        code: true,
        createdAt: true,
        updatedAt: true,
        platform: true,
        source: true,
        type: true,
        status: true,
        paymentMethod: true,
        paymentStatus: true,
        subtotal: true,
        discount: true,
        shippingFee: true,
        total: true,
        pancakeOrderId: true,
        backendRoute: true,
        guestPhone: true,
        placedForCustomer: true,
        endCustomerKey: true,
        shippingAddress: true,
        user: { select: { phone: true, phoneVerifiedAt: true, fullName: true, metadata: true } },
        items: { select: { productName: true, variationName: true, unitPrice: true, quantity: true }, orderBy: { id: 'asc' } },
      },
    });
    if (!order) return this.settle(row, { status: 'DEAD', error: 'order_gone' });
    // Đơn đi qua MSS đã có bản push-mode cùng mã ở MSS; PUT mirror sẽ bị 409 mode_conflict mãi.
    if (order.backendRoute === 'MSS') return this.settle(row, { status: 'SKIPPED', error: 'mss_routed', orderUpdatedAt: order.updatedAt });

    let json: string;
    let bodyHash: string;
    try {
      const built = buildMirrorBody(order, row.sequence);
      if (!built.ok) return this.settle(row, { status: 'SKIPPED', error: built.reason, orderUpdatedAt: order.updatedAt });
      json = built.json;
      bodyHash = built.hash;
    } catch (err) {
      if (err instanceof MssMirrorBodyError) {
        this.logger.error(`Thân phản chiếu MSS không hợp lệ (order=${row.orderCode}): ${safeErrorText(err)}`);
        return this.settle(row, { status: 'DEAD', error: 'body_invalid', orderUpdatedAt: order.updatedAt });
      }
      throw err;
    }

    // Đơn chỉ đổi cột không phản chiếu (mã đẩy Pancake, cờ cần xử lý...): MSS đã có đúng nội dung này, không gửi lại SĐT/địa chỉ.
    if (row.syncedBodyHash === bodyHash) return this.settle(row, { status: 'UNCHANGED', orderUpdatedAt: order.updatedAt });

    // Băm đã lưu nghĩa là "bản MSS giữ sau lần PUT được xác nhận". Từ lúc thử PUT mới, MSS có thể đã nhận bản mới mà ta chưa biết (timeout, 5xx sau commit,
    // sequence nhích giữa chừng, tiến trình chết): xoá băm, chỉ ghi lại khi PUT xác nhận xong, để đơn đổi ngược về bản cũ không bị coi là "không đổi".
    if (row.syncedBodyHash) await this.prisma.mssOrderMirrorOutbox.updateMany({ where: { id: row.id, status: 'SENDING' }, data: { syncedBodyHash: null } });

    try {
      const res = await this.client.request<{ applied?: unknown }>('PUT', `/orders/${encodeURIComponent(row.orderCode)}/mirror`, { body: json, op: 'PUT orders/mirror', eventId: row.id, bound: true, noCircuit: true });
      // MSS chỉ nhận `sequence` lớn hơn số nó đang giữ. `applied:false` là MSS giữ số bằng/lớn hơn: ghi để thấy, đơn đổi tiếp sẽ gửi số mới.
      // Không lưu băm: MSS giữ bản khác, đơn đổi tiếp (kể cả đổi ngược) phải được gửi lại.
      if (res.data?.applied === false) this.logger.warn(`MSS không áp bản sao đơn ${row.orderCode} (sequence ${row.sequence} không mới hơn số MSS đang giữ)`);
      return this.settle(row, { status: 'SENT', orderUpdatedAt: order.updatedAt, bodyHash: res.data?.applied === false ? null : bodyHash });
    } catch (err) {
      if (!(err instanceof MssRequestError)) throw err;
      if (BACK_OFF_KINDS.has(err.kind)) {
        // Đếm lần thử để dòng không vòng mãi khi MSS tắt phản chiếu (503) hoặc chết lâu: hết lịch thì DEAD, đơn đổi tiếp sẽ kéo về PENDING.
        const attempts = row.attempts + 1;
        const at = nextRetryAt(attempts, now.getTime(), err.details.retryAfterSec);
        await this.settle(row, at ? { status: 'RETRY', at, error: err.kind, httpStatus: err.status } : { status: 'DEAD', error: 'retries_exhausted', httpStatus: err.status, orderUpdatedAt: order.updatedAt }, attempts);
        return 'back_off';
      }
      if (err.transient || err.kind === 'unauthorized') {
        const attempts = row.attempts + 1;
        const at = nextRetryAt(attempts, now.getTime(), err.details.retryAfterSec);
        return this.settle(row, at ? { status: 'RETRY', at, error: err.kind, httpStatus: err.status } : { status: 'DEAD', error: 'retries_exhausted', httpStatus: err.status, orderUpdatedAt: order.updatedAt }, attempts);
      }
      // 4xx của MSS (mode_conflict, pancake_order_conflict, 422...): nội dung bị từ chối, thử lại y nguyên vô ích. Chỉ mã lỗi, không ghi thân.
      return this.settle(row, { status: 'DEAD', error: err.details.code ?? err.kind, httpStatus: err.status, orderUpdatedAt: order.updatedAt });
    }
  }

  /**
   * Ghi kết quả CHỈ KHI `sequence` chưa nhích (đơn không đổi thêm trong lúc gửi). Đã nhích thì dòng về PENDING ngay để gửi bản mới nhất,
   * kết quả cũ (kể cả lỗi) không đè lên.
   */
  private async settle(row: MirrorClaimedRow, s: Settle, attempts = row.attempts): Promise<'SENT' | 'UNCHANGED' | 'SKIPPED' | 'RETRY' | 'DEAD'> {
    const now = new Date();
    const data =
      s.status === 'SENT'
        ? { status: 'SENT', sentSequence: row.sequence, sentAt: now, syncedOrderUpdatedAt: s.orderUpdatedAt, syncedBodyHash: s.bodyHash, attempts: 0, lastError: null, lastHttpStatus: 200, claimedAt: null }
        : s.status === 'UNCHANGED'
          ? { status: 'SENT', syncedOrderUpdatedAt: s.orderUpdatedAt, attempts: 0, lastError: null, lastHttpStatus: null, claimedAt: null }
          : s.status === 'RETRY'
          ? { status: 'PENDING', attempts, nextAttemptAt: s.at, lastError: s.error, lastHttpStatus: s.httpStatus ?? null, claimedAt: null }
          : { status: s.status, attempts, lastError: s.error, lastHttpStatus: s.httpStatus ?? null, claimedAt: null, ...(s.orderUpdatedAt ? { syncedOrderUpdatedAt: s.orderUpdatedAt } : {}) };
    const done = await this.prisma.mssOrderMirrorOutbox.updateMany({ where: { id: row.id, status: 'SENDING', sequence: row.sequence }, data });
    if (done.count === 0) {
      await this.prisma.mssOrderMirrorOutbox.updateMany({ where: { id: row.id, status: 'SENDING' }, data: { status: 'PENDING', attempts: 0, nextAttemptAt: now, claimedAt: null } });
    }
    return s.status;
  }

  private async release(rows: readonly MirrorClaimedRow[], now: Date): Promise<void> {
    if (rows.length === 0) return;
    await this.prisma.mssOrderMirrorOutbox.updateMany({
      where: { id: { in: rows.map((r) => r.id) }, status: 'SENDING' },
      data: { status: 'PENDING', nextAttemptAt: new Date(now.getTime() + BACK_OFF_MS), claimedAt: null },
    });
  }
}
