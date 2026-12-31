import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { OrderStatus } from '@prisma/client';
import type { Queue } from 'bullmq';
import { isChodeliMuaHoSku, isChodeliSku } from '@tubutree/shared-types';
import { CRON_TZ } from '../../../common/cron-tz';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { PrismaService } from '../../../prisma/prisma.service';
import { INCLUDE_DELETED } from '../../../prisma/soft-delete';
import { ChodeliPartnerOrderAlertService } from './chodeli-partner-order.alert.service';
import { isPushableOrderCode } from './chodeli-partner-order.body';
import {
  chodeliPartnerOrderEnvProblem,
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
import {
  CHODELI_PARTNER_ORDER_ENV_READER,
  muaHoDetail,
  readChodeliStorefrontId,
} from './chodeli-partner-order.sender';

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
  /** SKU từng dòng ('' khi biến thể đã mất). */
  skus: string[];
}

/** Dòng route ERP nhận: hàng `CDL-` của bảng giá ngày, không phải Mua hộ. */
const sendable = (sku: string): boolean => isChodeliSku(sku) && !isChodeliMuaHoSku(sku);

/**
 * Mỗi phút (hợp đồng v2.0): (1) xếp job gửi cho đơn do gian hàng Chợ Deli giao (`fulfillerStorefrontId` = `food.chodeli_storefront_id`, hợp đồng C.6) vừa xác nhận;
 * (2) ghi bền ý định huỷ và xếp job huỷ cho đơn đã thử gửi (CONFIRMED hoặc chưa rõ) rồi bị huỷ, và báo KAM huỷ phần Mua hộ đã được báo đặt tay;
 * ERP không có lệnh huỷ qua API nên job huỷ báo Admin từ chối nháp trên ERP (một lần), trạng thái đọc từ bảng `partner_order_pushes`, không từ job Redis;
 * (3) xếp lại job lỗi tạm đã hết lượt, cách nhau 15 phút, tới trước giờ chốt ngày giao; (4) báo Admin đơn chưa đẩy được sau 30 phút. Không đụng các điểm tạo đơn:
 * job idempotent theo mã đơn nên quét lặp không gửi lặp. Cầu không chạy (cờ tắt hay cấu hình hỏng) thì chỉ chạy lượt báo Mua hộ (`muaHoOnlyPass`):
 * không xếp job, không ghi `partner_order_pushes`, không gọi ERP.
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
  private configProblem: string | null = null;
  private muaHoBlindWarned = false;

  /** Cờ bật mà cấu hình hỏng: ghi log lỗi một lần mỗi khi lý do đổi, không mỗi phút. */
  private noteConfig(problem: string | null): void {
    if (problem && problem !== this.configProblem)
      this.logger.error(`Chợ Deli: cầu đẩy đơn không chạy: ${problem}.`);
    this.configProblem = problem;
  }

  @Cron('0 * * * * *', { timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 5 })
  async sweep(now: Date = new Date()): Promise<number> {
    const env = this.readEnv();
    if (!env.active) this.noteConfig(chodeliPartnerOrderEnvProblem(env));
    // Một lượt quét có thể quá 60 giây khi ERP chậm: không chạy chồng (chồng sẽ báo Admin hai lần).
    if (this.running) {
      markCronSkipped('LOCKED');
      return 0;
    }
    this.running = true;
    try {
      if (env.active) return await this.sweepOnce(now);
      markCronSkipped('NOT_CONFIGURED');
      await this.muaHoOnlyPass(now);
      return 0;
    } finally {
      this.running = false;
    }
  }

  /**
   * Cầu không chạy thì không job nào được xếp, nên tin báo KAM đặt tay Mua hộ ở bước gửi không bao giờ tới: lượt này báo thẳng qua bộ báo (tin một lần
   * mỗi đơn), cùng cửa sổ và cùng cách chọn đơn với pushPass/cancelPass. Không xếp job, không ghi `partner_order_pushes`.
   */
  private async muaHoOnlyPass(now: Date): Promise<void> {
    const storefrontId = await readChodeliStorefrontId(this.prisma);
    if (!storefrontId) {
      if (!this.muaHoBlindWarned)
        this.logger.warn(
          'Chợ Deli: cầu đẩy đơn không chạy và chưa đặt food.chodeli_storefront_id: đơn có hàng Mua hộ không được báo KAM đặt tay.',
        );
      this.muaHoBlindWarned = true;
      return;
    }
    this.muaHoBlindWarned = false;
    for (const [name, step] of [
      ['muaho', () => this.muaHoManualPass(storefrontId, now)],
      ['muaho-cancel', () => this.muaHoCancelPass(storefrontId, now)],
    ] as const) {
      try {
        await step();
      } catch (err) {
        this.logger.error(`Chợ Deli bước quét ${name} lỗi: ${safeErrorText(err)}`);
      }
    }
  }

  private async muaHoManualPass(storefrontId: string, now: Date): Promise<void> {
    const orders = await this.ordersIn(
      storefrontId,
      CHODELI_PARTNER_ORDER_STATUSES,
      new Date(now.getTime() - CHODELI_PARTNER_ORDER_LOOKBACK_MS),
    );
    for (const o of orders) {
      const muaHo = o.skus.filter(isChodeliMuaHoSku);
      if (muaHo.length === 0) continue;
      try {
        await this.alerts.alert(o.code, 'muaho_manual', muaHoDetail(muaHo.map((sku) => ({ sku }))));
      } catch (err) {
        this.logger.error(`Chợ Deli ${o.code}: không báo được đặt tay Mua hộ (${safeErrorText(err)}).`);
      }
    }
  }

  private async muaHoCancelPass(storefrontId: string, now: Date): Promise<void> {
    const orders = await this.ordersIn(
      storefrontId,
      ['CANCELLED'],
      new Date(now.getTime() - CHODELI_PARTNER_ORDER_CANCEL_LOOKBACK_MS),
    );
    for (const o of orders) await this.alertMuaHoCancel(o);
  }

  /** KAM đã được báo đặt tay phần Mua hộ: báo huỷ một lần (tin một lần, không lặp mỗi phút), kể cả khi ERP chưa từng nhận đơn. */
  private async alertMuaHoCancel(o: SweptOrder): Promise<void> {
    const muaHo = o.skus.filter(isChodeliMuaHoSku);
    if (muaHo.length === 0) return;
    try {
      if (await this.alerts.alerted(o.code, 'muaho_manual'))
        await this.alerts.alert(
          o.code,
          'muaho_cancel',
          muaHoDetail(muaHo.map((sku) => ({ sku }))),
        );
    } catch (err) {
      this.logger.error(`Chợ Deli ${o.code}: không báo được huỷ Mua hộ (${safeErrorText(err)}).`);
    }
  }

  private async sweepOnce(now: Date): Promise<number> {
    const storefrontId = await readChodeliStorefrontId(this.prisma);
    if (!storefrontId) {
      this.noteConfig('food.chodeli_storefront_id chưa đặt, không biết đơn nào của gian hàng Chợ Deli');
      markCronSkipped('NOT_CONFIGURED');
      return 0;
    }
    this.noteConfig(null);
    const queued = await this.pushPass(storefrontId, now);
    for (const [name, step] of [
      ['cancel', () => this.cancelPass(storefrontId, now)],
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

  /**
   * Đơn do gian hàng Chợ Deli giao (hợp đồng C.6), không chọn theo SKU: đơn gian Chợ Deli lẫn món khác vẫn được nhặt để bước gửi từ chối và báo Admin,
   * còn dòng `CDL-` nằm trong kiện Tubu thì không bao giờ tới ERP. Phân trang hết cửa sổ: đơn đã gửi vẫn ở CONFIRMED/PACKED nên chỉ lấy 100 đơn cũ
   * nhất sẽ bỏ đói đơn mới. Xếp lặp an toàn (jobId = mã đơn).
   */
  private async ordersIn(
    storefrontId: string,
    status: readonly OrderStatus[],
    since: Date,
  ): Promise<SweptOrder[]> {
    const found: { code: string; createdAt: Date; shippingAddress: unknown; ids: string[] }[] = [];
    for (let page = 0; page < CHODELI_PARTNER_ORDER_MAX_PAGES; page++) {
      const rows = await this.prisma.order.findMany({
        where: {
          fulfiller: 'MERCHANT',
          fulfillerStorefrontId: storefrontId,
          createdAt: { gte: since },
          status: { in: [...status] },
          // Đơn huỷ rồi bị xoá trong một phút vẫn phải tới ERP và KAM, không thì đơn có thể vẫn được duyệt và giao.
          ...(status.includes('CANCELLED') ? INCLUDE_DELETED : {}),
        },
        orderBy: { createdAt: 'asc' },
        skip: page * CHODELI_PARTNER_ORDER_SWEEP_LIMIT,
        take: CHODELI_PARTNER_ORDER_SWEEP_LIMIT,
        select: {
          code: true,
          createdAt: true,
          shippingAddress: true,
          items: { select: { variationId: true } },
        },
      });
      for (const { items, ...order } of rows) {
        if (isPushableOrderCode(order.code))
          found.push({ ...order, ids: items.map((i) => i.variationId) });
        else
          this.logger.error(
            `Chợ Deli ${order.code}: mã đơn có chữ thương hiệu bên gửi nên không đẩy được, cần xử lý tay.`,
          );
      }
      if (rows.length < CHODELI_PARTNER_ORDER_SWEEP_LIMIT) break;
    }
    const ids = [...new Set(found.flatMap((o) => o.ids))];
    const skuOf = new Map(
      ids.length === 0
        ? []
        : (
            await this.prisma.variation.findMany({
              where: { id: { in: ids } },
              select: { id: true, sku: true },
            })
          ).map((v) => [v.id, v.sku] as const),
    );
    return found.map(({ ids: lineIds, ...o }) => ({
      ...o,
      skus: lineIds.map((id) => skuOf.get(id) ?? ''),
    }));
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
        cancelAckedAt: Date | null;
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
        cancelAckedAt: true,
      },
    });
    return new Map(rows.map((r) => [r.orderCode, r]));
  }

  /** Đơn chưa được ERP xác nhận (không có dòng DB, hoặc CONFIRMED chưa có) thì bảo đảm có job; đơn đã CONFIRMED trong DB không xếp lại dù Redis đã mất job. */
  private async pushPass(storefrontId: string, now: Date): Promise<number> {
    const orders = await this.ordersIn(
      storefrontId,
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
        // Không còn dòng nào gửi được ERP (chỉ có Mua hộ) và KAM đã được báo: job xong ở lần trước, xếp lại chỉ chạy lại vô ích mỗi phút.
        if (!o.skus.some(sendable) && (await this.alerts.alerted(o.code, 'muaho_manual')))
          continue;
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
  private async cancelPass(storefrontId: string, now: Date): Promise<void> {
    const orders = await this.ordersIn(
      storefrontId,
      ['CANCELLED'],
      new Date(now.getTime() - CHODELI_PARTNER_ORDER_CANCEL_LOOKBACK_MS),
    );
    const rows = await this.rowsOf(orders.map((o) => o.code));
    for (const o of orders) {
      const row = rows.get(o.code);
      await this.alertMuaHoCancel(o);
      // manual/rejected: Admin đã được báo phải từ chối nháp trên ERP (ERP không có lệnh huỷ qua API); không báo lại mỗi phút.
      // Chỉ "đã kiểm tay" của lệnh huỷ (cancelAckedAt) dừng lệnh huỷ, và chỉ khi bấm sau ý định huỷ. Kiểm tay lệnh tạo (ackedAt), trước hay sau khi khách huỷ, không chặn: ERP vẫn phải được báo huỷ.
      const cancelAcked = Boolean(
        row?.cancelAckedAt && row.cancelRequestedAt && row.cancelAckedAt >= row.cancelRequestedAt,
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
