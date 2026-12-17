import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import type { OrderStatus } from '@prisma/client';
import type { Queue } from 'bullmq';
import { CHODELI_SKU_PREFIX } from '@tubutree/shared-types';
import { CRON_TZ } from '../../../common/cron-tz';
import { TrackCron } from '../../../common/cron-run/track-cron';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { PrismaService } from '../../../prisma/prisma.service';
import { ChodeliPartnerOrderAlertService } from './chodeli-partner-order.alert.service';
import { isPushableOrderCode } from './chodeli-partner-order.body';
import { readChodeliPartnerOrderEnv, type ChodeliPartnerOrderEnv } from './chodeli-partner-order.config';
import { CHODELI_PARTNER_ORDER_QUEUE, enqueueChodeliPartnerOrder, enqueueChodeliPartnerOrderCancel, isTransientFailure, retryUntilOf, type ChodeliPartnerOrderJobData } from './chodeli-partner-order.queue';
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
 * Mỗi phút (hợp đồng v1.1): (1) xếp job gửi cho đơn có dòng Chợ Deli (SKU `CDL-`) vừa xác nhận; (2) xếp job huỷ cho đơn đã đẩy rồi bị huỷ (đơn chưa đẩy thì gỡ job);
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

  @Cron('0 * * * * *', { timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 5 })
  async sweep(now: Date = new Date()): Promise<number> {
    if (!this.readEnv().active) return 0;
    const variations = await this.prisma.variation.findMany({ where: { sku: { startsWith: CHODELI_SKU_PREFIX } }, select: { id: true } });
    if (variations.length === 0) return 0;
    const ids = variations.map((v) => v.id);
    const queued = await this.pushPass(ids, now);
    for (const [name, step] of [
      ['cancel', () => this.cancelPass(ids, now)],
      ['revive', () => this.revivePass(now)],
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
  private async ordersIn(ids: string[], status: readonly OrderStatus[], since: Date): Promise<SweptOrder[]> {
    const out: SweptOrder[] = [];
    for (let page = 0; page < CHODELI_PARTNER_ORDER_MAX_PAGES; page++) {
      const rows = await this.prisma.orderItem.findMany({
        where: { variationId: { in: ids }, order: { createdAt: { gte: since }, status: { in: [...status] } } },
        distinct: ['orderId'],
        orderBy: { order: { createdAt: 'asc' } },
        skip: page * CHODELI_PARTNER_ORDER_SWEEP_LIMIT,
        take: CHODELI_PARTNER_ORDER_SWEEP_LIMIT,
        select: { order: { select: { code: true, createdAt: true, shippingAddress: true } } },
      });
      for (const { order } of rows) {
        if (isPushableOrderCode(order.code)) out.push(order);
        else this.logger.error(`Chợ Deli ${order.code}: mã đơn có chữ thương hiệu bên gửi nên không đẩy được, cần xử lý tay.`);
      }
      if (rows.length < CHODELI_PARTNER_ORDER_SWEEP_LIMIT) break;
    }
    return out;
  }

  private async pushPass(ids: string[], now: Date): Promise<number> {
    const orders = await this.ordersIn(ids, CHODELI_PARTNER_ORDER_STATUSES, new Date(now.getTime() - CHODELI_PARTNER_ORDER_LOOKBACK_MS));
    let queued = 0;
    for (const o of orders) {
      try {
        await enqueueChodeliPartnerOrder(this.queue, o.code, retryUntilOf(o));
        queued += 1;
      } catch (err) {
        this.logger.error(`Chợ Deli ${o.code}: không xếp được job (${safeErrorText(err)}).`);
      }
    }
    return queued;
  }

  private async cancelPass(ids: string[], now: Date): Promise<void> {
    const orders = await this.ordersIn(ids, ['CANCELLED'], new Date(now.getTime() - CHODELI_PARTNER_ORDER_CANCEL_LOOKBACK_MS));
    for (const o of orders) {
      const push = await this.queue.getJob(o.code);
      if (!push) continue; // chưa từng đẩy: ERP không biết đơn này
      if ((await push.getState()) === 'completed') {
        try {
          await enqueueChodeliPartnerOrderCancel(this.queue, o.code, retryUntilOf(o));
        } catch (err) {
          this.logger.error(`Chợ Deli ${o.code}: không xếp được job huỷ (${safeErrorText(err)}).`);
        }
      } else {
        // Đang chờ/trễ/hỏng: đơn đã huỷ nên đừng để nó tới ERP muộn. Job đang chạy dở không gỡ được (ERP có thể đã nhận): vòng quét sau thấy completed thì huỷ.
        await push.remove().catch(() => undefined);
      }
    }
  }

  private async revivePass(now: Date): Promise<void> {
    const failed = await this.queue.getFailed(0, JOB_SCAN - 1);
    for (const j of failed) {
      const until = Date.parse((j.data as ChodeliPartnerOrderJobData).retryUntil ?? '');
      if (!isTransientFailure(j.failedReason) || !(until > now.getTime())) continue;
      if ((j.finishedOn ?? 0) + CHODELI_PARTNER_ORDER_REVIVE_EVERY_MS > now.getTime()) continue;
      await j.retry('failed').catch((err: unknown) => this.logger.warn(`Chợ Deli ${j.data.code}: không xếp lại được (${safeErrorText(err)}).`));
    }
  }

  private async stuckPass(now: Date): Promise<void> {
    const jobs = await this.queue.getJobs(['waiting', 'delayed', 'active', 'failed'], 0, JOB_SCAN - 1);
    for (const j of jobs) {
      const data = j.data as ChodeliPartnerOrderJobData;
      if (data.alerted || j.timestamp + CHODELI_PARTNER_ORDER_STUCK_AFTER_MS > now.getTime()) continue;
      // Hỏng dứt khoát đã được báo ngay lúc dừng.
      if (j.failedReason && !isTransientFailure(j.failedReason)) continue;
      await this.alerts.alert(data.code, 'stuck', j.failedReason ? j.failedReason.replace(/^chodeli_(http_)?/, '').slice(0, 60) : 'đang chờ gửi');
      await j.updateData({ ...data, alerted: true }).catch(() => undefined);
    }
  }
}
