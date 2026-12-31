import { Injectable, Logger, Optional } from '@nestjs/common';
import { INCLUDE_DELETED } from '../../../prisma/soft-delete';
import { SystemConfigService } from '../../system-config/system-config.service';
import { orderingPaused } from '../../checkout/ordering-pause';
import { loadPromoRequireConfirmed } from '../../notifications/notification-categories';
import { Cron } from '@nestjs/schedule';
import { CRON_TZ } from '../../../common/cron-tz';
import { runExclusive } from '../../../common/cron-leader/run-exclusive';
import { markCronSkipped, noteCronError, TrackCron } from '../../../common/cron-run/track-cron';
import { PrismaService } from '../../../prisma/prisma.service';
import { MssHealthService } from './mss-health.service';
import { MssClient, MssRequestError } from './mss.client';
import { cartRecoveredRow, type CartRecoveredRowInput } from './mss-cart-event-body';
import {
  cartConsentOf,
  cartPurgeBefore,
  cartTouchedSince,
  MSS_CART_EVENTS_PATH,
  MSS_CART_LIVE_RESULTS,
  MSS_CART_PURGE_BATCH,
  MSS_CART_RECOVERY_WINDOW_MS,
  MSS_CART_SEND_BATCH,
  MSS_CART_SINCE_KEY,
  mssCartResultOf,
  type MssCartStatus,
} from './mss-cart-event-types';
import { MSS_CLAIM_STALE_MS, nextRetryAt } from './mss-order-event-types';
import { hasPendingDeletionRequest } from '../../notifications/pending-deletion';
import { SELLABLE_VARIATION_WHERE } from '../../cart/sellable';

const ERROR_MAX = 300;
const RECOVERY_BATCH = 100;

export interface MssCartClaimedRow {
  id: string;
  eventId: string;
  type: string;
  userId: string;
  cartId: string;
  cartUpdatedAt: Date;
  cartRemindedAt: Date | null;
  body: string;
  attempts: number;
  expiresAt: Date;
}

interface MssCartAck {
  status?: unknown;
  reason?: unknown;
}

export interface MssCartRunStats {
  expired: number;
  purged: number;
  recovered: number;
  accepted: number;
  skipped: number;
  rejected: number;
  retried: number;
  dead: number;
}

/** `back_off`: MSS bảo chờ (503, 429, cầu dao ngắt, thiếu cấu hình); các dòng còn lại của lượt trả về hàng chờ, không gửi tiếp. */
type DeliverOutcome = MssCartStatus | 'back_off';

/**
 * Gửi sự kiện giỏ sang MSS (`POST /cart-events`) mỗi 5 phút. Cờ tắt hoặc MSS chưa công bố `cart.abandoned_zalo` thì không gửi gì: dòng
 * chờ tự hết hạn. Mỗi lượt cũng dò khách đã mua sau lần nhắc MSS đã nhận (ghi `cart.recovered`) và xoá dòng quá 30 ngày (thân có SĐT).
 */
@Injectable()
export class MssCartEventSender {
  private readonly logger = new Logger(MssCartEventSender.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: MssClient,
    private readonly health: MssHealthService,
    @Optional() private readonly config?: SystemConfigService,
  ) {}

  @Cron('*/5 * * * *', { timeZone: CRON_TZ })
  @TrackCron()
  async tick(): Promise<void> {
    if (this.running) {
      markCronSkipped('RUNNING');
      return;
    }
    this.running = true;
    try {
      const run = await runExclusive(this.prisma, 'cron:mss.cart_events', () => this.runOnce(new Date()));
      if (!run.acquired) {
        markCronSkipped('LOCKED');
        return;
      }
      const s = run.value;
      if (Object.values(s).some((n) => n > 0)) this.logger.log(`mss_cart_events_run ${JSON.stringify(s)}`);
    } catch (err) {
      this.logger.error(`Gửi sự kiện giỏ MSS lỗi: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.running = false;
    }
  }

  async runOnce(now: Date): Promise<MssCartRunStats> {
    const stats: MssCartRunStats = { expired: 0, purged: 0, recovered: 0, accepted: 0, skipped: 0, rejected: 0, retried: 0, dead: 0 };
    stats.expired = await this.expireStale(now);
    stats.purged = await this.purge(now);
    // Cờ tắt, MSS chưa công bố năng lực hay mốc hỏng: không nhắc ai, nhưng lệnh HUỶ cho lần nhắc MSS có thể đang giữ vẫn phải đi.
    const since = (await this.health.assertCapability('cartAbandonedZalo')) ? await this.startedAt(now) : null;
    stats.recovered = await this.detectRecoveries(now);
    const rows = await this.claim(now, !since);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      const outcome = since && row.type === 'cart.abandoned' && row.cartUpdatedAt < since ? await this.finish(row, 'SKIPPED', 'before_start') : await this.deliver(row, now);
      if (outcome === 'back_off') {
        stats.retried++;
        await this.release(rows.slice(i + 1));
        break;
      }
      if (outcome === 'ACCEPTED') stats.accepted++;
      else if (outcome === 'SKIPPED') stats.skipped++;
      else if (outcome === 'REJECTED') stats.rejected++;
      else if (outcome === 'PENDING') stats.retried++;
      else if (outcome === 'DEAD') stats.dead++;
      else if (outcome === 'EXPIRED') stats.expired++;
    }
    return stats;
  }

  /** Mốc MSS_CART_SINCE_KEY; chưa có thì ghi `now` (một lần, hai máy chạy chồng cùng nhận một mốc). Giá trị hỏng: null, lượt này không gửi gì. */
  private async startedAt(now: Date): Promise<Date | null> {
    const read = () => this.prisma.systemConfig.findUnique({ where: { key: MSS_CART_SINCE_KEY }, select: { value: true } });
    let saved = await read();
    if (!saved) {
      await this.prisma.systemConfig.createMany({
        data: [{ key: MSS_CART_SINCE_KEY, value: now.toISOString(), category: 'mss', description: 'Giỏ bỏ trước mốc này không được nhắc qua Zalo. Hệ thống tự ghi, không sửa tay.' }],
        skipDuplicates: true,
      });
      saved = await read();
    }
    const at = typeof saved?.value === 'string' ? new Date(saved.value) : null;
    if (at && !Number.isNaN(at.getTime())) return at;
    noteCronError(`${MSS_CART_SINCE_KEY} không phải mốc giờ, dừng gửi nhắc giỏ`);
    this.logger.error(`${MSS_CART_SINCE_KEY} không phải mốc giờ, dừng gửi nhắc giỏ`);
    return null;
  }

  /** Dòng chờ (hoặc bị bỏ dở quá 2 phút) đã quá hạn gửi: EXPIRED. Chạy cả khi cờ tắt. */
  private async expireStale(now: Date): Promise<number> {
    const staleBefore = new Date(now.getTime() - MSS_CLAIM_STALE_MS);
    const res = await this.prisma.mssCartEvent.updateMany({
      where: { expiresAt: { lte: now }, OR: [{ status: 'PENDING' }, { status: 'SENDING', claimedAt: { lt: staleBefore } }] },
      data: { status: 'EXPIRED', resultReason: 'ttl', claimedAt: null },
    });
    return res.count;
  }

  private async purge(now: Date): Promise<number> {
    return this.prisma.$executeRaw`
      DELETE FROM "mss_cart_events"
      WHERE "id" IN (
        SELECT "id" FROM "mss_cart_events" WHERE "createdAt" < ${cartPurgeBefore(now)} ORDER BY "createdAt" LIMIT ${MSS_CART_PURGE_BATCH}
      )`;
  }

  /**
   * Lần nhắc MSS có thể đang giữ (đã nhận, hoặc đã POST mà không rõ kết quả) trong 48 giờ mà khách đã đặt đơn sau lúc bỏ giỏ, đã đổi giỏ,
   * giỏ đã trống, hoặc khách thôi đủ điều kiện nhận tin (tắt khuyến mãi hay tin đơn qua Zalo, từ chối qua MSS, bị khoá, gửi yêu cầu xoá tài khoản, mất SĐT): ghi
   * `cart.recovered` (khoá duy nhất `(cartRef, type)` nên mỗi giỏ một lần). MSS huỷ lần nhắc chưa gửi và nhớ mốc này 7 ngày.
   */
  async detectRecoveries(now: Date): Promise<number> {
    const staleBefore = new Date(now.getTime() - MSS_CLAIM_STALE_MS);
    const since = new Date(now.getTime() - MSS_CART_RECOVERY_WINDOW_MS);
    const requireConfirmed = await loadPromoRequireConfirmed(this.config);
    const paused = await orderingPaused(this.config);
    const due =await this.prisma.$queryRaw<CartRecoveredRowInput[]>`
      SELECT e."userId", e."cartRef", e."cartId", e."cartUpdatedAt"
        FROM "mss_cart_events" e
       WHERE e."type" = 'cart.abandoned'
         AND (
           (e."status" = 'ACCEPTED'
             AND (e."resultStatus" IS NULL OR e."resultStatus" IN (${MSS_CART_LIVE_RESULTS[0]}, ${MSS_CART_LIVE_RESULTS[1]}, ${MSS_CART_LIVE_RESULTS[2]})))
           -- Đã POST mà không rõ kết quả: MSS có thể đã lưu. Huỷ thừa thì MSS trả nothing_open.
           OR (e."status" IN ('PENDING', 'EXPIRED', 'DEAD') AND e."attempts" >= 1)
           OR (e."status" = 'SKIPPED' AND e."attempts" >= 2)
           OR (e."status" = 'SENDING' AND e."claimedAt" < ${staleBefore})
         )
         AND e."cartUpdatedAt" >= ${since}
         AND NOT EXISTS (SELECT 1 FROM "mss_cart_events" r WHERE r."cartRef" = e."cartRef" AND r."type" = 'cart.recovered')
         AND (
           EXISTS (SELECT 1 FROM "orders" o WHERE o."userId" = e."userId" AND o."createdAt" > e."cartUpdatedAt")
           OR NOT EXISTS (SELECT 1 FROM "cart_items" ci WHERE ci."cartId" = e."cartId")
           -- Cùng luật với cartTouchedSince.
           OR EXISTS (
             SELECT 1 FROM "carts" c
              WHERE c."id" = e."cartId" AND e."cartRemindedAt" IS NOT NULL
                AND c."updatedAt" <> e."cartUpdatedAt" AND c."updatedAt" <> e."cartRemindedAt"
           )
           -- Cùng cổng với cartConsentOf: thiếu một điều kiện là phải huỷ lần nhắc MSS còn giữ.
           OR EXISTS (
             SELECT 1 FROM "users" u
              WHERE u."id" = e."userId"
                AND (u."isBlocked" OR u."phone" IS NULL OR u."notifyOrderZaloSource" = 'mss_opt_out'
                     OR u."notifyOrderZalo" IS NOT TRUE OR u."notifyPromo" IS NOT TRUE
                     OR (${requireConfirmed}::boolean AND u."notifyPromoAt" IS NULL))
           )
           OR EXISTS (SELECT 1 FROM "account_deletion_requests" d WHERE d."userId" = e."userId" AND d."status" = 'PENDING')
           -- Tạm ngưng đặt hàng: rút mọi lần nhắc MSS còn giữ.
           OR ${paused}::boolean
         )
       ORDER BY e."createdAt" ASC
       LIMIT ${RECOVERY_BATCH}`;
    if (due.length === 0) return 0;
    const data = due.map((d) => cartRecoveredRow(d, now));
    const res = await this.prisma.mssCartEvent.createMany({ data, skipDuplicates: true });
    return res.count;
  }

  /** Nhận tối đa 20 dòng tới hạn (hoặc SENDING bị bỏ dở quá 2 phút), lệnh huỷ trước. SKIP LOCKED: hai lượt chạy chồng không nhận trùng dòng. */
  async claim(now: Date, recoveredOnly = false): Promise<MssCartClaimedRow[]> {
    // Giờ của API, không phải now() của Postgres: nextAttemptAt/claimedAt đều ghi bằng giờ API.
    const staleBefore = new Date(now.getTime() - MSS_CLAIM_STALE_MS);
    // CTE MATERIALIZED, không dùng `id IN (SELECT … LIMIT … FOR UPDATE SKIP LOCKED)`: planner có thể chạy khoá trước LIMIT và nhận quá lô.
    const rows = await this.prisma.$queryRaw<MssCartClaimedRow[]>`
      WITH picked AS MATERIALIZED (
        SELECT "id" FROM "mss_cart_events"
         WHERE (("status" = 'PENDING' AND "nextAttemptAt" <= ${now})
             OR ("status" = 'SENDING' AND "claimedAt" < ${staleBefore}))
           AND (NOT ${recoveredOnly}::boolean OR "type" = 'cart.recovered')
         ORDER BY ("type" = 'cart.recovered') DESC, "nextAttemptAt" ASC
         LIMIT ${MSS_CART_SEND_BATCH}
         FOR UPDATE SKIP LOCKED)
      UPDATE "mss_cart_events" e
         SET "status" = 'SENDING', "claimedAt" = ${now}, "attempts" = e."attempts" + 1, "updatedAt" = ${now}
        FROM picked
       WHERE e."id" = picked."id"
         AND ((e."status" = 'PENDING' AND e."nextAttemptAt" <= ${now}) OR (e."status" = 'SENDING' AND e."claimedAt" < ${staleBefore}))
      RETURNING e."id", e."eventId", e."type", e."userId", e."cartId", e."cartUpdatedAt", e."cartRemindedAt", e."body", e."attempts", e."expiresAt"`;
    // RETURNING không giữ thứ tự của CTE.
    return rows.sort((a, b) => Number(b.type === 'cart.recovered') - Number(a.type === 'cart.recovered'));
  }

  async deliver(row: MssCartClaimedRow, now: Date): Promise<DeliverOutcome> {
    if (now.getTime() >= row.expiresAt.getTime()) return this.finish(row, 'EXPIRED', 'ttl');
    if (row.type === 'cart.abandoned') {
      const skip = await this.recheck(row);
      if (skip) return this.finish(row, 'SKIPPED', skip);
    }
    try {
      const res = await this.client.request<MssCartAck>('POST', MSS_CART_EVENTS_PATH, {
        body: row.body,
        eventId: row.eventId,
        idempotencyKey: row.eventId,
        op: 'POST /cart-events',
        // MSS trả 401 cho chữ ký v1 ở route này, và 401 là REJECTED (không gửi lại): khách mất lần nhắc.
        bound: true,
        // MSS tắt công tắc trả 503 cho lệnh huỷ: không để nó ngắt cầu dao chung của các luồng MSS khác.
        noCircuit: row.type === 'cart.recovered',
      });
      return this.finish(row, 'ACCEPTED', mssCartResultOf(res.data?.reason), { resultStatus: mssCartResultOf(res.data?.status), lastHttpStatus: res.status });
    } catch (err) {
      if (!(err instanceof MssRequestError)) {
        this.logger.error(`Gửi sự kiện giỏ MSS ${row.eventId} lỗi ngoài dự kiến: ${err instanceof Error ? err.message : String(err)}`);
        return this.retryLater(row, null, `internal: ${err instanceof Error ? err.message : String(err)}`, undefined, now);
      }
      return this.onRequestError(row, err, now);
    }
  }

  /**
   * Trước khi gửi `cart.abandoned`: khách đã quay lại giỏ sau lần nhắc trong app, đã đặt đơn sau lúc bỏ giỏ, hay không còn đồng ý (hoặc
   * đổi SĐT), hay đang có yêu cầu xoá tài khoản chờ xử lý thì không gửi.
   */
  private async recheck(row: MssCartClaimedRow): Promise<'ordering_paused' | 'cart_changed' | 'recovered' | 'consent_changed' | 'deletion_pending' | null> {
    if (await orderingPaused(this.config)) return 'ordering_paused';
    const cart = await this.prisma.cart.findUnique({
      where: { id: row.cartId },
      select: { updatedAt: true, items: { where: { variation: SELLABLE_VARIATION_WHERE }, select: { id: true }, take: 1 } },
    });
    if (!cart || cart.items.length === 0) return 'cart_changed';
    if (cartTouchedSince(cart.updatedAt, row.cartUpdatedAt, row.cartRemindedAt)) return 'cart_changed';
    const ordered = await this.prisma.order.findFirst({ where: { userId: row.userId, createdAt: { gt: row.cartUpdatedAt }, ...INCLUDE_DELETED }, select: { id: true } });
    if (ordered) return 'recovered';
    const user = await this.prisma.user.findUnique({
      where: { id: row.userId },
      select: {
        phone: true,
        phoneVerifiedAt: true,
        isBlocked: true,
        notifyPromo: true,
        notifyPromoAt: true,
        notifyOrderZalo: true,
        notifyOrderZaloAt: true,
        notifyOrderZaloSource: true,
      },
    });
    const consent = user ? cartConsentOf(user, new Date(), await loadPromoRequireConfirmed(this.config)) : 'no_consent';
    if (typeof consent === 'string') return 'consent_changed';
    if (bodyPhone(row.body) !== consent.phone) return 'consent_changed';
    if (await hasPendingDeletionRequest(this.prisma, row.userId)) return 'deletion_pending';
    return null;
  }

  private async onRequestError(row: MssCartClaimedRow, err: MssRequestError, now: Date): Promise<DeliverOutcome> {
    const http = err.status ?? null;
    const code = err.details.code;
    switch (err.kind) {
      case 'not_configured':
        // Biến MSS_* vừa mất giữa lượt: trả cả lượt về hàng chờ, không tính lượt thử.
        await this.release([row]);
        return 'back_off';
      case 'unavailable':
        if (code === 'disabled' && row.type === 'cart.recovered') {
          // Lệnh huỷ không được bỏ: trả về hàng chờ tới khi hết hạn 48 giờ, không tính lượt thử.
          await this.release([row]);
          return 'back_off';
        }
        if (code === 'disabled') {
          // MSS tắt công tắc nhắc giỏ: lần nhắc này bỏ, các dòng còn lại chờ lượt sau (khi đó MSS cũng đã thôi công bố năng lực).
          await this.finish(row, 'SKIPPED', 'mss_off', { lastHttpStatus: http });
          return 'back_off';
        }
        await this.retryLater(row, http, describe(err), err.details.retryAfterSec, now);
        return 'back_off';
      case 'rate_limited':
      case 'circuit_open':
        await this.retryLater(row, http, describe(err), err.details.retryAfterSec, now);
        return 'back_off';
      case 'unauthorized':
      case 'client_error': {
        const reason = err.kind === 'unauthorized' ? 'unauthorized' : http === 409 ? 'event_id_reused' : (mssCartResultOf(code) ?? `http_${http ?? 'unknown'}`);
        // Đếm lỗi vào lượt cron (thẻ Sức khoẻ hệ thống): MSS từ chối thân hay chữ ký là lỗi phía Tubu, không tự hết.
        noteCronError(`MSS từ chối sự kiện giỏ ${row.eventId}: ${reason}`);
        this.logger.warn(`mss_cart_event_rejected event=${row.eventId} http=${http ?? '-'} reason=${reason}`);
        return this.finish(row, 'REJECTED', reason, { lastHttpStatus: http, lastError: err.message });
      }
      default:
        return this.retryLater(row, http, describe(err), err.details.retryAfterSec, now);
    }
  }

  private async retryLater(row: MssCartClaimedRow, http: number | null, error: string, retryAfterSec: number | undefined, now: Date): Promise<DeliverOutcome> {
    const next = nextRetryAt(row.attempts, now.getTime(), retryAfterSec);
    if (!next) return this.finish(row, 'DEAD', 'retries_exhausted', { lastHttpStatus: http, lastError: error });
    if (next.getTime() >= row.expiresAt.getTime()) return this.finish(row, 'EXPIRED', 'ttl', { lastHttpStatus: http, lastError: error });
    await this.prisma.mssCartEvent.updateMany({
      where: { id: row.id, status: 'SENDING' },
      data: { status: 'PENDING', nextAttemptAt: next, claimedAt: null, lastHttpStatus: http, lastError: error.slice(0, ERROR_MAX) },
    });
    return 'PENDING';
  }

  /** Trả dòng đã nhận mà chưa gửi về hàng chờ, không tính lượt thử. */
  private async release(rows: readonly MssCartClaimedRow[]): Promise<void> {
    if (rows.length === 0) return;
    await this.prisma.mssCartEvent.updateMany({
      where: { id: { in: rows.map((r) => r.id) }, status: 'SENDING' },
      data: { status: 'PENDING', claimedAt: null, attempts: { decrement: 1 } },
    });
  }

  private async finish(
    row: MssCartClaimedRow,
    status: MssCartStatus,
    reason: string | null,
    extra: { resultStatus?: string | null; lastHttpStatus?: number | null; lastError?: string } = {},
  ): Promise<MssCartStatus> {
    const moved = await this.prisma.mssCartEvent.updateMany({
      where: { id: row.id, status: 'SENDING' },
      data: {
        status,
        resultReason: reason,
        claimedAt: null,
        ...(extra.resultStatus !== undefined ? { resultStatus: extra.resultStatus } : {}),
        ...(extra.lastHttpStatus !== undefined ? { lastHttpStatus: extra.lastHttpStatus } : {}),
        lastError: extra.lastError?.slice(0, ERROR_MAX) ?? null,
      },
    });
    if (moved.count === 1) {
      this.logger.log(`mss_cart_event_result ${row.type} event=${row.eventId} status=${status} result=${extra.resultStatus ?? '-'} reason=${reason ?? '-'}`);
    }
    return status;
  }
}

function describe(err: MssRequestError): string {
  return `${err.kind}${err.details.code ? ` (${err.details.code})` : ''}: ${err.message}`;
}

/** SĐT đã ghi trong thân lưu (để biết khách đã đổi số sau lúc ghi). */
function bodyPhone(json: string): string | null {
  try {
    const parsed = JSON.parse(json) as { customer?: { phone?: unknown } };
    return typeof parsed.customer?.phone === 'string' ? parsed.customer.phone : null;
  } catch {
    return null;
  }
}
