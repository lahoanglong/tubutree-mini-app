import { InjectQueue } from '@nestjs/bullmq';
import { BadRequestException, Injectable, Logger, OnModuleDestroy, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Order, PaymentAttempt, Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';
import { randomBytes } from 'node:crypto';
import { safeErrorText } from '../../../common/prisma-log-safe';
import type { Env } from '../../../config/env.validation';
import { QUEUE_GOMDON_PUSH, QUEUE_PANCAKE_PUSH } from '../../../jobs/queues';
import { PrismaService } from '../../../prisma/prisma.service';
import { AffiliateService } from '../../affiliate/affiliate.service';
import { AnalyticsEventsService } from '../../analytics/analytics-events.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { orderConfirmedData } from '../../notifications/order-confirmed-data';
import { notifyMerchantOwner } from '../../orders/merchant-order-notify';
import { isDeliveryConfirmOver } from '../../orders/delivery-confirm-deadline';
import { isFlashHoldOver } from '../../orders/pending-payment-ttl';
import { notifyStaffNewOrder } from '../../orders/staff-order-notify';
import { AWAITING_ZALO_COD_WHERE, ZALO_COD_SESSION_OVER_MESSAGE, ZALO_COD_UNAVAILABLE_MESSAGE } from '../../orders/zalo-cod-hold';
import { enqueueGomdonPush } from '../gomdon/gomdon-queue';
import { GOMDON_STATE } from '../gomdon/gomdon-status';
import { MssOrderEventRecorder } from '../mss/mss-order-event.recorder';
import { touchOrderMirror } from '../mss/mss-order-mirror.touch';
import { enqueuePancakePush } from '../pancake/pancake-queue';
import { appTransIdOf, ZaloCheckoutClient, type ZaloStatusResponse } from './zalo-checkout.client';
import { ZalopayService } from './zalopay.service';

const PROVIDER = 'ZALO_CHECKOUT';
/** Cách trả gắn vào phiên ký: khách không đổi được sang cách khác trong SDK. */
const COD_METHOD = JSON.stringify({ id: 'COD', isCustom: false });
const MAX_MESSAGE = 200;
const NOTIFY_BATCH = 50;
const NOTIFY_KEEP_MS = 48 * 3_600_000;
const NOTIFY_MAX_BACKOFF_MS = 15 * 60_000;
/** Notify chưa khớp được sau chừng này lần (khoảng 15 phút): nhờ người xem, vẫn tiếp tục thử. */
const NOTIFY_FLAG_AFTER = 5;
const REOPEN_PROBE = 3;

export type ZaloCodStatus = 'CONFIRMED' | 'FAILED' | 'PENDING';
export interface ZaloCodResult {
  status: ZaloCodStatus;
  message?: string;
}
export interface ZaloCodSession {
  amount: number;
  desc: string;
  item: Array<{ id: string; name: string; quantity: number; price: number }>;
  extradata: string;
  method: string;
  mac: string;
}

const CANCELLED: ZaloCodResult = { status: 'FAILED', message: 'Đơn đã huỷ trước khi bạn xác nhận. Bạn đặt lại nhé.' };

/**
 * Đơn COD của Mini App qua Checkout SDK của Zalo: ký phiên, nhận webhook notify, và chuyển đơn sang xử lý khi biết chắc khách đã chọn COD.
 *
 * COD không bao giờ là tiền đã thu: ở đây không có đường nào đặt paymentStatus = PAID.
 * Webhook notify chỉ mang mã đơn của Zalo, không mang mã lần thử, và có thể tới trước khi Mini App báo mã đó. Vì vậy notify được ghi lại trước, rồi
 * máy chủ tự hỏi Zalo (get-status) để lấy extradata do chính mình ký. Mã đơn do Mini App gửi lên không bao giờ được dùng làm bằng chứng.
 */
@Injectable()
export class ZaloCodService implements OnModuleDestroy {
  private readonly logger = new Logger(ZaloCodService.name);
  private readonly client: ZaloCheckoutClient;
  private readonly inflight = new Set<Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly zalopay: ZalopayService,
    private readonly notifications: NotificationsService,
    config: ConfigService<Env, true>,
    @Optional() @InjectQueue(QUEUE_PANCAKE_PUSH) private readonly pancakeQueue?: Queue,
    @Optional() @InjectQueue(QUEUE_GOMDON_PUSH) private readonly gomdonQueue?: Queue,
    @Optional() private readonly analytics?: AnalyticsEventsService,
    @Optional() private readonly mssOrderEvents?: MssOrderEventRecorder,
    @Optional() private readonly affiliate?: AffiliateService,
  ) {
    this.client = new ZaloCheckoutClient(config);
  }

  get configured(): boolean {
    return this.client.configured;
  }

  async onModuleDestroy(): Promise<void> {
    await this.idle();
  }

  /** Chờ các việc khớp notify chạy nền xong. */
  async idle(): Promise<void> {
    await Promise.allSettled([...this.inflight]);
  }

  // ── Phiên ký ──

  /** Nơi gọi đã kiểm chủ đơn. Giỏ tách nhiều đơn: một phiên cho mọi đơn còn chờ của lần đặt, số tiền là tổng các đơn đó. */
  async createSession(order: Order): Promise<ZaloCodSession> {
    if (!this.configured) throw new ServiceUnavailableException(ZALO_COD_UNAVAILABLE_MESSAGE);
    await this.probeOpenAttempts(order.id);
    const pending = await this.prisma.order.findMany({
      where: { ...this.groupWhere(order), ...AWAITING_ZALO_COD_WHERE, paymentStatus: 'UNPAID' },
      orderBy: { code: 'asc' },
      select: { id: true, code: true, total: true, paymentHoldUntil: true, shippingAddress: true },
    });
    if (!pending.some((o) => o.id === order.id)) throw new BadRequestException('Đơn không còn chờ xác nhận.');
    const now = new Date();
    if (pending.some((o) => isFlashHoldOver(o, now) || isDeliveryConfirmOver(o.shippingAddress, now))) throw new BadRequestException(ZALO_COD_SESSION_OVER_MESSAGE);

    const amount = pending.reduce((s, o) => s + o.total, 0);
    const appTransId = `zc_${order.code}_${randomBytes(6).toString('hex')}`;
    const item = pending.map((o) => ({ id: o.code, name: `Đơn ${o.code}`, quantity: 1, price: o.total }));
    const extradata = JSON.stringify({ orderCode: order.code, t: appTransId });
    const desc = `Tubu Tree - Đơn ${order.code}`;
    const mac = this.client.hmac(`amount=${amount}&desc=${desc}&extradata=${extradata}&item=${JSON.stringify(item)}&method=${COD_METHOD}`);
    await this.prisma.paymentAttempt.create({ data: { orderId: order.id, provider: PROVIDER, appTransId, amount } });
    return { amount, desc, item, extradata, method: COD_METHOD, mac };
  }

  /** Khách mở lại SDK: có thể lần trước đã chọn COD mà webhook thất lạc. Không tra được thì vẫn cho mở, COD không có chuyện trả hai lần. */
  private async probeOpenAttempts(orderId: string): Promise<void> {
    const open = await this.prisma.paymentAttempt.findMany({
      where: { orderId, provider: PROVIDER, codConfirmedAt: null, failedAt: null, gatewayOrderId: { not: null }, createdAt: { gte: new Date(Date.now() - NOTIFY_KEEP_MS) } },
      orderBy: { createdAt: 'desc' },
      take: REOPEN_PROBE,
    });
    await Promise.all(
      open.map(async (a) => {
        try {
          const res = await this.client.getStatus(a.gatewayOrderId!);
          if (appTransIdOf(res.extradata) === a.appTransId) await this.applyStatus(a, res, a.gatewayOrderId!);
        } catch (err) {
          this.logger.warn(`Không tra được phiên COD cũ ${a.appTransId}: ${safeErrorText(err)}`);
        }
      }),
    );
  }

  // ── Webhook notify ──

  /** Trả returnCode 1 ngay khi đã ghi nhận: việc khớp với đơn chạy nền và có cron làm lại, nên Zalo không phải chờ. */
  async handleNotify(body: { data?: unknown; mac?: unknown }): Promise<{ returnCode: number; returnMessage: string }> {
    if (!this.configured) return { returnCode: -1, returnMessage: 'not configured' };
    const { data, mac } = body ?? {};
    if (!data || typeof data !== 'object' || Array.isArray(data) || typeof mac !== 'string') throw new BadRequestException('Notify Checkout SDK thiếu data hoặc mac.');
    const d = data as Record<string, unknown>;
    if (!this.client.verify(`appId=${d.appId}&orderId=${d.orderId}&method=${d.method}`, mac)) {
      this.logger.warn('Notify Checkout SDK sai chữ ký.');
      throw new UnauthorizedException('Sai chữ ký.');
    }
    if (String(d.appId) !== this.client.appId) {
      this.logger.error('Notify Checkout SDK đúng chữ ký nhưng appId không phải của Mini App này.');
      throw new BadRequestException('appId không khớp.');
    }
    const gatewayOrderId = typeof d.orderId === 'string' || typeof d.orderId === 'number' ? String(d.orderId) : '';
    if (!gatewayOrderId || gatewayOrderId.length > 128 || typeof d.method !== 'string') throw new BadRequestException('Notify Checkout SDK thiếu mã đơn hoặc cách trả.');

    const now = new Date();
    const cod = this.client.isCod(d.method);
    await this.prisma.zaloCheckoutNotify.createMany({
      data: [{ gatewayOrderId, method: d.method.slice(0, 40), receivedAt: now, nextAttemptAt: now, ...(cod ? {} : { resolvedAt: now, outcome: 'IGNORED_METHOD' }) }],
      skipDuplicates: true,
    });
    if (cod) this.inBackground(this.resolveNotify(gatewayOrderId, now), gatewayOrderId);
    else this.logger.warn('Notify Checkout SDK mang cách trả không phải COD: chỉ ghi lại, không đổi đơn.');
    return { returnCode: 1, returnMessage: 'success' };
  }

  private inBackground(work: Promise<unknown>, gatewayOrderId: string): void {
    const tracked: Promise<unknown> = work
      .catch((err) => this.logger.warn(`Chưa khớp được notify COD ${gatewayOrderId}, cron sẽ thử lại: ${safeErrorText(err)}`))
      .finally(() => this.inflight.delete(tracked));
    this.inflight.add(tracked);
  }

  /** Cron: các notify đã ghi mà chưa khớp được với đơn. */
  async resolvePending(now: Date = new Date()): Promise<number> {
    const rows = await this.prisma.zaloCheckoutNotify.findMany({
      where: { resolvedAt: null, nextAttemptAt: { lte: now } },
      orderBy: { nextAttemptAt: 'asc' },
      take: NOTIFY_BATCH,
      select: { gatewayOrderId: true },
    });
    for (const r of rows) {
      await this.resolveNotify(r.gatewayOrderId, now).catch((err) => this.logger.warn(`Chưa khớp được notify COD ${r.gatewayOrderId}: ${safeErrorText(err)}`));
    }
    return rows.length;
  }

  private async resolveNotify(gatewayOrderId: string, now: Date): Promise<void> {
    const row = await this.prisma.zaloCheckoutNotify.findUnique({ where: { gatewayOrderId } });
    if (!row || row.resolvedAt || row.nextAttemptAt.getTime() > now.getTime()) return;
    const wait = Math.min(30_000 * 2 ** row.attempts, NOTIFY_MAX_BACKOFF_MS);
    const claimed = await this.prisma.zaloCheckoutNotify.updateMany({
      where: { id: row.id, resolvedAt: null, attempts: row.attempts },
      data: { attempts: { increment: 1 }, nextAttemptAt: new Date(now.getTime() + wait) },
    });
    if (claimed.count === 0) return;

    let reason: string;
    try {
      const res = await this.client.getStatus(gatewayOrderId);
      const t = appTransIdOf(res.extradata);
      if (t) return await this.matchNotify(gatewayOrderId, t, res);
      reason = 'get-status chưa trả extradata';
    } catch (err) {
      reason = safeErrorText(err).slice(0, MAX_MESSAGE);
    }
    await this.prisma.zaloCheckoutNotify.updateMany({ where: { id: row.id, resolvedAt: null }, data: { lastError: reason } });
    this.logger.warn(`Notify COD ${gatewayOrderId} chưa khớp được với đơn (lần ${row.attempts + 1}): ${reason}`);
    if (row.attempts + 1 === NOTIFY_FLAG_AFTER) await this.flagUnmatched(gatewayOrderId);
    if (now.getTime() - row.receivedAt.getTime() > NOTIFY_KEEP_MS) await this.closeNotify(gatewayOrderId, 'EXPIRED');
  }

  private async matchNotify(gatewayOrderId: string, appTransId: string, res: ZaloStatusResponse): Promise<void> {
    const attempt = await this.prisma.paymentAttempt.findUnique({ where: { appTransId }, include: { order: { select: { paymentMethod: true } } } });
    if (!attempt || attempt.provider !== PROVIDER) {
      this.logger.error(`Notify COD ${gatewayOrderId}: không có lần thử nào mang mã đã ký.`);
      return this.closeNotify(gatewayOrderId, 'UNKNOWN_ATTEMPT');
    }
    if (attempt.order.paymentMethod !== 'COD') {
      this.logger.error(`Notify COD ${gatewayOrderId} thuộc lần thử của đơn không trả COD.`);
      return this.closeNotify(gatewayOrderId, 'MISMATCH');
    }
    await this.applyStatus(attempt, res, gatewayOrderId, true);
  }

  /** Mã do Mini App báo chỉ dùng để chỉ cho người xem đúng đơn, không để tự xác nhận. */
  private async flagUnmatched(gatewayOrderId: string): Promise<void> {
    const guess = await this.prisma.paymentAttempt.findUnique({ where: { gatewayOrderId }, select: { orderId: true } });
    if (!guess) {
      this.logger.error(`Notify COD ${gatewayOrderId}: chưa biết thuộc đơn nào, cần đối chiếu trên trang quản lý Checkout của Zalo.`);
      return;
    }
    await this.flag(guess.orderId, `Zalo báo khách đã chọn COD (${gatewayOrderId}) nhưng máy chủ chưa xác minh được. Đối chiếu trên trang quản lý Checkout của Zalo rồi xác nhận đơn bằng tay.`);
  }

  private async closeNotify(gatewayOrderId: string, outcome: string): Promise<void> {
    await this.prisma.zaloCheckoutNotify.updateMany({ where: { gatewayOrderId, resolvedAt: null }, data: { resolvedAt: new Date(), outcome } });
  }

  // ── Kết quả của một lần thử ──

  /**
   * Nơi gọi đã chứng minh `res` thuộc `attempt` (extradata do máy chủ ký). `notified`: đang xử lý chính webhook notify của giao dịch này.
   * get-status báo "đang xử lý" không đủ để xác nhận: phiên luôn gắn sẵn COD nên con số đó không nói được khách đã chọn hay chưa.
   */
  async applyStatus(attempt: PaymentAttempt, res: ZaloStatusResponse, gatewayOrderId: string, notified = false): Promise<ZaloCodResult> {
    if (attempt.codConfirmedAt && attempt.gatewayOrderId === gatewayOrderId) {
      await this.closeNotify(gatewayOrderId, 'CONFIRMED');
      return this.resultOf(attempt.orderId);
    }
    const wrongAmount = res.amount !== undefined && res.amount !== attempt.amount;
    const wrongMethod = res.returnCode === 1 && res.method !== undefined && !this.client.isCod(res.method);
    if (wrongAmount || wrongMethod) {
      await this.flag(
        attempt.orderId,
        `Zalo Checkout trả kết quả không khớp đơn COD (lệnh ${attempt.appTransId}, ${wrongAmount ? 'lệch số tiền' : `cách trả "${res.method!.slice(0, 40)}"`}). Chưa xác nhận đơn, đối chiếu với Zalo rồi xử lý tay.`,
      );
      await this.closeNotify(gatewayOrderId, 'MISMATCH');
      return { status: 'PENDING' };
    }
    const chosen =
      notified ||
      (res.returnCode === 1 && this.client.isCod(res.method)) ||
      (await this.prisma.zaloCheckoutNotify.count({ where: { gatewayOrderId, resolvedAt: null } })) > 0;
    if (chosen) {
      await this.confirm(attempt, gatewayOrderId);
      return this.resultOf(attempt.orderId);
    }
    if (res.returnCode === -1 || res.returnCode === 2) {
      const message = res.returnMessage?.slice(0, MAX_MESSAGE);
      await this.prisma.paymentAttempt.updateMany({ where: { id: attempt.id, codConfirmedAt: null, failedAt: null }, data: { failedAt: new Date(), failMessage: message ?? null } });
      return { status: 'FAILED', ...(message ? { message } : {}) };
    }
    return { status: 'PENDING' };
  }

  /** Kết quả cho Mini App theo chính đơn hàng, không theo lần thử. */
  async resultOf(orderId: string): Promise<ZaloCodResult> {
    const o = await this.prisma.order.findUnique({ where: { id: orderId }, select: { status: true } });
    if (o?.status === 'CANCELLED') return CANCELLED;
    return { status: !o || o.status === 'PENDING_PAYMENT' ? 'PENDING' : 'CONFIRMED' };
  }

  /** Khách đã chọn COD: mọi đơn còn chờ của lần đặt sang CONFIRMED (vẫn UNPAID) đúng một lần, rồi mới đẩy kho và báo tin. */
  private async confirm(attempt: PaymentAttempt, gatewayOrderId: string): Promise<void> {
    const flipped = await this.prisma.$transaction(async (tx) => {
      const base = await tx.order.findUniqueOrThrow({ where: { id: attempt.orderId } });
      // Khoá đơn theo thứ tự id trước mọi thứ khác: huỷ đơn, cron tự huỷ và notify của phiên khác đều chờ ở đây.
      if (base.checkoutGroup) {
        await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "checkoutGroup" = ${base.checkoutGroup} AND "userId" = ${base.userId} ORDER BY "id" FOR UPDATE`;
      } else {
        await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${base.id} FOR UPDATE`;
      }
      const orders = await tx.order.findMany({ where: { ...this.groupWhere(base), paymentMethod: 'COD' }, orderBy: { id: 'asc' } });
      const live = await tx.paymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
      const now = new Date();
      if (live.codConfirmedAt) {
        if (live.gatewayOrderId !== gatewayOrderId) this.logger.warn(`Phiên COD ${live.appTransId} có thêm một đơn Zalo: giữ đơn Zalo đã xác nhận trước.`);
        return [];
      }
      const already = await tx.paymentAttempt.count({ where: { orderId: { in: orders.map((o) => o.id) }, id: { not: live.id }, codConfirmedAt: { not: null } } });
      // Mã này do Zalo chứng minh là của lần thử này: gỡ khỏi lần thử khác mà Mini App đã gắn nhầm hay cố tình gắn.
      await tx.paymentAttempt.updateMany({ where: { gatewayOrderId, id: { not: live.id }, codConfirmedAt: null, succeededAt: null }, data: { gatewayOrderId: null } });
      await tx.paymentAttempt.update({
        where: { id: live.id },
        data: { gatewayOrderId, gatewayMethod: 'COD', codConfirmedAt: now, resolvedAt: now, failedAt: null, failMessage: null, ...(already > 0 ? { codReportCode: -1 } : {}) },
      });
      // Khách chọn COD ở hai phiên của cùng đơn: đơn chỉ giao một lần, đơn Zalo tới sau được báo huỷ.
      if (already > 0) {
        await tx.zaloOrderStatusReport.createMany({ data: [{ attemptId: live.id, gatewayOrderId, resultCode: -1, nextAttemptAt: now }], skipDuplicates: true });
        return [];
      }
      const won: Order[] = [];
      for (const o of orders) {
        // Xác nhận tới sau giờ nơi bán nhận đơn cho ngày giao: không chốt một ngày không ai giao. Đơn hết hạn giữ ngay để cron (mỗi phút) huỷ qua
        // đường huỷ chuẩn và báo khách; kết quả -1 về Zalo tự suy ra từ đơn đã huỷ.
        if (isDeliveryConfirmOver(o.shippingAddress, now)) {
          const held = await tx.order.updateMany({ where: { id: o.id, ...AWAITING_ZALO_COD_WHERE, paymentStatus: 'UNPAID' }, data: { paymentHoldUntil: now } });
          if (held.count > 0) this.logger.warn(`Đơn ${o.code}: khách xác nhận COD sau hạn đặt cho ngày giao, chờ tự huỷ.`);
          continue;
        }
        const r = await tx.order.updateMany({
          where: { id: o.id, ...AWAITING_ZALO_COD_WHERE, paymentStatus: 'UNPAID' },
          data: { status: 'CONFIRMED', ...(o.gomdonStatus === GOMDON_STATE.AWAITING_PAYMENT ? { gomdonStatus: null } : {}) },
        });
        if (r.count === 0) continue;
        await this.recordConfirmed(tx, o);
        won.push(o);
      }
      return won;
    });
    await this.closeNotify(gatewayOrderId, 'CONFIRMED');
    for (const o of flipped) await this.afterConfirmed(o);
  }

  private async recordConfirmed(tx: Prisma.TransactionClient, o: Order): Promise<void> {
    await tx.orderStatusHistory.create({
      data: { orderId: o.id, fromStatus: 'PENDING_PAYMENT', toStatus: 'CONFIRMED', actorType: 'SYSTEM', note: 'Khách chọn trả khi nhận hàng (COD) trong Zalo Checkout' },
    });
    await this.analytics?.record(tx, {
      eventName: 'order_status_changed',
      userId: o.userId,
      platform: 'system',
      props: { orderId: o.id, from: 'PENDING_PAYMENT', to: 'CONFIRMED', actorType: 'SYSTEM', reason: 'zalo_checkout_cod' },
    });
    await this.mssOrderEvents?.onCodConfirmed(tx, o.id);
  }

  /** Các việc mà đơn COD của web làm ngay lúc đặt. Mỗi việc tự bắt lỗi; kho và bưu tá còn có cron dò lại. */
  private async afterConfirmed(o: Order): Promise<void> {
    this.logger.log(`Đơn ${o.code}: khách xác nhận COD qua Zalo Checkout.`);
    await touchOrderMirror(o.id);
    try {
      if (o.fulfiller === 'MERCHANT') {
        await notifyMerchantOwner(this.prisma, this.notifications, this.logger, o.id, 'MERCHANT_ORDER_NEW', { order_code: o.code, total: o.total.toLocaleString('vi-VN') });
      } else if (o.hasRecyclingPickup) {
        if (this.gomdonQueue) await enqueueGomdonPush(this.gomdonQueue, o.id);
      } else if (this.pancakeQueue) {
        await enqueuePancakePush(this.pancakeQueue, o.id);
      }
    } catch (err) {
      this.logger.error(`Chưa xếp được đơn ${o.code} sang kho sau khi xác nhận COD, cron sẽ dò lại: ${safeErrorText(err)}`);
    }
    await this.notifications.notifyWithRetry(
      o.userId,
      'ORDER_CONFIRMED',
      orderConfirmedData({ code: o.code, paymentStatus: 'UNPAID' }),
      { dedupeKey: `ORDER_CONFIRMED:${o.id}`, orderId: o.id },
      `order=${o.code}`,
    );
    await notifyStaffNewOrder({ prisma: this.prisma, notifications: this.notifications, logger: this.logger }, o.id);
    if (o.referrerUserId) await this.affiliate?.notifyCommissionCreated(o.id);
  }

  private groupWhere(o: Pick<Order, 'id' | 'checkoutGroup' | 'userId'>): Prisma.OrderWhereInput {
    return o.checkoutGroup ? { checkoutGroup: o.checkoutGroup, userId: o.userId } : { id: o.id };
  }

  private async flag(orderId: string, reason: string): Promise<void> {
    await this.zalopay.flagNeedsReview(orderId, reason, 'đơn COD qua Zalo Checkout').catch((err) => this.logger.warn(`Không đánh dấu cần xem cho đơn COD: ${safeErrorText(err)}`));
  }
}
