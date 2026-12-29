import { Injectable, Logger, Optional } from '@nestjs/common';
import { safeErrorText } from '../../common/prisma-log-safe';
import { Cron } from '@nestjs/schedule';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { bankTransferPaused } from '../checkout/bank-transfer-pause';
import { NotificationsService } from '../notifications/notifications.service';
import { formatVnDateTime } from '../../common/vn-time';
import { formatVnd } from './refund-destination';
import { OrderStatusService } from './order-status.service';
import { PREPAID_METHODS } from './order-transition';
import { CRON_TZ } from '../../common/cron-tz';
import {
  FLASH_HOLD_BANK_TRANSFER_GRACE_MS,
  FLASH_HOLD_GATEWAY_GRACE_MS,
  readDealerPendingPaymentTtlHours,
  readPendingPaymentTtlHours,
} from './pending-payment-ttl';
import { markCronSkipped, TrackCron } from '../../common/cron-run/track-cron';
import { isDeliveryConfirmOver } from './delivery-confirm-deadline';
import { pendingPaymentCancelOpts, unconfirmedCodCancelOpts } from './pending-payment-cancel';
import { paymentUnlinkedHoldOverWhere } from './pending-payment-hold';
import { holdPastNight, holdUntilNotHeldWhere, nightHoldWindow, ttlNotHeldWhere } from './night-transfer-hold';
import { MSS_CREATED_COVERS_PAYMENT_REMINDER_WHERE } from '../integrations/mss/mss-order-event-types';

export {
  DEALER_PENDING_PAYMENT_TTL_KEY,
  DEFAULT_DEALER_PENDING_PAYMENT_TTL_HOURS,
  DEFAULT_PENDING_PAYMENT_TTL_HOURS,
  MAX_TTL_HOURS,
  MIN_TTL_HOURS,
  PENDING_PAYMENT_TTL_KEY,
  readDealerPendingPaymentTtlHours,
  readPendingPaymentTtlHours,
} from './pending-payment-ttl';
import { runExclusive } from '../../common/cron-leader/run-exclusive';

export { PAYMENT_UNLINKED_HOLD_HOURS } from './pending-payment-hold';
const BATCH_SIZE = 200;
/** COD chỉ nằm ở PENDING_PAYMENT khi chờ khách xác nhận trong Zalo (zalo-cod-hold.ts). */
const AUTO_CANCEL_METHODS = [...PREPAID_METHODS, 'COD' as const];
/** Notify COD chưa biết của đơn nào chỉ hoãn tự huỷ trong chừng này. */
const NOTIFY_ORPHAN_HOLD_MS = 2 * 3_600_000;
const LOCK_KEY = 'cron:orders.pending_payment_expiry';
/** Khoá riêng cho lượt quét hạn giữ hàng Giờ vàng: chạy mỗi phút, không đợi lượt 10 phút (có thể dài khi nhắc nhiều đơn). */
const FLASH_HOLD_LOCK_KEY = 'cron:orders.flash_hold_expiry';

/** Nhắc chuyển khoản khi đơn còn chừng này giờ trước hạn tự huỷ (một lần mỗi đơn). */
export const PAYMENT_REMINDER_LEAD_HOURS = 2;
/** Đơn đặt chưa tới chừng này giờ thì chưa nhắc: TTL ngắn (≤ 3 giờ) mà nhắc ngay thì trùng tin "đang chờ thanh toán" lúc đặt. */
export const PAYMENT_REMINDER_MIN_AGE_HOURS = 1;
/** Đơn hoa chuyển khoản trước có hạn vài giờ (có khi 30 phút): nhắc khi còn chừng này phút. */
export const PARTNER_REMINDER_LEAD_MINUTES = 60;
/** Mẫu tin nhắc trước hạn. Có trong prisma/seed.ts, lên PROD qua `prisma:seed:reference` lúc deploy (không migration). */
export const ORDER_PAYMENT_REMINDER_TEMPLATE = 'ORDER_PAYMENT_REMINDER';
/** Khoá chống trùng: mỗi đơn một tin nhắc, dù cron 10 phút chạy lại hay nhiều instance. */
export const paymentReminderDedupeKey = (orderCode: string) => `pay_remind:${orderCode}`;
/** Trần đơn xét nhắc mỗi lượt; riêng với BATCH_SIZE của lượt huỷ vì đơn đã nhắc vẫn nằm trong cửa sổ 2 giờ tới khi hết hạn. */
const REMINDER_BATCH_SIZE = 1000;

/** `reminded`: số đơn được nhắc lần đầu trong lượt (đơn đã có tin nhắc từ lượt trước không tính); không có khi lượt không nhắc. */
export type ExpireResult = { skipped: 'RUNNING' | 'LOCKED' } | { scanned: number; cancelled: number; failed: number; reminded?: number };

/**
 * Tự huỷ đơn trả trước (khách lẻ + CTV lên đơn hộ) nằm ở PENDING_PAYMENT quá N giờ: không huỷ thì hàng
 * giữ kho, quota flash-sale và coupon dùng một lần bị khoá vĩnh viễn cho đơn không ai trả (C-024).
 *
 * Đơn đại lý "Ghi công nợ" không bao giờ bị quét: đơn đó CONFIRMED ngay và trả qua sổ công nợ. Đơn đại lý "Trả trước" nằm ở
 * PENDING_PAYMENT như khách lẻ nên cũng tự huỷ, với hạn riêng `orders.dealer_pending_payment_ttl_hours` (SELLER-7).
 * Huỷ qua OrderStatusService.setStatus (đường huỷ chuẩn: hoàn kho/flash/coupon, đảo điểm, báo khách) với
 * guard onlyIfUnpaid — tiền về chen giữa lượt quét thì lần huỷ trượt, đơn giữ nguyên PAID.
 */
@Injectable()
export class PendingPaymentExpiryCron {
  private readonly logger = new Logger(PendingPaymentExpiryCron.name);
  private running = false;
  private flashRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly systemConfig: SystemConfigService,
    private readonly orderStatus: OrderStatusService,
    // Không có (spec dựng tay) thì lượt chỉ huỷ, không nhắc.
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  // Toàn thân bọc try/catch: @Cron không tự bắt lỗi — lỗi ném ra ngoài là unhandledRejection.
  @Cron('0 */10 * * * *', { name: 'orders.pending-payment-expiry', timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 2 })
  async handleCron(): Promise<void> {
    try {
      const res = await this.expireStale();
      if ('scanned' in res && res.scanned > 0) {
        this.logger.log(`Huỷ đơn quá hạn thanh toán: quét ${res.scanned}, huỷ ${res.cancelled}, lỗi ${res.failed}.`);
      }
      if ('scanned' in res && res.reminded) this.logger.log(`Nhắc chuyển khoản trước hạn: ${res.reminded} đơn.`);
    } catch (err) {
      this.logger.error(`Cron huỷ đơn quá hạn thanh toán lỗi: ${safeErrorText(err)}`);
    }
  }

  /**
   * Đơn trả trước có suất Giờ vàng quá hạn giữ hàng (`paymentHoldUntil`, mặc định 15 phút sau khi đặt) mà chưa trả: huỷ qua đúng đường
   * huỷ chuẩn như lượt 10 phút (trả tồn, suất Giờ vàng, mã giảm giá, điểm; báo khách ORDER_PAYMENT_EXPIRED). Chạy mỗi phút để suất trả về
   * kịp bán trong khung Giờ vàng. Cùng điều kiện an toàn tiền: chỉ đơn UNPAID, bỏ đơn đã bàn giao vận chuyển và đơn có khoản chuyển
   * khoản đang chờ gắn (paymentUnlinkedHoldOverWhere).
   */
  @Cron('30 * * * * *', { name: 'orders.flash-hold-expiry', timeZone: CRON_TZ })
  @TrackCron({ alertAfter: 5 })
  async handleFlashHoldCron(): Promise<void> {
    try {
      const res = await this.expireFlashHolds();
      if ('scanned' in res && res.scanned > 0) {
        this.logger.log(`Huỷ đơn Giờ vàng quá hạn giữ hàng: quét ${res.scanned}, huỷ ${res.cancelled}, lỗi ${res.failed}.`);
      }
    } catch (err) {
      this.logger.error(`Cron huỷ đơn Giờ vàng quá hạn giữ hàng lỗi: ${safeErrorText(err)}`);
    }
  }

  async expireFlashHolds(now: Date = new Date()): Promise<ExpireResult> {
    if (this.flashRunning) { markCronSkipped('RUNNING'); return { skipped: 'RUNNING' }; }
    this.flashRunning = true;
    const transferDue = new Date(now.getTime() - FLASH_HOLD_BANK_TRANSFER_GRACE_MS);
    try {
      const run = await runExclusive(this.prisma, FLASH_HOLD_LOCK_KEY, async () => {
        const stale = await this.prisma.order.findMany({
          where: {
            status: 'PENDING_PAYMENT',
            paymentStatus: 'UNPAID',
            paymentMethod: { in: AUTO_CANCEL_METHODS },
            autoCancelBlockedAt: null,
            paymentHoldUntil: { lte: now },
            AND: [
              paymentUnlinkedHoldOverWhere(now),
              // Chuyển khoản ghép qua Pancake có thể trễ: chỉ huỷ sau hạn giữ hàng + ân hạn (khách thấy hạn chưa cộng ân hạn, sớm hơn).
              { OR: [{ paymentMethod: { not: 'BANK_TRANSFER' } }, { paymentHoldUntil: { lte: transferDue } }] },
              // Hạn rơi ban đêm: chờ tới trưa, cộng cùng khoảng ân hạn.
              ...holdUntilNotHeldWhere(transferDue),
              // Đã chuyển một phần: để lượt 24 giờ và người vận hành xử lý (như MSS rescue bỏ qua 'partially_paid').
              { OR: [{ pancakePaidReported: null }, { pancakePaidReported: 0 }] },
              // Khách đang trả dở qua cổng (lệnh chưa xong mở gần đây): chờ callback, lệnh mới đã bị chặn sau hạn giữ hàng.
              // Lệnh đã báo hỏng (failedAt) không bao giờ có resolvedAt: không tính là đang trả, để suất trả về ngay cho khách đặt lại.
              { paymentAttempts: { none: { resolvedAt: null, failedAt: null, createdAt: { gt: new Date(now.getTime() - FLASH_HOLD_GATEWAY_GRACE_MS) } } } },
              // Cổng đã báo thành công mà chưa tự ghi nhận được tiền (chuyển khoản trong Zalo Checkout chờ đối soát, lệch số tiền, kết quả
              // không đọc đủ): khách có thể đã trả thật. Không huỷ theo hạn 15 phút; để lượt 24 giờ và người đối soát quyết.
              { paymentAttempts: { none: { resolvedAt: null, failedAt: null, gatewayMethod: { not: null } } } },
              { pancakeAttention: null },
            ],
          },
          select: {
            id: true,
            code: true,
            type: true,
            paymentMethod: true,
            fulfiller: true,
            checkoutGroup: true,
            shippingAddress: true,
            _count: { select: { paymentAttempts: true } },
          },
          orderBy: { paymentHoldUntil: 'asc' },
          take: BATCH_SIZE,
        });
        // Đơn COD không dùng câu này: cancelRows ghi lý do riêng cho đơn chờ xác nhận trong Zalo.
        return this.cancelRows(
          await this.withoutNotifiedCod(await this.withoutOpenCodBasket(stale, now), now),
          (o) => (o.fulfiller === 'MERCHANT' ? 'Tự huỷ: quá hạn chuyển khoản trước giờ giao' : 'Tự huỷ: quá hạn giữ hàng Giờ vàng chưa thanh toán'),
          now,
        );
      });
      if (!run.acquired) { markCronSkipped('LOCKED'); return { skipped: 'LOCKED' as const }; }
      return run.value;
    } finally {
      this.flashRunning = false;
    }
  }

  async expireStale(now: Date = new Date()): Promise<ExpireResult> {
    if (this.running) { markCronSkipped('RUNNING'); return { skipped: 'RUNNING' }; }
    this.running = true;
    try {
      // Khoá lượt chạy (cron_leases), không giữ kết nối DB: nhiều instance cùng lên lịch thì chỉ một chạy.
      const run = await runExclusive(this.prisma, LOCK_KEY, async () => {
        const res = await this.cancelExpired(now);
        if (!this.notifications) return res;
        // Nhắc là việc phụ: lỗi ở đây không được làm mất kết quả huỷ của lượt.
        const reminded = await this.remindBeforeExpiry(now).catch((err: unknown) => {
          this.logger.error(`Nhắc chuyển khoản trước hạn lỗi: ${safeErrorText(err)}`);
          return 0;
        });
        return { ...res, reminded };
      });
      if (!run.acquired) { markCronSkipped('LOCKED'); return { skipped: 'LOCKED' as const }; }
      return run.value;
    } finally {
      this.running = false;
    }
  }

  private async cancelExpired(now: Date): Promise<{ scanned: number; cancelled: number; failed: number }> {
    const [ttlHours, dealerTtlHours] = await Promise.all([
      this.ttlHours(),
      this.dealerTtlHours(),
    ]);
    const cutoff = new Date(now.getTime() - ttlHours * 3_600_000);
    const dealerCutoff = new Date(now.getTime() - dealerTtlHours * 3_600_000);
    const stale = await this.prisma.order.findMany({
      where: {
        status: 'PENDING_PAYMENT',
        paymentStatus: 'UNPAID',
        paymentMethod: { in: AUTO_CANCEL_METHODS },
        // Đã bàn giao vận chuyển (D1): lần thử đầu đã nhắc người xử lý, thử lại mỗi lượt chỉ lặp lỗi và nhắc lại (R4-SYNC-5).
        autoCancelBlockedAt: null,
        // Pancake báo đã thanh toán mà đơn chưa gắn đúng đơn Pancake: để Kế toán đối chiếu sao kê trong PAYMENT_UNLINKED_HOLD_HOURS, quá hạn thì huỷ như thường.
        // Đơn có hạn giữ hàng rơi ban đêm cũng chờ tới trưa ở lượt này: hạn chung của đơn hoa có thể rơi vào buổi sáng, trước trưa.
        AND: [paymentUnlinkedHoldOverWhere(now), ...holdUntilNotHeldWhere(now)],
        OR: [
          { type: 'RETAIL', createdAt: { lt: cutoff }, ...ttlNotHeldWhere(now, ttlHours) },
          { type: 'DEALER', createdAt: { lt: dealerCutoff }, ...ttlNotHeldWhere(now, dealerTtlHours) },
        ],
      },
      select: { id: true, code: true, type: true, paymentMethod: true, checkoutGroup: true, shippingAddress: true, _count: { select: { paymentAttempts: true } } },
      orderBy: { createdAt: 'asc' },
      take: BATCH_SIZE,
    });
    return this.cancelRows(await this.withoutNotifiedCod(stale, now), (o) => `Tự huỷ: quá ${o.type === 'DEALER' ? dealerTtlHours : ttlHours} giờ chưa thanh toán`, now);
  }

  /**
   * Giỏ tách ký một phiên Zalo cho tổng tiền cả giỏ, nhưng phiên chỉ gắn ở một đơn. Khách đang mở màn Zalo thì chừa mọi đơn cùng giỏ trong
   * cùng khoảng ân hạn: huỷ riêng đơn không gắn phiên là khách xác nhận tổng của cả giỏ mà chỉ nhận một phần hàng.
   */
  private async withoutOpenCodBasket<T extends { paymentMethod: string; checkoutGroup: string | null }>(stale: T[], now: Date): Promise<T[]> {
    const groups = [...new Set(stale.flatMap((o) => (o.paymentMethod === 'COD' && o.checkoutGroup ? [o.checkoutGroup] : [])))];
    if (groups.length === 0) return stale;
    const open = await this.prisma.paymentAttempt.findMany({
      where: {
        codConfirmedAt: null,
        resolvedAt: null,
        failedAt: null,
        createdAt: { gt: new Date(now.getTime() - FLASH_HOLD_GATEWAY_GRACE_MS) },
        order: { status: 'PENDING_PAYMENT', checkoutGroup: { in: groups } },
      },
      select: { order: { select: { checkoutGroup: true } } },
    });
    const paying = new Set(open.map((a) => a.order.checkoutGroup));
    return stale.filter((o) => o.paymentMethod !== 'COD' || !o.checkoutGroup || !paying.has(o.checkoutGroup));
  }

  /**
   * Bỏ lại đơn COD mà Zalo đã báo khách chọn COD nhưng máy chủ chưa khớp xong (get-status đang lỗi): huỷ lúc này là huỷ đơn khách đã đặt.
   * Notify không khớp được sẽ tự đóng sau 48 giờ, khi đó đơn huỷ như thường.
   * Notify chưa gắn được với lần thử nào (app tắt trước khi báo mã) có thể thuộc bất kỳ phiên nào mở trước nó: hoãn các đơn đó, nhưng chỉ
   * trong NOTIFY_ORPHAN_HOLD_MS để một notify lạ không giữ suất Giờ vàng mãi.
   */
  private async withoutNotifiedCod<T extends { id: string; paymentMethod: string; checkoutGroup: string | null }>(stale: T[], now: Date): Promise<T[]> {
    const cod = stale.filter((o) => o.paymentMethod === 'COD');
    if (cod.length === 0) return stale;
    const open = await this.prisma.zaloCheckoutNotify.findMany({ where: { resolvedAt: null }, select: { gatewayOrderId: true, receivedAt: true } });
    if (open.length === 0) return stale;
    const bound = await this.prisma.paymentAttempt.findMany({ where: { gatewayOrderId: { in: open.map((n) => n.gatewayOrderId) } }, select: { gatewayOrderId: true } });
    const notified = new Set(open.map((n) => n.gatewayOrderId));
    const known = new Set(bound.map((a) => a.gatewayOrderId));
    const orphanAt = Math.max(
      0,
      ...open.filter((n) => !known.has(n.gatewayOrderId) && now.getTime() - n.receivedAt.getTime() <= NOTIFY_ORPHAN_HOLD_MS).map((n) => n.receivedAt.getTime()),
    );
    // Giỏ tách dùng chung một phiên gắn ở một đơn: tra và chừa theo cả lần đặt.
    const groups = cod.flatMap((o) => (o.checkoutGroup ? [o.checkoutGroup] : []));
    const attempts = await this.prisma.paymentAttempt.findMany({
      where: { codConfirmedAt: null, order: { OR: [{ id: { in: cod.map((o) => o.id) } }, { checkoutGroup: { in: groups } }] } },
      select: { orderId: true, gatewayOrderId: true, failedAt: true, createdAt: true, order: { select: { checkoutGroup: true } } },
    });
    const spared = new Set(
      attempts
        .filter((a) => (a.gatewayOrderId ? notified.has(a.gatewayOrderId) : a.failedAt === null && a.createdAt.getTime() <= orphanAt))
        .map((a) => a.order.checkoutGroup ?? a.orderId),
    );
    return stale.filter((o) => o.paymentMethod !== 'COD' || !spared.has(o.checkoutGroup ?? o.id));
  }

  /** Huỷ từng đơn qua đường huỷ chuẩn (guard onlyIfUnpaid); lỗi một đơn không chặn các đơn sau. */
  private async cancelRows<
    T extends { id: string; code: string; type: string; paymentMethod: string; shippingAddress: unknown; _count?: { paymentAttempts: number } },
  >(
    stale: readonly T[],
    reasonOf: (o: T) => string,
    now: Date,
  ): Promise<{ scanned: number; cancelled: number; failed: number }> {
    let cancelled = 0;
    let failed = 0;
    for (const o of stale) {
      // ZaloPay có cron đối soát (ZalopayReconcileCron) hỏi cổng cả sau khi huỷ; cổng khác thì chưa — để lại dấu cho người đối soát.
      const cod = o.paymentMethod === 'COD';
      const gatewayAttempted = !cod && o.paymentMethod !== 'BANK_TRANSFER' && (o._count?.paymentAttempts ?? 0) > 0;
      try {
        const res = await this.orderStatus.setStatus(
          o.id,
          'CANCELLED',
          cod
            ? unconfirmedCodCancelOpts(isDeliveryConfirmOver(o.shippingAddress, now))
            : pendingPaymentCancelOpts(
                `${reasonOf(o)}${
                  gatewayAttempted ? ` — đã mở lệnh ${o.paymentMethod}: đối chiếu ${o.paymentMethod}, đã trừ tiền thì hoàn thủ công` : ''
                }`,
              ),
        );
        if (res.status === 'CANCELLED') {
          cancelled += 1;
          if (gatewayAttempted) {
            this.logger.warn(
              `Đã tự huỷ đơn ${o.code} (${o.paymentMethod}) có lệnh thanh toán nhưng không nhận callback — cần đối chiếu cổng, hoàn tiền thủ công nếu khách đã bị trừ.`,
            );
          }
        }
      } catch (err) {
        failed += 1;
        this.logger.error(`Không tự huỷ được đơn ${o.code} quá hạn thanh toán: ${safeErrorText(err)}`);
      }
    }
    return { scanned: stale.length, cancelled, failed };
  }

  /**
   * Nhắc MỘT lần đơn chuyển khoản của khách lẻ còn ≤ PAYMENT_REMINDER_LEAD_HOURS giờ trước khi tự huỷ: tin mở chi tiết đơn, nơi có mã VietQR
   * và nút đổi sang trả tiền khi nhận (khi đơn đổi được). Chỉ BANK_TRANSFER: ví/cổng đã có màn thanh toán riêng. Bỏ đơn có dấu tiền đang về
   * (Pancake báo trả, khoản chưa gắn đơn, đã bàn giao vận chuyển) để không giục khách trả hai lần, đơn khách vãng lai (không có hộp tin
   * trong app), và đơn mà MSS đang giữ hoặc đã gửi `order.created` như bạn bè (MSS_CREATED_COVERS_PAYMENT_REMINDER_WHERE; MSS báo hỏng thì
   * lượt sau nhắc như thường). Khách chỉ nhận tin người lạ (`stranger`) vẫn được Tubu nhắc: MSS không nhắc chuyển khoản cho người lạ.
   * Hạn ghi trong tin cùng mốc với cron huỷ (createdAt + TTL, rơi ban đêm thì 12:00 trưa và nhắc từ 10:00 sáng). Chưa có mẫu tin thì bỏ lượt, không gửi câu trung tính.
   */
  async remindBeforeExpiry(now: Date): Promise<number> {
    if (!this.notifications || (await bankTransferPaused(this.systemConfig))) return 0;
    const ttlHours = await this.ttlHours();
    const hour = 3_600_000;
    const expiredBefore = new Date(now.getTime() - ttlHours * hour);
    const remindFrom = new Date(Math.min(expiredBefore.getTime() + PAYMENT_REMINDER_LEAD_HOURS * hour, now.getTime() - PAYMENT_REMINDER_MIN_AGE_HOURS * hour));
    // Đơn đã qua hạn gốc mà còn được giữ qua đêm thì chưa hết hạn: vẫn phải nhắc trước 12:00.
    const held = nightHoldWindow(now);
    const heldCreated = held && { gte: new Date(held.gte.getTime() - ttlHours * hour), lt: new Date(held.lt.getTime() - ttlHours * hour) };
    const notExpired: Prisma.OrderWhereInput = heldCreated ? { OR: [{ createdAt: { gt: expiredBefore } }, { createdAt: heldCreated }] } : { createdAt: { gt: expiredBefore } };
    const waiting = {
      type: 'RETAIL',
      status: 'PENDING_PAYMENT',
      paymentStatus: 'UNPAID',
      paymentMethod: 'BANK_TRANSFER',
      autoCancelBlockedAt: null,
      paymentUnlinkedAt: null,
      guestTokenHash: null,
      OR: [{ pancakePaidReported: null }, { pancakePaidReported: 0 }],
    } satisfies Prisma.OrderWhereInput;
    const regular = await this.prisma.order.findMany({
      where: {
        ...waiting,
        // Đơn Giờ vàng có hạn giữ hàng riêng, ngắn hơn hạn chung: tin nhắc theo hạn chung sẽ ghi sai hạn.
        paymentHoldUntil: null,
        createdAt: { lte: remindFrom },
        AND: [notExpired, ttlNotHeldWhere(new Date(now.getTime() + PAYMENT_REMINDER_LEAD_HOURS * hour), ttlHours)],
        // MSS đang giữ hoặc đã gửi tin đặt đơn như bạn bè: luồng nhắc của MSS lo phần nhắc, Tubu không gửi tin thứ hai cho cùng đơn.
        mssOrderEvents: { none: MSS_CREATED_COVERS_PAYMENT_REMINDER_WHERE },
      },
      select: { userId: true, code: true, total: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
      take: REMINDER_BATCH_SIZE,
    });
    // Đơn hoa: sự kiện gửi MSS không có hạn trả và MSS nhắc theo mốc nhiều giờ, thường sau khi đơn đã huỷ. Tubu luôn tự nhắc.
    const partner = await this.prisma.order.findMany({
      where: { ...waiting, fulfiller: 'MERCHANT', paymentHoldUntil: { gt: now, lte: new Date(now.getTime() + PARTNER_REMINDER_LEAD_MINUTES * 60_000) } },
      select: { userId: true, code: true, total: true, createdAt: true, paymentHoldUntil: true },
      orderBy: { paymentHoldUntil: 'asc' },
      take: REMINDER_BATCH_SIZE,
    });
    const due = [
      ...regular.map((o) => ({ ...o, deadline: new Date(holdPastNight(o.createdAt.getTime() + ttlHours * hour)) })),
      ...partner.flatMap((o) => {
        const deadline = o.paymentHoldUntil!;
        // Đơn đặt sát khung giao chỉ có khoảng 30 phút để trả: chưa qua nửa thời gian mà nhắc thì trùng tin "đang chờ thanh toán" lúc đặt.
        const halfway = (o.createdAt.getTime() + deadline.getTime()) / 2;
        return now.getTime() >= halfway ? [{ ...o, deadline }] : [];
      }),
    ];
    if (due.length === 0) return 0;
    const tpl = await this.prisma.notificationTemplate.findUnique({ where: { code: ORDER_PAYMENT_REMINDER_TEMPLATE }, select: { id: true } });
    if (!tpl) {
      this.logger.warn(`Thiếu mẫu ${ORDER_PAYMENT_REMINDER_TEMPLATE} (chưa chạy prisma:seed:reference): bỏ lượt nhắc chuyển khoản.`);
      return 0;
    }
    // Đơn đã nhắc ở lượt trước vẫn trong cửa sổ tới lúc huỷ: bỏ trước khi gửi để lượt chỉ đếm đơn mới nhắc. Khoá dedupeKey vẫn chặn
    // trùng khi hai lượt chen nhau giữa lúc đọc và lúc gửi.
    const reminded = await this.remindedKeys(due.map((o) => o.userId));
    let sent = 0;
    for (const o of due) {
      if (reminded.has(paymentReminderDedupeKey(o.code))) continue;
      const ok = await this.notifications.notifySafe(
        o.userId,
        ORDER_PAYMENT_REMINDER_TEMPLATE,
        {
          order_code: o.code,
          amount: formatVnd(o.total),
          deadline: formatVnDateTime(o.deadline),
        },
        { dedupeKey: paymentReminderDedupeKey(o.code) },
        `order=${o.code}`,
      );
      if (ok) sent += 1;
    }
    return sent;
  }

  /** dedupeKey của các tin nhắc trước hạn đã ghi cho các khách này (khoá mang mã đơn nên tin của đơn cũ không lẫn; đi chỉ mục userId). */
  private async remindedKeys(userIds: string[]): Promise<Set<string>> {
    const logs = await this.prisma.notificationLog.findMany({
      where: { templateCode: ORDER_PAYMENT_REMINDER_TEMPLATE, userId: { in: [...new Set(userIds)] } },
      select: { payload: true },
    });
    const keys = new Set<string>();
    for (const l of logs) {
      const key = (l.payload as { dedupeKey?: unknown } | null)?.dedupeKey;
      if (typeof key === 'string') keys.add(key);
    }
    return keys;
  }

  private ttlHours(): Promise<number> {
    return readPendingPaymentTtlHours(this.systemConfig);
  }

  private dealerTtlHours(): Promise<number> {
    return readDealerPendingPaymentTtlHours(this.systemConfig);
  }
}
