import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { OrderStatus } from '@prisma/client';
import type { Queue } from 'bullmq';
import { CHODELI_SKU_PREFIX } from '@tubutree/shared-types';
import { CRON_TZ } from '../../../common/cron-tz';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { PrismaService } from '../../../prisma/prisma.service';
import { ChodeliPartnerOrderAlertService } from './chodeli-partner-order.alert.service';
import { isPushableOrderCode } from './chodeli-partner-order.body';
import {
  readChodeliPartnerOrderEnv,
  type ChodeliPartnerOrderEnv,
} from './chodeli-partner-order.config';
import {
  CHODELI_PARTNER_ORDER_QUEUE,
  chodeliPartnerOrderCancelJobId,
  chodeliPartnerOrderJobId,
  enqueueChodeliPartnerOrder,
  enqueueChodeliPartnerOrderCancel,
  ensureChodeliJob,
  isTransientFailure,
  retryUntilOf,
  type ChodeliPartnerOrderJobData,
} from './chodeli-partner-order.queue';
import { CHODELI_PARTNER_ORDER_ENV_READER } from './chodeli-partner-order.sender';

/** Đơn tạo trước mốc này không được quét: tránh đẩy ồ ạt đơn cũ khi vừa bật cờ. */
export const CHODELI_PARTNER_ORDER_LOOKBACK_MS = 48 * 3600_000;
/** Đơn huỷ được báo ERP trong khoảng này (đơn đã đẩy mà huỷ muộn vẫn phải tới kho). */
export const CHODELI_PARTNER_ORDER_CANCEL_LOOKBACK_MS = 7 * 24 * 3600_000;
export const CHODELI_PARTNER_ORDER_SWEEP_LIMIT = 100;
export const CHODELI_PARTNER_ORDER_MAX_PAGES = 20;
/** Job lỗi tạm hết lượt BullMQ được xếp lại cách nhau chừng này tới hạn `retryUntil`. */
export const CHODELI_PARTNER_ORDER_REVIVE_EVERY_MS = 15 * 60_000;
/** Chưa đẩy được sau chừng này thì báo Admin. */
export const CHODELI_PARTNER_ORDER_STUCK_AFTER_MS = 30 * 60_000;
const JOB_SCAN = 100;
/** Đơn đã được xác nhận (COD hoặc đã thu tiền) và còn nằm ở kho Chợ Deli. Chờ thanh toán, đã giao hay đã huỷ thì không đẩy. */
export const CHODELI_PARTNER_ORDER_STATUSES = ['CONFIRMED', 'PACKED'] as const;

interface SweptOrder {
  code: string;
  createdAt: Date;
  shippingAddress: unknown;
}

/**
 * Mỗi phút (hợp đồng v2.0): (1) xếp job gửi cho đơn có dòng Chợ Deli (SKU `CDL-`) vừa xác nhận; (2) ghi bền ý định huỷ và xếp job huỷ cho đơn đã thử gửi (CONFIRMED hoặc chưa rõ) rồi bị huỷ;
 * ERP không có lệnh huỷ qua API nên job huỷ báo Admin từ chối nháp trên ERP (một lần), trạng thái đọc từ bảng `partner_order_pushes`, không từ job Redis;
 * (3) xếp lại job lỗi tạm đã hết lượt, cách nhau 15 phút, tới trước giờ chốt ngày giao; (4) báo Admin đơn chưa đẩy được sau 30 phút. Không đụng các điểm tạo đơn:
 * job idempotent theo mã đơn nên quét lặp không gửi lặp. Cờ tắt thì thoát ngay, không đọc DB.
 */
@Injectable()
export class ChodeliPartnerOrderSweeper {
  private readonly logger = new Logger(ChodeliPartnerOrderSweeper.name);
  private readonly readEnv: () => ChodeliPartnerOrderEnv;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(CHODELI_PARTNER_ORDER_QUEUE) private readonly queue: Queue,
    private readonly alerts: ChodeliPartnerOrderAlertService,
    @Optional() @Inject(CHODELI_PARTNER_ORDER_ENV_READER) readEnv?: () => ChodeliPartnerOrderEnv,
  ) {
    this.readEnv = readEnv ?? (() => readChodeliPartnerOrderEnv());
  }

  private running = false;

  @Cron('0 * * * * *', { timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 5 })
  async sweep(now: Date = new Date()): Promise<number> {
    if (!this.readEnv().active) {
      markCronSkipped('NOT_CONFIGURED');
      return 0;
    }
    // Một lượt quét có thể quá 60 giây khi ERP chậm: không chạy chồng (chồng sẽ báo Admin hai lần).
    if (this.running) {
      markCronSkipped('LOCKED');
      return 0;
    }
    this.running = true;
    try {
      return await this.sweepOnce(now);
    } finally {
      this.running = false;
    }
  }

  private async sweepOnce(now: Date): Promise<number> {
    const variations = await this.prisma.variation.findMany({
      where: { sku: { startsWith: CHODELI_SKU_PREFIX } },
      select: { id: true },
    });
    if (variations.length === 0) return 0;
    const ids = variations.map((v) => v.id);
    const queued = await this.pushPass(ids, now);
    for (const [name, step] of [
      ['cancel', () => this.cancelPass(ids, now)],
      ['revive', () => this.revivePass(now)],
      ['unknown', () => this.unknownPass(now)],
      ['stuck', () => this.stuckPass(now)],
    ] as const) {
      try {
        await step();
      } catch (err) {
        this.logger.error(`Chợ Deli bước quét ${name} lỗi: ${safeErrorText(err)}`);
      }
    }
    return queued;
  }

  /** Phân trang hết cửa sổ: đơn đã gửi vẫn ở CONFIRMED/PACKED nên chỉ lấy 100 đơn cũ nhất sẽ bỏ đói đơn mới. Xếp lặp an toàn (jobId = mã đơn). */
  private async ordersIn(
    ids: string[],
    status: readonly OrderStatus[],
    since: Date,
  ): Promise<SweptOrder[]> {
    const out: SweptOrder[] = [];
    for (let page = 0; page < CHODELI_PARTNER_ORDER_MAX_PAGES; page++) {
      const rows = await this.prisma.orderItem.findMany({
        where: {
          variationId: { in: ids },
          order: { createdAt: { gte: since }, status: { in: [...status] } },
        },
        distinct: ['orderId'],
        orderBy: { order: { createdAt: 'asc' } },
        skip: page * CHODELI_PARTNER_ORDER_SWEEP_LIMIT,
        take: CHODELI_PARTNER_ORDER_SWEEP_LIMIT,
        select: { order: { select: { code: true, createdAt: true, shippingAddress: true } } },
      });
      for (const { order } of rows) {
        if (isPushableOrderCode(order.code)) out.push(order);
        else
          this.logger.error(
            `Chợ Deli ${order.code}: mã đơn có chữ thương hiệu bên gửi nên không đẩy được, cần xử lý tay.`,
          );
      }
      if (rows.length < CHODELI_PARTNER_ORDER_SWEEP_LIMIT) break;
    }
    return out;
  }

  /** Đọc trạng thái bền theo mã đơn (DB là nguồn sự thật, Redis chỉ là hàng đợi). */
  private async rowsOf(
    codes: string[],
  ): Promise<
    Map<
      string,
      {
        pushState: string;
        cancelRequestedAt: Date | null;
        cancelConfirmedAt: Date | null;
        cancelResult: string | null;
        ackedAt: Date | null;
      }
    >
  > {
    if (codes.length === 0) return new Map();
    const rows = await this.prisma.partnerOrderPush.findMany({
      where: { orderCode: { in: codes } },
      select: {
        orderCode: true,
        pushState: true,
        cancelRequestedAt: true,
        cancelConfirmedAt: true,
        cancelResult: true,
        ackedAt: true,
      },
    });
    return new Map(rows.map((r) => [r.orderCode, r]));
  }

  /** Đơn chưa được ERP xác nhận (không có dòng DB, hoặc CONFIRMED chưa có) thì bảo đảm có job; đơn đã CONFIRMED trong DB không xếp lại dù Redis đã mất job. */
  private async pushPass(ids: string[], now: Date): Promise<number> {
    const orders = await this.ordersIn(
      ids,
      CHODELI_PARTNER_ORDER_STATUSES,
      new Date(now.getTime() - CHODELI_PARTNER_ORDER_LOOKBACK_MS),
    );
    const rows = await this.rowsOf(orders.map((o) => o.code));
    let queued = 0;
    for (const o of orders) {
      const row = rows.get(o.code);
      // "Đã kiểm tay" gỡ job hỏng khỏi hàng đợi: không có mốc ackedAt ở đây thì lượt quét sau sẽ xếp job mới và gửi lại lệnh tạo sang ERP.
      if (
        row?.pushState === 'CONFIRMED' ||
        row?.pushState === 'REJECTED' ||
        row?.cancelRequestedAt ||
        row?.ackedAt
      )
        continue;
      try {
        if (
          await ensureChodeliJob(this.queue, chodeliPartnerOrderJobId(o.code), () =>
            enqueueChodeliPartnerOrder(this.queue, o.code, retryUntilOf(o)),
          )
        )
          queued += 1;
      } catch (err) {
        this.logger.error(`Chợ Deli ${o.code}: không xếp được job (${safeErrorText(err)}).`);
      }
    }
    return queued;
  }

  /**
   * Đơn đã huỷ: nếu DB nói đã thử gửi lệnh tạo (CONFIRMED, hoặc UNKNOWN: timeout/5xx có thể ERP đã tạo) thì ghi bền ý định huỷ rồi bảo đảm có job huỷ (job đó báo Admin từ chối nháp trên ERP).
   * KHÔNG gỡ job gửi: lệnh tạo tự dừng khi thấy đơn đã huỷ, và chưa rõ ERP đã nhận hay chưa. Chưa từng thử gửi (không có dòng DB) thì ERP không biết đơn, không cần làm gì.
   */
  private async cancelPass(ids: string[], now: Date): Promise<void> {
    const orders = await this.ordersIn(
      ids,
      ['CANCELLED'],
      new Date(now.getTime() - CHODELI_PARTNER_ORDER_CANCEL_LOOKBACK_MS),
    );
    const rows = await this.rowsOf(orders.map((o) => o.code));
    for (const o of orders) {
      const row = rows.get(o.code);
      // manual/rejected: Admin đã được báo phải từ chối nháp trên ERP (ERP không có lệnh huỷ qua API); không báo lại mỗi phút.
      // Kiểm tay chỉ dừng lệnh huỷ khi Admin bấm SAU khi đã có ý định huỷ (tức là kiểm chính lệnh huỷ hỏng). Kiểm tay lệnh tạo rồi khách mới huỷ thì ERP vẫn phải được báo.
      const cancelAcked = Boolean(
        row?.ackedAt && row.cancelRequestedAt && row.ackedAt >= row.cancelRequestedAt,
      );
      if (
        !row ||
        cancelAcked ||
        row.pushState === 'REJECTED' ||
        row.cancelConfirmedAt ||
        row.cancelResult === 'manual' ||
        row.cancelResult === 'rejected'
      )
        continue;
      try {
        if (!row.cancelRequestedAt)
          await this.prisma.partnerOrderPush.updateMany({
            where: { orderCode: o.code, cancelRequestedAt: null },
            data: { cancelRequestedAt: now },
          });
        await ensureChodeliJob(this.queue, chodeliPartnerOrderCancelJobId(o.code), () =>
          enqueueChodeliPartnerOrderCancel(
            this.queue,
            o.code,
            new Date(now.getTime() + CHODELI_PARTNER_ORDER_CANCEL_LOOKBACK_MS),
          ),
        );
      } catch (err) {
        this.logger.error(`Chợ Deli ${o.code}: không xếp được job huỷ (${safeErrorText(err)}).`);
      }
    }
  }

  /**
   * Đơn "chưa rõ" (đã thử gửi mà ERP chưa xác nhận) nằm yên trong DB quá 30 phút: nhặt lại từ DB dù job đã hết lượt hoặc mất khỏi Redis.
   * Có ý định huỷ chưa xong thì xếp lại/chạy lại job huỷ (bỏ qua hạn xếp lại của job); báo Admin (job huỷ còn sống thì stuckPass lo báo) rồi dời mốc 30 phút.
   */
  private async unknownPass(now: Date): Promise<void> {
    const rows = await this.prisma.partnerOrderPush.findMany({
      where: {
        pushState: 'UNKNOWN',
        cancelConfirmedAt: null,
        ackedAt: null,
        updatedAt: { lt: new Date(now.getTime() - CHODELI_PARTNER_ORDER_STUCK_AFTER_MS) },
        createdAt: { gte: new Date(now.getTime() - CHODELI_PARTNER_ORDER_CANCEL_LOOKBACK_MS) },
        OR: [{ cancelResult: null }, { cancelResult: { notIn: ['manual', 'rejected'] } }],
      },
      select: {
        orderCode: true,
        cancelRequestedAt: true,
        cancelResult: true,
        pushInFlightUntil: true,
      },
      orderBy: { updatedAt: 'asc' },
      take: 100,
    });
    for (const r of rows) {
      try {
        if (r.pushInFlightUntil && r.pushInFlightUntil.getTime() > now.getTime()) continue;
        const wantsCancel = !!r.cancelRequestedAt;
        const defer = () =>
          this.prisma.partnerOrderPush.updateMany({
            where: { orderCode: r.orderCode, pushState: 'UNKNOWN' },
            data: { updatedAt: now },
          });
        let note = 'chưa rõ ERP đã nhận lệnh tạo hay chưa, cần kiểm ERP';
        if (wantsCancel) {
          const cancelId = chodeliPartnerOrderCancelJobId(r.orderCode);
          const job = await this.queue.getJob(cancelId);
          const state = job ? await job.getState() : null;
          // Job huỷ còn sống: để nó chạy, stuckPass lo báo (tránh hai tin cho một đơn). Dời mốc để dòng này không chiếm chỗ lượt sau.
          if (state === 'waiting' || state === 'active' || state === 'delayed') {
            await defer();
            continue;
          }
          if (job && state === 'failed') {
            if (!isTransientFailure(job.failedReason)) {
              // Hỏng dứt khoát (Admin đã được báo ở processor) mà DB chưa ghi kết quả: ghi bù để bộ quét không nhặt lại, chỉ nút thử lại tay mới gửi.
              await this.prisma.partnerOrderPush.updateMany({
                where: { orderCode: r.orderCode, cancelResult: null },
                data: { cancelResult: 'rejected' },
              });
              continue;
            }
            // Giữ quãng nghỉ giữa các lần chạy lại như revivePass: job vừa hỏng thì chờ.
            if ((job.finishedOn ?? 0) + CHODELI_PARTNER_ORDER_REVIVE_EVERY_MS <= now.getTime()) {
              await job
                .retry('failed')
                .catch((err: unknown) =>
                  this.logger.warn(
                    `Chợ Deli ${r.orderCode}: không chạy lại được job huỷ (${safeErrorText(err)}).`,
                  ),
                );
              note = 'huỷ đơn, chưa rõ ERP đã nhận lệnh tạo hay chưa, đã chạy lại lệnh huỷ';
            } else {
              note =
                'huỷ đơn, chưa rõ ERP đã nhận lệnh tạo hay chưa, lệnh huỷ đang nghỉ giữa hai lần thử';
            }
          } else {
            await ensureChodeliJob(this.queue, cancelId, () =>
              enqueueChodeliPartnerOrderCancel(
                this.queue,
                r.orderCode,
                new Date(now.getTime() + CHODELI_PARTNER_ORDER_CANCEL_LOOKBACK_MS),
              ),
            );
            note = 'huỷ đơn, chưa rõ ERP đã nhận lệnh tạo hay chưa, đã xếp lại lệnh huỷ';
          }
          // Đánh dấu đã báo trên job huỷ để stuckPass không báo thêm tin thứ hai; giữ nguyên các trường khác của job.
          const fresh = await this.queue.getJob(cancelId);
          if (fresh)
            await fresh
              .updateData({ ...(fresh.data as ChodeliPartnerOrderJobData), alerted: true })
              .catch(() => undefined);
        }
        await this.alerts.alert(r.orderCode, 'stuck', note);
        // Dời lần xét sau ít nhất 30 phút: không báo và ghi log ERROR mỗi phút cho một đơn.
        await defer();
      } catch (err) {
        this.logger.error(
          `Chợ Deli ${r.orderCode}: bước nhặt lại đơn chưa rõ lỗi (${safeErrorText(err)}).`,
        );
      }
    }
  }

  private async revivePass(now: Date): Promise<void> {
    const failed = await this.queue.getFailed(0, JOB_SCAN - 1);
    for (const j of failed) {
      const until = Date.parse((j.data as ChodeliPartnerOrderJobData).retryUntil ?? '');
      if (!isTransientFailure(j.failedReason) || !(until > now.getTime())) continue;
      if ((j.finishedOn ?? 0) + CHODELI_PARTNER_ORDER_REVIVE_EVERY_MS > now.getTime()) continue;
      await j
        .retry('failed')
        .catch((err: unknown) =>
          this.logger.warn(`Chợ Deli ${j.data.code}: không xếp lại được (${safeErrorText(err)}).`),
        );
    }
  }

  private async stuckPass(now: Date): Promise<void> {
    const jobs = await this.queue.getJobs(
      ['waiting', 'delayed', 'active', 'failed'],
      0,
      JOB_SCAN - 1,
    );
    for (const j of jobs) {
      const data = j.data as ChodeliPartnerOrderJobData;
      if (data.alerted || j.timestamp + CHODELI_PARTNER_ORDER_STUCK_AFTER_MS > now.getTime())
        continue;
      // Hỏng dứt khoát đã được báo ngay lúc dừng.
      if (j.failedReason && !isTransientFailure(j.failedReason)) continue;
      await this.alerts.alert(
        data.code,
        'stuck',
        `${j.name === 'cancel' ? 'huỷ đơn, ' : ''}${j.failedReason ? j.failedReason.replace(/^chodeli_(http_)?/, '').slice(0, 60) : 'đang chờ gửi'}`,
      );
      await j.updateData({ ...data, alerted: true }).catch(() => undefined);
    }
  }
}
