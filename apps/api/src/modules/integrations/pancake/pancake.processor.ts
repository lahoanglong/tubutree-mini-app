import { INCLUDE_DELETED } from '../../../prisma/soft-delete';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.validation';
import { withLatePancakeSilence } from '../../orders/late-pancake-silence';
import { pancakePayloadShopId } from './pancake-webhook-storage';
import type { Job } from 'bullmq';
import { Prisma, type Order } from '@prisma/client';
import type { OrderStatus } from '@tubutree/shared-types';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { SystemConfigService } from '../../system-config/system-config.service';
import { QUEUE_PANCAKE_EVENTS } from '../../../jobs/queues';
import { GomdonAlertService, PANCAKE_ALERT_TEMPLATE } from '../gomdon/gomdon-alert.service';
import { OPS_WHERE } from '../../ops/ops-alert-line';
import { gomdonOwnsShipping } from '../gomdon/gomdon-status';
import { PANCAKE_PARTIAL_RETURN_PREFIX, PANCAKE_RETURNING_PREFIX, resolvePancakeStatus, type PancakeStatusAction } from './pancake-status.map';
import {
  ATTENTION_CANCEL_AFTER_HANDOVER,
  ATTENTION_COD_SWITCH_PAID_AFTER_HANDOVER,
  ATTENTION_PARTIAL_RETURN_ACK,
  ATTENTION_PARTIAL_RETURN_HELD_REASONS,
  ATTENTION_RETURN_APPROVED,
  ATTENTION_TOTAL_MISMATCH,
  ATTENTION_UNDERPAID,
  PANCAKE_COD_SWITCH_PAID_NOTE,
  PANCAKE_PARTIAL_RETURN_MANUAL_NOTE,
  clearPancakeAttention,
  removeAttentionReasonsByPrefix,
  totalMismatchPart,
  writePancakeAttention,
} from './pancake-attention';
import {
  codSwitchedTransferAfterHandover,
  isPancakeOrderPaid,
  pancakePaidAmount,
  pancakePaidAmountAfterPaid,
  unreadablePaidFields,
} from './pancake-payment.util';
import {
  PANCAKE_CLAIM_STALE_MINUTES,
  PANCAKE_EVENT_DONE,
  PANCAKE_EVENT_STATUS,
  pancakeEventData,
  pancakeEventId,
  pancakeEventOrderCode,
} from './pancake-webhook-dedupe';
import { payloadId, payloadQuantity, payloadText } from './pancake-payload';
import { isMerchantFulfilledOrder, isPancakeFulfilledLine } from './pancake-fulfilment';
import {
  DEFAULT_EXTERNAL_CAPTURE_ENABLED,
  DEFAULT_ORDER_SOURCE_MAP,
  EXTERNAL_CAPTURE_ENABLED_KEY,
  ORDER_SOURCE_MAP_KEY,
  resolveOrderSourceMap,
  type OrderSourceMap,
} from '../../external-points/external-order.config';
import { ingestAndApply } from '../../external-points/external-order.sync';
import { LoyaltyService } from '../../loyalty/loyalty.service';
import {
  codSwitchDueText,
  firstMoneyAlert,
  forgetMoneyAlerts,
  mismatchCitesCod,
  moneyAlertSent,
  pancakeCodAmount,
  pancakeCodLeft,
  pancakeDueText,
  pancakeMoneyMismatch,
  pancakeMoneyMismatchReason,
  pancakeMoneySettled,
  pancakeStatusSkipsTotalCheck,
  pancakeTotalCheckEnabled,
  pancakeWholeCodReason,
  underpaidAlreadyTellsDue,
  unreadableTotalFields,
} from './pancake-total';
import { pancakePartDue } from './pancake-order-body';
import { OrderStatusService, InvalidOrderTransitionError, type SetStatusOutcome } from '../../orders/order-status.service';
import { CancelAfterHandoverError, isPrepaidMethod, UnpaidPrepaidTransitionError } from '../../orders/order-transition';
import { recordCumulativeLatePayment, recordCumulativeOverpayment } from '../../orders/refund-queue';
import { hasDealerCreditDebit } from '../../orders/dealer-credit-debit';
import { beforeHandover, switchedFromTransfer } from '../../orders/cod-switch';
import { formatVnd } from '../../orders/refund-destination';
import { PANCAKE_IGNORE_ZERO_STOCK_KEY, applyPancakeStock, readKeepPositiveOnZero } from '../../catalog/variation-stock';
import { invoiceIssuedDedupeKey, vatInvoiceUrlError } from '../../../common/vat-invoice-url';
import { notifyAdmins } from '../../../common/notify-admins';
import { safeHttpUrl } from '../../../common/safe-http-url';

/** Số cặp (đơn, mã vận đơn lạ) hoặc (đơn, lời báo lệch tiền) nhớ để không báo trùng — Pancake gửi lại webhook mỗi lần đơn đổi. */
const WAYBILL_CONFLICT_MEMORY = 500;

/** Sự kiện gắn với một đơn — không khớp được đơn Tubu thì chờ đối chiếu lại thay vì coi như đã xử lý. */
const ORDER_EVENTS: ReadonlySet<string> = new Set([
  'orders', // Pancake POS: webhook đơn hàng (payload là nguyên object đơn)
  'order',
  'order.status_updated',
  'order.updated',
  'order.shipping_updated',
  'order.cancelled',
  'invoice.issued',
]);

/** Chỉ các sự kiện mang nguyên object đơn mới nạp vào đơn ngoài: payload một phần (huỷ, vận chuyển) không đủ để nhận biết nguồn. */
const EXTERNAL_CAPTURE_EVENTS: ReadonlySet<string> = new Set(['orders', 'order', 'order.updated', 'order.status_updated']);

const STATUS_LABEL: Record<OrderStatus, string> = {
  PENDING_PAYMENT: 'Chờ thanh toán',
  CONFIRMED: 'Đã xác nhận',
  PACKED: 'Đang đóng gói',
  SHIPPING: 'Đang giao',
  DELIVERED: 'Đã giao',
  CANCELLED: 'Đã huỷ',
  RETURNED: 'Đã trả hàng',
};

/** `ignored`: cố ý không áp — lý do ghi vào sự kiện để người vận hành đọc. */
type HandleOutcome = 'PROCESSED' | 'UNMATCHED' | { ignored: string };

export { PANCAKE_TOTAL_CHECK_KEY } from './pancake-total';

const CLOSED_ORDER_STATUSES = ['CANCELLED', 'RETURNED'] as const;
const isClosedOrder = (status: string): boolean => (CLOSED_ORDER_STATUSES as readonly string[]).includes(status);

function isTerminalPancakeStatus(data: Record<string, unknown>): boolean {
  const action = resolvePancakeStatus(data['status'] ?? data['status_name']);
  return action?.kind === 'returned' || (action?.kind === 'status' && action.status === 'CANCELLED');
}

/**
 * Webhook trạng thái bị bảng chuyển chặn: phần lớn là sự kiện tới trễ/không theo thứ tự (lùi trong chuỗi giao
 * hàng, xác nhận cũ tới sau khi đã huỷ) — bỏ qua êm. Còn lại là hai nguồn sự thật mâu thuẫn mà không ai tự sửa:
 * Pancake huỷ/hoàn đơn đã giao, Pancake báo giao đơn đã huỷ (đã hoàn tiền), hàng rời kho khi đơn trả trước chưa
 * ghi nhận tiền.
 */
function blockedNeedsAttention(err: InvalidOrderTransitionError): boolean {
  const { from, to } = err;
  if (err instanceof UnpaidPrepaidTransitionError) return to === 'SHIPPING' || to === 'DELIVERED';
  if (from === 'CANCELLED' || from === 'RETURNED') return to === 'SHIPPING' || to === 'DELIVERED';
  return to === 'CANCELLED' || to === 'RETURNED';
}

/**
 * Worker xử lý webhook Pancake async (Build Spec §8.4 bước 4).
 * Khớp đơn theo pancakeOrderId; mã đơn (external_order_id / "Order code: …" trong note) chỉ dùng khi đơn Tubu
 * chưa gắn đơn Pancake nào hoặc gắn đúng đơn này — xem resolveOrder.
 */
/** Mã Pancake POS "Đã gửi hàng". */
const PANCAKE_STATUS_SHIPPED = 2;

/**
 * `updated_at` của Pancake. Chuỗi không mang múi giờ nên Node đọc theo múi giờ của tiến trình: chỉ so với mốc cũng đọc bằng
 * hàm này (Pancake với Pancake), không bao giờ so với đồng hồ máy chủ (R5-SYNC-3).
 */
function pancakeTime(v: unknown): Date | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  // Mốc ở tương lai xa (đồng hồ Pancake lệch, giá trị rác) mà được ghi làm mốc "đã áp" thì mọi sự kiện thật sau đó đều bị coi là cũ và bỏ.
  // Ngưỡng một ngày rộng hơn mọi lệch múi giờ (chuỗi không mang múi giờ, tối đa ±14 giờ), nên không phải phép so đồng hồ Pancake với máy chủ.
  return d.getTime() > Date.now() + PANCAKE_TIME_MAX_AHEAD_MS ? null : d;
}
const PANCAKE_TIME_MAX_AHEAD_MS = 24 * 3_600_000;

/** Mốc updated_at Pancake mới nhất đã ghi vào hành trình vận chuyển (null nếu chưa mốc nào có). */
function latestPancakeAt(history: unknown[]): Date | null {
  let latest: Date | null = null;
  for (const h of history) {
    const at = pancakeTime((h as { pancakeAt?: unknown } | null)?.pancakeAt);
    if (at && (!latest || at > latest)) latest = at;
  }
  return latest;
}

const UNLINKED_HISTORY_PREFIX = 'Pancake báo đã thanh toán (đơn Pancake #';

@Processor(QUEUE_PANCAKE_EVENTS)
export class PancakeProcessor extends WorkerHost {
  private readonly logger = new Logger(PancakeProcessor.name);
  /** Báo động vận hành (in-app tới ADMIN) — dùng chung cơ chế với Gomdon. */
  private readonly alerts: GomdonAlertService;
  /** Chống spam best-effort trong 1 process (khởi động lại / nhiều instance có thể báo lại 1 lần). */
  private readonly waybillConflictAlerted = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly orderStatus: OrderStatusService,
    // PancakeModule tự provide GomdonAlertService (chỉ phụ thuộc Prisma + Notifications) — không import
    // GomdonModule nên không có vòng module. Call site dựng tay thiếu tham số → tự dựng, vẫn báo thật.
    @Optional() alerts?: GomdonAlertService,
    @Optional() private readonly systemConfig?: SystemConfigService,
    // Đơn chat tính vào xét hạng: đảo điểm từ webhook hoàn xong thì tính lại hạng ngay. Thiếu thì chỉ cron đêm tính lại.
    @Optional() private readonly loyalty?: LoyaltyService,
    // Đọc PANCAKE_SHOP_ID để kiểm shop; không có (dựng tay) thì bỏ bước kiểm.
    @Optional() private readonly env?: ConfigService<Env, true>,
  ) {
    super();
    this.alerts = alerts ?? new GomdonAlertService(prisma, notifications);
  }

  async process(job: Job<{ eventId: string }>): Promise<void> {
    const event = await this.prisma.pancakeWebhookEvent.findUnique({
      where: { id: job.data.eventId },
    });
    if (!event || PANCAKE_EVENT_DONE.includes(event.status) || event.dismissedAt) return;

    // Claim nguyên tử: cùng một sự kiện có thể tới worker từ nhiều đường (BullMQ retry/stalled, cron cứu,
    // Pancake gửi lại khi lần trước chưa xong) — chỉ một worker được chạy handler. Claim PROCESSING quá hạn
    // = worker trước đã chết giữa chừng, cho claim lại.
    const claimedAt = new Date();
    const claim = await this.prisma.pancakeWebhookEvent.updateMany({
      where: {
        id: event.id,
        // "Đã xử lý" sau khi job đã nằm trong hàng đợi (BullMQ retry, Pancake gửi lại) cũng phải chặn được.
        dismissedAt: null,
        OR: [
          { status: { notIn: [...PANCAKE_EVENT_DONE, PANCAKE_EVENT_STATUS.PROCESSING] } },
          {
            status: PANCAKE_EVENT_STATUS.PROCESSING,
            claimedAt: { lt: new Date(claimedAt.getTime() - PANCAKE_CLAIM_STALE_MINUTES * 60_000) },
          },
        ],
      },
      data: { status: PANCAKE_EVENT_STATUS.PROCESSING, claimedAt, attempts: { increment: 1 } },
    });
    if (claim.count === 0) return;

    try {
      const data = pancakeEventData(event.rawPayload);
      const shop = this.checkShop(event.id, event.rawPayload);
      if (shop.foreign) {
        // FAILED chứ không IGNORED: PANCAKE_SHOP_ID đặt sai thì mọi sự kiện rơi vào đây, phải lên báo động webhook lỗi và chạy lại được.
        await this.prisma.pancakeWebhookEvent.update({ where: { id: event.id }, data: { status: PANCAKE_EVENT_STATUS.FAILED, error: shop.foreign } });
        return;
      }
      const outcome = await this.handle(event.eventType, data, event.receivedAt);
      await this.prisma.pancakeWebhookEvent.update({
        where: { id: event.id },
        data:
          outcome === 'UNMATCHED'
            ? // Webhook có thể tới trước khi pushOrder kịp lưu pancakeOrderId — cron cứu đối chiếu lại sau vài phút.
              { status: PANCAKE_EVENT_STATUS.UNMATCHED, processedAt: null, error: ['Chưa khớp được đơn Tubu.', shop.note].filter(Boolean).join(' ') }
            : typeof outcome === 'object'
              ? { status: PANCAKE_EVENT_STATUS.IGNORED, processedAt: new Date(), error: outcome.ignored }
              : { status: PANCAKE_EVENT_STATUS.PROCESSED, processedAt: new Date(), error: shop.note },
      });
    } catch (err) {
      await this.prisma.pancakeWebhookEvent.update({
        where: { id: event.id },
        data: {
          status: PANCAKE_EVENT_STATUS.FAILED,
          error: safeErrorText(err),
        },
      });
      throw err; // BullMQ retry
    }
  }

  /**
   * Id đơn Pancake chỉ là duy nhất trong một shop: sự kiện của shop khác mang trùng id sẽ đổi trạng thái, huỷ hay hoàn tiền nhầm đơn.
   * Thiếu `shop_id` thì vẫn xử lý và để ghi chú trên sự kiện: chưa có payload webhook thật nào để biết Pancake có luôn gửi ô này không.
   */
  private checkShop(eventId: string, rawPayload: unknown): { foreign: string | null; note: string | null } {
    const expected = payloadId(this.env?.get('PANCAKE_SHOP_ID', { infer: true }));
    if (!expected) return { foreign: null, note: null };
    const shopId = pancakePayloadShopId(rawPayload);
    if (shopId === expected) return { foreign: null, note: null };
    if (shopId === null) {
      this.logger.warn(`Webhook Pancake ${eventId} không có shop_id đọc được, vẫn xử lý.`);
      return { foreign: null, note: 'Payload không có shop_id đọc được, chưa kiểm được shop.' };
    }
    this.logger.warn(`Bỏ qua webhook Pancake ${eventId}: shop_id không phải shop đang dùng.`);
    return { foreign: 'Sự kiện của shop Pancake khác (shop_id không khớp PANCAKE_SHOP_ID), không áp.', note: null };
  }

  private async handle(eventType: string, data: Record<string, unknown>, receivedAt: Date): Promise<HandleOutcome> {
    if (ORDER_EVENTS.has(eventType)) {
      const match = await this.resolveOrder(data);
      if (match.foreign) {
        await this.flagForeignPancakeOrder(match.foreign, match.pancakeId);
        // Đơn bù mang mã Tubu: bản lưu lúc chưa có mã không được thành đơn chat khi khai nguồn.
        if (match.pancakeId) await this.dropUnknownExternal(match.pancakeId);
        return 'PROCESSED';
      }
      if (!match.order) {
        // Đơn không có trong bảng orders: đơn sàn/chat thì lưu và xong. UNKNOWN cũng được lưu nhưng sự kiện vẫn UNMATCHED: đơn app
        // tới trước khi lưu pancakeOrderId hoặc thiếu note/tag cần cron ghép lại, đánh PROCESSED là mất lượt đó.
        if (EXTERNAL_CAPTURE_EVENTS.has(eventType) && (await this.captureEnabled())) {
          const { result, kind } = await ingestAndApply(this.prisma, { notifier: this.notifications, config: this.systemConfig, recalcTier: this.loyalty ? (id) => this.loyalty!.recalcTier(id) : undefined }, data, await this.orderSourceMap());
          if (result !== 'NOT_EXTERNAL' && kind !== 'UNKNOWN') return 'PROCESSED';
        }
        return 'UNMATCHED';
      }
      // Lần ghép lại thành công: dòng UNKNOWN từng lưu cho đơn này là "đơn ngoài app" giả. Chạy bất kể cờ nạp (cờ tắt sau khi đã lưu
      // vẫn phải dọn). Chỉ dọn dòng chưa có claim (FK RESTRICT), và lỗi dọn không bao giờ được làm hỏng đường xử lý đơn app.
      if (match.pancakeId) await this.dropUnknownExternal(match.pancakeId);
      // D4: đơn gian hàng đối tác tự giao không bao giờ lên Pancake — đơn Pancake nào mang mã của nó là đơn lạ (nhân viên
      // tạo tay/đơn bù ghi nhầm mã), không được giao/huỷ/hoàn/cộng điểm hộ đối tác.
      if (isMerchantFulfilledOrder(match.order)) {
        return { ignored: await this.flagMerchantOrderOnPancake(match.order, match.pancakeId) };
      }
      return withLatePancakeSilence(this.systemConfig, match.order,() => this.dispatch(eventType, data, receivedAt));
    }
    return this.dispatch(eventType, data, receivedAt);
  }

  private async dispatch(eventType: string, data: Record<string, unknown>, receivedAt: Date): Promise<HandleOutcome> {
    switch (eventType) {
      case 'orders':
      case 'order':
      case 'order.status_updated':
      case 'order.updated':
        await this.onOrderEvent(data);
        break;
      case 'order.shipping_updated':
        await this.onShippingUpdated(data);
        break;
      case 'order.cancelled':
        await this.onCancelled(data);
        break;
      case 'invoice.issued':
        await this.onInvoiceIssued(data);
        break;
      case 'variation.stock_changed': {
        const stale = await this.onStockChanged(data, receivedAt);
        if (stale) return { ignored: stale };
        break;
      }
      default:
        this.logger.debug(`Bỏ qua event chưa xử lý: ${eventType}`);
    }
    return 'PROCESSED';
  }

  private async onOrderEvent(data: Record<string, unknown>): Promise<void> {
    // Đối soát thanh toán (Pancake ghi nhận chuyển khoản → lật UNPAID→PAID) chạy TRƯỚC trạng thái: nhân viên
    // Pancake hay ghi nhận tiền và đổi trạng thái trong cùng một lần lưu, mà OrderStatusService chặn đơn trả
    // trước chưa PAID rời PENDING_PAYMENT/đi giao — chạy trạng thái trước thì đơn đã trả bị kẹt ở CONFIRMED
    // kèm dấu "đẩy tay" sai. Ngoại lệ huỷ/hoàn: giữ trạng thái trước để tiền về đơn đã huỷ vẫn đi đường cảnh
    // báo hoàn tiền thủ công, không bị lật PAID+CONFIRMED (kèm báo "đã xác nhận") rồi huỷ ngay sau đó.
    let paidNow: Order | null = null;
    try {
      if (isTerminalPancakeStatus(data)) {
        await this.onStatusUpdated(data);
        await this.onPaymentReconcile(data);
      } else {
        paidNow = await this.onPaymentReconcile(data, { deferGomdonPush: true });
        await this.onStatusUpdated(data);
      }
      // Đơn Pancake kèm thông tin vận chuyển → cập nhật luôn nếu có (field thật ở `partner`).
      if (data['partner'] || data['tracking_link'] || data['shipping_status'] || data['tracking_number']) {
        await this.onShippingUpdated(data);
      }
      await this.onTotalReconcile(data);
    } finally {
      // Đặt bưu tá thu gom SAU khi đã ghi trạng thái + vận đơn của cùng sự kiện: kho đã giao bằng hãng khác thì
      // job Gomdon thấy ngay và không tạo vận đơn thứ hai (GOMDON-3). Lần chạy lại sau lỗi không lật PAID nữa
      // nên vẫn phải xếp ở đây.
      if (paidNow) await this.orderStatus.enqueueGomdonAfterPaid(paidNow);
    }
  }

  /**
   * Nhân viên sửa đơn (thêm/bớt món, đổi giảm giá, phí ship) trên Pancake thì Tubu không hay: hoàn tiền, hoa hồng và đối
   * soát vẫn tính theo `order.total` cũ. Chỉ BÁO — không bao giờ sửa đơn Tubu theo số Pancake. Phần phụ: lỗi ở đây chỉ ghi log,
   * không được chặn việc ghi trạng thái/thanh toán/vận chuyển của cùng sự kiện.
   */
  private async onTotalReconcile(data: Record<string, unknown>): Promise<void> {
    try {
      await this.reconcileTotal(data);
    } catch (err) {
      this.logger.warn(`Không so được tổng tiền Pancake: ${safeErrorText(err)}`);
    }
  }

  private async reconcileTotal(data: Record<string, unknown>): Promise<void> {
    if (pancakeStatusSkipsTotalCheck(data)) return;
    const order = await this.findOrder(data);
    if (!order || isClosedOrder(order.status) || isMerchantFulfilledOrder(order)) return;
    if (!(await pancakeTotalCheckEnabled(this.systemConfig))) return;

    this.warnUnreadableMoney(order, unreadableTotalFields(data), data);
    // Đơn trả trước chưa báo được sang Pancake thì số phải thu chưa chốt: job thanh toán đang lo, không trừ phần đã chuyển và không ghi số vào lời nhắc.
    const dueKnown = order.pancakePaymentSynced || !isPrepaidMethod(order.paymentMethod);
    const compare = (total: number) => {
      const expected = { total, shippingFee: order.shippingFee, cod: order.pancakePaymentSynced ? 0 : total };
      const left = dueKnown ? { ...expected, cod: pancakeCodLeft(data, expected.cod) } : expected;
      return { expected, left, mismatch: pancakeMoneyMismatch(data, left, 'over') };
    };
    const own = totalMismatchPart(order.pancakeAttention);
    const settle = async () => {
      forgetMoneyAlerts(this.alerts, order.id);
      if (own) await removeAttentionReasonsByPrefix(this.prisma, order.id, [ATTENTION_TOTAL_MISMATCH]);
    };
    const whole = compare(order.total);
    const wholeOk = !whole.mismatch;
    const cod = pancakeCodAmount(data);
    // Khớp cả đơn mà không thu tiền khi giao (hoặc chưa chốt số phải thu) thì không thể thu dư: khỏi đọc dòng hàng.
    if (!own && wholeOk && !(dueKnown && cod)) return;
    // Đơn có dòng do đối tác tự giao chỉ gửi phần dòng kho Tubu lên Pancake: so với đúng phần đó.
    const part = await this.pancakePart(order);
    if (part === null) return;
    const { expected, left, mismatch } = compare(part);
    if (!mismatch) {
      if (cod === null && own && mismatchCitesCod(own)) return;
      if (pancakeMoneySettled(data, expected)) await settle();
      return;
    }

    let reason: string;
    if (wholeOk) {
      // Tổng trùng cả đơn, chỉ còn COD nói lên có thu dư phần món đối tác không.
      if (!dueKnown || cod === null || cod < left.cod) return;
      if (cod === left.cod) return settle();
      if (own?.includes(pancakeDueText(left.cod))) return;
      if (cod === whole.left.cod) {
        reason = pancakeWholeCodReason(cod, left.cod, order.pancakeOrderId);
        // Lời này có thể kết thúc bằng "giữ nguyên": nhân viên bấm "Đã xử lý" thì webhook sau không gắn lại.
        if (!own && moneyAlertSent(this.alerts, order.id, reason)) return;
      } else {
        // COD không phải tiền cả đơn cũng không phải phần kho Tubu giao: chỉ nêu số đang ghi, vì chưa biết kho giao đủ món hay thiếu món đối tác.
        reason = pancakeMoneyMismatchReason({ pancakeTotal: null, diff: 0, pancakeCod: cod }, { ...left, cod: null }, order.pancakeOrderId);
      }
    } else {
      reason = pancakeMoneyMismatchReason(mismatch, { ...left, cod: dueKnown ? left.cod : null }, order.pancakeOrderId);
    }
    if (underpaidAlreadyTellsDue(order.pancakeAttention, mismatch, expected.cod, left.cod)) {
      // Lời lệch tiền còn trong ô là số trước khi khách chuyển thêm: để lại thì ô có hai số phải thu khác nhau.
      if (own) await removeAttentionReasonsByPrefix(this.prisma, order.id, [ATTENTION_TOTAL_MISMATCH]);
      return;
    }
    if (await this.flagAttention(order, reason, ATTENTION_TOTAL_MISMATCH)) firstMoneyAlert(this.alerts, order.id, reason);
  }

  private async dropUnknownExternal(pancakeOrderId: string): Promise<void> {
    try {
      await this.prisma.externalOrder.deleteMany({ where: { pancakeOrderId, source: { in: ['UNKNOWN', 'CHAT'] }, claim: { is: null } } });
    } catch (err) {
      this.logger.warn(`Không dọn được dòng đơn ngoài (chưa có claim) của đơn Pancake #${pancakeOrderId}: ${safeErrorText(err)}`);
    }
  }

  private async captureEnabled(): Promise<boolean> {
    if (!this.systemConfig) return DEFAULT_EXTERNAL_CAPTURE_ENABLED;
    try {
      return (await this.systemConfig.get<boolean>(EXTERNAL_CAPTURE_ENABLED_KEY, DEFAULT_EXTERNAL_CAPTURE_ENABLED)) !== false;
    } catch {
      return DEFAULT_EXTERNAL_CAPTURE_ENABLED;
    }
  }

  private async orderSourceMap(): Promise<OrderSourceMap> {
    if (!this.systemConfig) return DEFAULT_ORDER_SOURCE_MAP;
    try {
      return resolveOrderSourceMap(await this.systemConfig.get<unknown>(ORDER_SOURCE_MAP_KEY, DEFAULT_ORDER_SOURCE_MAP));
    } catch {
      return DEFAULT_ORDER_SOURCE_MAP;
    }
  }

  /** Ô tiền có mặt mà không đọc được làm đơn bị bỏ qua so tổng / không được tính đã trả: không im lặng, ghi lại để đối soát. */
  private warnUnreadableMoney(order: Pick<Order, 'code'>, fields: string[], data: Record<string, unknown>): void {
    for (const f of fields) {
      this.logger.warn(`Đơn ${order.code}: ô tiền Pancake ${f} không đọc được (${JSON.stringify(data[f])?.slice(0, 60)}) — bỏ qua ô này.`);
    }
  }

  /** Tiền phần đơn kho Tubu giao qua Pancake (cả đơn khi mọi dòng đều qua Pancake); null khi không dựng lại được. */
  private async pancakePart(order: Pick<Order, 'id' | 'discount' | 'shippingFee' | 'total'>): Promise<number | null> {
    const items = await this.prisma.orderItem.findMany({ where: { orderId: order.id }, select: { variationId: true, unitPrice: true, quantity: true } });
    const ids = items.map((i) => i.variationId);
    if (ids.length === 0) return order.total;
    const variations = await this.prisma.variation.findMany({
      where: { id: { in: ids } },
      select: { id: true, pancakeId: true, product: { select: { fulfilment: true } } },
    });
    const byId = new Map(variations.map((v) => [v.id, v]));
    if (ids.some((id) => !byId.has(id))) return null;
    const lines = items.filter((i) => {
      const v = byId.get(i.variationId)!;
      return isPancakeFulfilledLine({ pancakeId: v.pancakeId, fulfilment: v.product?.fulfilment ?? null });
    });
    // Không dòng nào qua Pancake mà vẫn có đơn trên đó: mã hàng đã đổi sau khi đẩy, không dựng lại được phần đã gửi.
    return lines.length === 0 ? null : pancakePartDue({ ...order, items }, lines).amountDue;
  }

  /**
   * Khớp đơn Pancake → đơn Tubu. `id` của đơn Pancake là khoá chính xác (đơn Tubu lưu pancakeOrderId khi đẩy).
   * Mã đơn trong extension/note chỉ là khoá phụ: nhân viên tạo đơn trùng/đơn bù/đổi hàng trên Pancake mang cùng
   * mã TUBU, hoặc push retry sinh đơn trùng cùng external_order_id. Đơn Tubu đã gắn đơn Pancake KHÁC thì sự kiện
   * đó là của đơn lạ (`foreign`) — không được đổi trạng thái/hoàn tiền đơn thật.
   */
  private async resolveOrder(
    data: Record<string, unknown>,
  ): Promise<{ order: Order | null; foreign?: Order; pancakeId: string | null }> {
    const pancakeId = pancakeEventId(data);
    if (pancakeId) {
      const byId = await this.prisma.order.findFirst({ where: { pancakeOrderId: pancakeId, ...INCLUDE_DELETED } });
      if (byId) return { order: byId, pancakeId };
    }
    const code = this.extractOrderCode(data);
    if (!code) return { order: null, pancakeId };
    const byCode = await this.prisma.order.findFirst({ where: { code, ...INCLUDE_DELETED } });
    if (!byCode) return { order: null, pancakeId };
    if (pancakeId && byCode.pancakeOrderId && byCode.pancakeOrderId !== pancakeId) {
      return { order: null, foreign: byCode, pancakeId };
    }
    return { order: byCode, pancakeId };
  }

  private async findOrder(data: Record<string, unknown>): Promise<Order | null> {
    return (await this.resolveOrder(data)).order;
  }

  private extractOrderCode(data: Record<string, unknown>): string | null {
    return pancakeEventOrderCode(data);
  }

  /**
   * Hàng đợi "Cần xử lý Pancake": ghi lý do lên đơn + báo ADMIN in-app. Cùng lý do đang chờ thì không ghi/báo
   * lại (Pancake gửi lại webhook mỗi lần đơn đổi). Best-effort về báo động; lỗi ghi DB ném tiếp để retry.
   */
  /** Trả true khi vừa gắn (lời nhắc khác lời đang gắn); cùng lời thì không báo lại. */
  private async flagAttention(
    order: Pick<Order, 'id' | 'code'>,
    reason: string,
    onlyReplacingPrefix?: string,
    onlyOpenOrder = false,
  ): Promise<boolean> {
    const written = await writePancakeAttention(this.prisma, order.id, reason, onlyReplacingPrefix, onlyOpenOrder);
    if (!written) return false;
    this.logger.warn(`Đơn ${order.code} cần xử lý (Pancake): ${written}`);
    await this.alerts.alert(order.code, reason, PANCAKE_ALERT_TEMPLATE);
    return true;
  }

  private async flagForeignPancakeOrder(order: Order, pancakeId: string | null): Promise<void> {
    await this.flagAttention(
      order,
      `Pancake gửi cập nhật của đơn Pancake #${pancakeId ?? '?'} mang mã ${order.code}, nhưng đơn này đã gắn đơn Pancake #${order.pancakeOrderId}. Đã BỎ QUA cập nhật đó (không đổi trạng thái, không hoàn tiền). Kiểm tra đơn trùng/đơn bù trên Pancake.`,
    );
  }

  /** Trả lý do ghi lên sự kiện IGNORED. */
  private async flagMerchantOrderOnPancake(order: Order, pancakeId: string | null): Promise<string> {
    await this.flagAttention(
      order,
      `Pancake gửi cập nhật của đơn Pancake #${pancakeId ?? '?'} mang mã ${order.code}, nhưng ${order.code} là đơn gian hàng đối tác tự giao ` +
        '(không có trên Pancake). Đã BỎ QUA cập nhật đó (không đổi trạng thái, không cộng điểm, không hoàn tiền). Kiểm tra đơn tạo tay/đơn bù ' +
        'trên Pancake đang ghi nhầm mã này.',
    );
    return `Mã ${order.code} là đơn gian hàng đối tác tự giao (không có trên Pancake) — bỏ qua cập nhật của đơn Pancake #${pancakeId ?? '?'}.`;
  }

  private async onStatusUpdated(data: Record<string, unknown>): Promise<void> {
    const order = await this.findOrder(data);
    if (!order) return;
    const action = resolvePancakeStatus(data['status'] ?? data['status_name']);
    if (!action) return;
    if (action.kind === 'attention') {
      // Sự kiện tới trễ sau khi đơn đã huỷ/trả: việc "đang hoàn"/"bị xoá" đã có kết cục, ghim thêm là banner cũ vĩnh viễn.
      if (!isClosedOrder(order.status)) await this.flagAttention(order, action.reason, undefined, true);
      return;
    }
    if (action.kind === 'partialReturned') {
      // Cùng lẽ với nhánh attention: 15 tới trễ sau khi đơn đã huỷ/trả (tiền đã hoàn theo luồng đó) mà ghim "hoàn tay" thì nhân viên hoàn lần hai.
      if (!isClosedOrder(order.status)) await this.onPartialReturned(order, action.reason);
      return;
    }
    // "Đã hoàn" tới đơn đã huỷ/trả: không còn gì để lật, nhưng đây có thể là lần BullMQ gửi lại sau khi lần đầu lật xong mà đảo
    // điểm/hoa hồng lỗi. Gọi lại setStatus cùng trạng thái để chạy lại hai việc idempotent đó; còn lỗi thì ném tiếp để thử lại.
    if (action.kind === 'returned' && isClosedOrder(order.status)) {
      await this.orderStatus.setStatus(order.id, order.status as OrderStatus, { actorType: 'PANCAKE' });
      return;
    }
    const target = this.targetStatus(order, action);
    if (!target) return;
    if (action.kind === 'returned' && target.status === 'RETURNED' && (await this.blockedByPartialReturn(order))) return;
    const returned = action.kind === 'returned';

    // Hai nguồn trạng thái giao hàng không được cãi nhau: đơn có vận đơn Gomdon sống thì mốc đang giao/đã giao
    // chỉ theo Gomdon (DELIVERED cộng điểm, khoá hoa hồng — kho bấm "hoàn thành" hàng loạt trên Pancake không
    // được chốt hộ). Huỷ/hoàn/thanh toán từ Pancake vẫn nhận.
    if ((target.status === 'SHIPPING' || target.status === 'DELIVERED') && gomdonOwnsShipping(order)) {
      if (target.status === 'DELIVERED' && order.status !== 'DELIVERED') {
        await this.flagAttention(
          order,
          'Pancake báo đã giao nhưng vận đơn Gomdon (thu gom tái chế) chưa báo giao thành công — không tự chốt "Đã giao". Kiểm tra với hãng vận chuyển.',
        );
      }
      return;
    }

    // Ủy quyền cho OrderStatusService — nguồn ghi status DUY NHẤT, dùng chung với admin/
    // merchant. Tự guard no-op (status===order.status), atomic race (updateMany), VÀ side-
    // effect đầy đủ (credit/reverse điểm+hoa hồng, restock+refund khi CANCELLED/RETURNED).
    // Queue KHÔNG đảm bảo thứ tự per-order (BullMQ retry/backoff) — assertTransition của
    // OrderStatusService tự chặn DELIVERED sau khi đã ở CANCELLED/RETURNED (trạng thái cuối).
    // CHỈ nuốt lỗi transition không hợp lệ; lỗi khác (DB down, loyalty/affiliate throw thật) phải NÉM TIẾP
    // để process() đánh dấu FAILED + BullMQ retry — nuốt hết ở đây sẽ mất event vĩnh viễn.
    await this.setStatusFromPancake(order, target.status, target.note, returned);
  }

  /** "Đã hoàn" (hàng về kho): đơn chưa giao → huỷ (hoàn tiền, hoàn kho, đảo điểm); đã giao → trả hàng. */
  private targetStatus(order: Order, action: Extract<PancakeStatusAction, { kind: 'status' | 'returned' }>): { status: OrderStatus; note?: string } | null {
    if (action.kind === 'status') return { status: action.status };
    if (order.status === 'CANCELLED' || order.status === 'RETURNED') return null;
    return order.status === 'DELIVERED'
      ? { status: 'RETURNED', note: 'Pancake: hàng đã hoàn về kho' }
      : { status: 'CANCELLED', note: 'Pancake: giao không thành, hàng đã hoàn về kho' };
  }

  /**
   * Pancake "Đã hoàn" (5) nghĩa là cả đơn về kho. Đơn đã duyệt trả một phần (hoặc đang có yêu cầu trả chờ duyệt) mà nhận
   * 5 thì thường là kho làm phiếu trả sai loại — tự lật RETURNED sẽ hoàn tiền và cộng kho cả món khách vẫn giữ. Đưa vào
   * hàng cần xử lý thay vì tự đổi.
   */
  private async blockedByPartialReturn(order: Order): Promise<boolean> {
    const open = await this.prisma.returnRequest.findFirst({
      where: { orderId: order.id, OR: [{ status: 'APPROVED', fullReturn: false }, { status: 'REQUESTED' }] },
      select: { status: true },
    });
    if (!open) return false;
    await this.flagAttention(
      order,
      open.status === 'REQUESTED'
        ? 'Pancake báo "Đã hoàn" (cả đơn) trong khi khách đang có yêu cầu đổi/trả chờ duyệt — hệ thống KHÔNG tự hoàn tiền. Duyệt yêu cầu trả trên Tubu trước; trả một phần thì dùng "Hoàn một phần" trên Pancake.'
        : 'Pancake báo "Đã hoàn" (cả đơn) cho đơn đã duyệt trả một phần — hệ thống KHÔNG tự hoàn phần còn lại. Kiểm tra phiếu trả trên Pancake (trả một phần phải dùng "Hoàn một phần"); nếu khách thật sự trả nốt, duyệt yêu cầu trả các món còn lại trên Tubu.',
    );
    return true;
  }

  /**
   * Pancake "Hoàn một phần" (15). Quy trình chuẩn: admin duyệt trả một phần trên Tubu (tiền đã hoàn ngay lúc duyệt) →
   * hệ thống nhắc tạo phiếu "Hoàn một phần" trên Pancake → kho làm → Pancake báo 15. Lúc này KHÔNG được bảo hoàn tay
   * (hoàn hai lần); chỉ ghi nhận và giữ nhắc "Đã nhận hàng về" (cộng kho) tới khi bấm. Lời "hoàn tay" chỉ dùng khi Tubu
   * không có yêu cầu trả nào.
   */
  private async onPartialReturned(order: Order, manualReason: string): Promise<void> {
    const requests = await this.prisma.returnRequest.findMany({
      where: { orderId: order.id, status: { in: ['APPROVED', 'REQUESTED'] } },
      select: { id: true, status: true, receivedAt: true },
    });
    const approved = requests.filter((r) => r.status === 'APPROVED');
    if (approved.length === 0) {
      if (requests.length > 0) {
        await this.flagAttention(
          order,
          `${PANCAKE_PARTIAL_RETURN_PREFIX} trong khi khách đang có yêu cầu đổi/trả chờ duyệt — duyệt yêu cầu trả trên Tubu (hệ thống tự hoàn tiền/điểm), KHÔNG hoàn tay.`,
          undefined,
          true,
        );
        return;
      }
      await this.flagManualPartialReturn(order, manualReason);
      return;
    }
    // Khoá dòng đơn rồi mới đếm lại ở câu lệnh sau (snapshot mới): danh sách đọc ở trên có thể cũ hơn lần admin vừa bấm "Đã nhận hàng về".
    // receive() cũng khoá dòng đơn trước khi commit, nên hoặc lần đếm này thấy đã nhận và gỡ luôn nhắc lúc duyệt, hoặc nhắc được ghi trước
    // và câu gỡ nhắc chạy sau commit của receive() thấy nó.
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${order.id} FOR UPDATE`;
      const waiting = await tx.returnRequest.count({ where: { orderId: order.id, status: 'APPROVED', receivedAt: null } });
      if (waiting === 0) {
        // Theo dòng, không theo ô: ô đã nối nhiều lý do thì các lời nhắc này không còn ở đầu ô.
        await removeAttentionReasonsByPrefix(tx, order.id, [...ATTENTION_RETURN_APPROVED, ATTENTION_PARTIAL_RETURN_ACK]);
        return;
      }
      const reason = `${ATTENTION_PARTIAL_RETURN_ACK}, KHÔNG hoàn tay. Khi hàng về kho, bấm "Đã nhận hàng về" ở yêu cầu trả (${waiting} yêu cầu) để ghi nhận, rồi kiểm tồn trên Pancake đã cộng lại hàng trả chưa; chỉ nhập kho trên Pancake nếu phiếu hoàn không tự cộng. Tồn kho Tubu lấy theo Pancake.`;
      await writePancakeAttention(tx, order.id, reason);
    });
    const note = `${ATTENTION_PARTIAL_RETURN_ACK} (Pancake #${order.pancakeOrderId ?? '?'})`;
    const logged = await this.prisma.orderStatusHistory.findFirst({ where: { orderId: order.id, actorType: 'PANCAKE', note }, select: { id: true } });
    if (!logged) {
      await this.prisma.orderStatusHistory.create({
        data: { orderId: order.id, fromStatus: order.status, toStatus: order.status, actorType: 'PANCAKE', note },
      });
    }
  }

  /**
   * 15 khi Tubu không có yêu cầu trả: nhân viên được bảo hoàn tay, nên ngoài lời trong ô còn ghi một dòng lịch sử đơn làm dấu bền (ô có thể
   * bị bấm "Đã xử lý" xoá). Dấu và lời ghi cùng tx dưới khoá dòng đơn, kèm kiểm đơn còn mở: lần "Đã hoàn" (5) lật đơn sau đó đọc dấu trong
   * chính tx lật nên không bỏ lỡ một lần 15 vừa commit, và 15 tới sau khi đơn đã đóng thì không để lại dấu nào.
   */
  private async flagManualPartialReturn(order: Order, reason: string): Promise<void> {
    const note = `${PANCAKE_PARTIAL_RETURN_MANUAL_NOTE} (Pancake #${order.pancakeOrderId ?? '?'})`;
    const written = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${order.id} FOR UPDATE`;
      const now = await tx.order.findUnique({ where: { id: order.id }, select: { status: true } });
      if (!now || isClosedOrder(now.status)) return null;
      const logged = await tx.orderStatusHistory.findFirst({ where: { orderId: order.id, actorType: 'PANCAKE', note }, select: { id: true } });
      if (!logged) {
        await tx.orderStatusHistory.create({ data: { orderId: order.id, fromStatus: now.status, toStatus: now.status, actorType: 'PANCAKE', note } });
      }
      return writePancakeAttention(tx, order.id, reason, undefined, true);
    });
    if (!written) return;
    this.logger.warn(`Đơn ${order.code} cần xử lý (Pancake): ${written}`);
    await this.alerts.alert(order.code, reason, PANCAKE_ALERT_TEMPLATE);
  }

  /** `returnedToSender`: Pancake "Đã hoàn" — hàng đã về kho, được huỷ/hoàn tiền dù đơn đã bàn giao vận chuyển (D1). */
  private async setStatusFromPancake(order: Order, status: OrderStatus, note?: string, returnedToSender = false): Promise<void> {
    // COD không có "PAID" thật: DELIVERED có thể là kho bấm "Đã nhận" hàng loạt/nhầm, nên "Đã hoàn" không chứng minh khách đã trả tiền.
    const withholdCodRefund = returnedToSender && status === 'RETURNED' && order.paymentMethod === 'COD' && order.paymentStatus !== 'PAID';
    const outcome: SetStatusOutcome = { flipped: false, heldReasons: [] };
    try {
      const after = await this.orderStatus.setStatus(order.id, status, {
        actorType: 'PANCAKE',
        note,
        returnedToSender,
        outcome,
        ...(withholdCodRefund ? { withholdCodRefund } : {}),
        // Đơn (đã giao hay chưa) nhận 5 sau một lần 15 không có yêu cầu trả: tiền chờ Kế toán, kể cả đơn trả trước (xem SetStatusOpts).
        ...(returnedToSender ? { holdMoneyAfterManualPartialReturn: true } : {}),
      });
      // Dòng "Cần xử lý" và khoản chờ Kế toán đối soát đã ghi cùng tx lật trạng thái; ở đây chỉ báo ADMIN, và chỉ bên thắng lần lật.
      await this.alertHeldReturn(order, outcome);
      // Hàng đã về và đơn đã huỷ/trả: việc "ĐANG HOÀN" trong hàng đợi đã tự xong.
      if (order.status !== status && after.status === status && (status === 'CANCELLED' || status === 'RETURNED')) {
        await clearPancakeAttention(this.prisma, order.id, PANCAKE_RETURNING_PREFIX);
      }
    } catch (err) {
      if (!(err instanceof InvalidOrderTransitionError)) {
        // setStatus ném sau cùng khi đảo điểm/hoa hồng lỗi, lúc đơn đã RETURNED và khoản chờ đối soát đã ghi. Lần BullMQ thử lại không
        // còn là lần lật (không tới đoạn báo ADMIN ở trên) nên báo ngay ở đây.
        await this.alertHeldReturn(order, outcome);
        throw err;
      }
      if (err instanceof CancelAfterHandoverError) {
        // D1: sau bàn giao chỉ còn luồng hoàn/trả — lệnh huỷ từ Pancake là việc cho người, không phải lệnh hoàn tiền.
        await this.flagAttention(
          order,
          `${ATTENTION_CANCEL_AFTER_HANDOVER} (${err.handover.detail}) — KHÔNG tự huỷ/hoàn tiền. Kiểm tra với kho/hãng ` +
            'vận chuyển: chặn giao và chờ Pancake báo "Đã hoàn" (đơn tự huỷ, hoàn tiền), hoặc khách đã nhận thì xử lý ở Đổi/Trả.',
        );
        return;
      }
      if (blockedNeedsAttention(err)) {
        await this.flagAttention(
          order,
          err instanceof UnpaidPrepaidTransitionError
            ? `Pancake báo "${STATUS_LABEL[status]}" nhưng đơn trả trước (${order.paymentMethod}) chưa ghi nhận thanh toán — kiểm tra tiền trước khi đẩy tiếp.`
            : `Pancake báo "${STATUS_LABEL[status]}" nhưng đơn đang "${STATUS_LABEL[err.from]}" — hệ thống không tự đổi được, cần kiểm tra và xử lý tay.`,
        );
        return;
      }
      this.logger.warn(`Bỏ qua webhook status=${status} cho đơn ${order.code}: ${err.message}`);
    }
  }

  /** Báo ADMIN khoản chờ Kế toán mà CHÍNH lần lật vừa rồi đã ghi (bên thua race không báo lần nữa); lỗi báo không được che lỗi gốc của người gọi. */
  private async alertHeldReturn(order: Order, outcome: SetStatusOutcome): Promise<void> {
    if (!outcome.flipped || outcome.heldReasons.length === 0) return;
    // Dòng "hoàn tay" nói đủ việc cho Kế toán nên một tin là đủ; chỉ COD thuần thì tin COD.
    const reason = outcome.heldReasons.find((r) => ATTENTION_PARTIAL_RETURN_HELD_REASONS.includes(r)) ?? outcome.heldReasons[0]!;
    // Đã báo một lần: nếu bước sau lỗi và catch ở người gọi báo lại thì không gửi trùng.
    outcome.heldReasons = [];
    try {
      await this.alerts.alert(order.code, reason, PANCAKE_ALERT_TEMPLATE);
    } catch (alertErr) {
      this.logger.error(`Không báo được ADMIN khoản chờ Kế toán đối soát của đơn ${order.code}: ${safeErrorText(alertErr)}`);
    }
  }

  /**
   * Đối soát thanh toán chuyển khoản: chỉ lật đơn BANK_TRANSFER còn UNPAID → PAID (idempotent). Dùng chung
   * OrderStatusService.markPaid với nút "Đã nhận tiền" của admin: guard nguyên tử, ghi lịch sử trạng thái
   * (ai/lúc nào xác nhận tiền) và event order_paid cùng transaction, đặt vận đơn thu gom đang chờ tiền, báo khách.
   * Đơn đã huỷ/trả: mọi khoản Pancake báo đã nhận (kể cả chuyển thiếu) thành yêu cầu hoàn, tính theo phần tăng thêm.
   * Đơn còn sống mà chuyển thiếu: vào hàng cần xử lý và báo khách số còn thiếu.
   */
  /** Trả đơn vừa lật PAID (null nếu không lật) — để người gọi đặt bưu tá thu gom khi đã `deferGomdonPush`. */
  private async onPaymentReconcile(data: Record<string, unknown>, opts: { deferGomdonPush?: boolean } = {}): Promise<Order | null> {
    const order = await this.findOrder(data);
    if (!order) return null;
    // Đơn khách đã đổi từ chuyển khoản sang COD vẫn nhận đối soát: tiền khách lỡ chuyển (QR cũ, chuyển trước khi đổi mà ngân hàng báo muộn) đưa đơn
    // về lại chuyển khoản đã trả (markPaid) để kho không thu COD lần nữa, hay thành khoản hoàn khi đơn đã huỷ. Chỉ khi hàng chưa rời kho: sau bàn
    // giao không tự lật, chỉ báo người xử lý phần đúng là chuyển khoản (codSwitchedTransferAfterHandover tách tiền thu hộ COD của hãng ra).
    let codSwitched = false;
    if (order.paymentMethod === 'COD') {
      const transferred = pancakePaidAmount(data);
      if (!(transferred > 0 || isPancakeOrderPaid(data, order.total)) || !(await switchedFromTransfer(this.prisma, order))) return null;
      if (!beforeHandover(order)) {
        const transfer = codSwitchedTransferAfterHandover(data, order.total, order.status);
        if (transfer) await this.flagCodSwitchedPaidAfterHandover(order, transfer.amount);
        return null;
      }
      codSwitched = true;
    }
    if (order.paymentMethod !== 'BANK_TRANSFER' && !codSwitched) return null;
    this.warnUnreadableMoney(order, unreadablePaidFields(data), data);
    // Đơn chưa gắn đơn Pancake nào mà khớp được chỉ nhờ mã trong note: ai tạo đơn trên Pancake mang đúng dòng mã đó (hay nhân viên sửa
    // ghi chú) cũng khớp. Cờ is_paid của đơn như vậy chưa đủ để lật PAID, ghi khoản hoàn hay tính trả vượt: chốt ở đây, trước mọi nhánh tiền.
    // Đơn đã gắn id khác với id trong webhook không tới được đây (resolveOrder trả `foreign`, bỏ qua và báo ở nhánh khác). Webhook không có id
    // thì khớp được chỉ nhờ mã trong note, cũng chưa chứng minh được đơn Pancake là đơn Tubu đã đẩy.
    if (!order.pancakeOrderId || pancakeEventId(data) !== order.pancakeOrderId) return this.onUnattachedPayment(order, data);
    if (order.paymentStatus === 'PAID' || order.paymentStatus === 'REFUNDED') {
      // Đơn đã nhận đủ: Pancake báo vượt tổng đơn có thể là khách chuyển dư (chuyển hai lần) — R3-MONEY-1.
      await this.recordOverpayment(order, pancakePaidAmountAfterPaid(data));
      return null;
    }
    if (order.paymentStatus !== 'UNPAID') return null;
    // Đơn đại lý ghi công nợ: tiền đi qua sổ công nợ. Tubu tự ghi transfer_money = tổng đơn lên Pancake (có thể phản ánh lại
    // thành `prepaid`), nên "Pancake báo đã trả đủ" không phải khách vừa chuyển tiền — lật PAID/ghi tiền về muộn ở đây là
    // trả đại lý hai lần (công nợ + Ví) khi đơn bị huỷ.
    if (await hasDealerCreditDebit(this.prisma, order)) return null;
    const flaggedPaid = isPancakeOrderPaid(data, order.total);
    const reported = pancakePaidAmount(data) || (flaggedPaid ? order.total : 0);
    if (order.status === 'CANCELLED' || order.status === 'RETURNED') {
      await this.recordLatePancakePayment(order, reported);
      return null;
    }
    if (!flaggedPaid) {
      if (reported > 0) await (codSwitched ? this.flagCodSwitchedPartial(order, reported) : this.flagUnderpaid(order, reported));
      return null;
    }

    const { outcome, order: current } = await this.orderStatus.markPaid(order.id, {
      actorType: 'PANCAKE',
      note: 'Pancake ghi nhận chuyển khoản',
      deferGomdonPush: opts.deferGomdonPush,
    });
    // Vừa lật PAID bằng chính webhook này thì Tubu chưa ghi gì lên Pancake: hai ô đều là tiền nhân viên ghi nhận.
    if (outcome === 'PAID') await this.recordOverpayment(current ?? order, pancakePaidAmount(data));
    if (outcome === 'ALREADY_PAID') await this.recordOverpayment(current ?? order, pancakePaidAmountAfterPaid(data));
    if (outcome === 'PAID') {
      this.logger.log(`Pancake xác nhận thanh toán đơn ${order.code} → PAID`);
      return current;
    } else if (outcome === 'CLOSED') {
      // Tiền về sau khi đơn đã huỷ/trả: không "hồi sinh" đơn — tạo yêu cầu hoàn tiền, khách chọn Ví hay ngân hàng.
      await this.recordLatePancakePayment(current ?? order, reported);
    }
    return null;
  }

  private async onUnattachedPayment(order: Order, data: Record<string, unknown>): Promise<null> {
    if (order.paymentStatus !== 'UNPAID') return null;
    if (await hasDealerCreditDebit(this.prisma, order)) return null;
    const flaggedPaid = isPancakeOrderPaid(data, order.total);
    const reported = pancakePaidAmount(data) || (flaggedPaid ? order.total : 0);
    if (!flaggedPaid && !(reported > 0)) return null;
    // Không tạo dòng hoàn hay báo khách ở đây, kể cả đơn đã huỷ/trả: dòng hoàn PENDING cho khách chọn nhận về Ví là tiền ra ngay, mà chưa ai
    // chứng minh có khoản chuyển khoản thật. Kế toán đối chiếu sao kê rồi ghi tiền về muộn qua đường admin.
    await this.holdUnattachedPayment(order, data, reported);
    return null;
  }

  /**
   * Giữ khoản "đã thanh toán" của đơn chưa gắn Pancake chờ đối chiếu sao kê: đặt/đẩy mốc cờ riêng orders.paymentUnlinkedAt (không ghi ô
   * pancakeAttention: ô chữ bị nhiều đường ghi đè/xoá cả ô và KHO gỡ được, còn cờ này chỉ Kế toán hoặc ADMIN gỡ), ghi dòng lịch sử đơn làm
   * dấu và báo ADMIN. Đơn vẫn nhận phần vận chuyển/trạng thái của cùng sự kiện; chỉ phần tiền chờ đối chiếu.
   */
  private async holdUnattachedPayment(order: Order, data: Record<string, unknown>, reported: number): Promise<void> {
    const pancakeRef = pancakeEventId(data) ?? '?';
    // Chữ này là khoá chống trùng nên giống nhau cho đơn mở và đơn đóng: trạng thái đơn đổi giữa hai webhook không làm ghi đôi.
    const note = `${UNLINKED_HISTORY_PREFIX}${pancakeRef}) nhưng đơn Tubu chưa gắn đúng đơn Pancake: chờ đối chiếu sao kê`;
    // Chỉ xử lý LẦN ĐẦU cho mỗi cặp (đơn, đơn Pancake): dòng lịch sử là dấu, nên người đã đối chiếu/đóng cờ cho #A rồi thì webhook sau của #A không
    // đặt lại cờ, còn #B khác vẫn được ghim. Cờ gộp mọi khoản chưa đối chiếu của đơn: mỗi cặp mới đẩy mốc lên mới nhất (nút "Đã đối chiếu" CAS theo mốc người bấm đã thấy nên không đóng luôn khoản mới), và chỉ đặt khi đơn còn UNPAID để không đua với nút "Đã nhận tiền".
    // Khoá dòng đơn trước khi tìm dấu: hai worker cùng cặp (đơn, đơn Pancake) không còn cùng thấy "chưa ghi" rồi ghi đôi và báo đôi.
    // Trạng thái đọc lại SAU khoá: bản `order` của nơi gọi có thể cũ hơn lần huỷ/trả vừa commit, mà trạng thái quyết định lời báo và dòng lịch sử.
    const written = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${order.id} FOR NO KEY UPDATE`;
      const locked = await tx.order.findUnique({ where: { id: order.id }, select: { status: true, paymentStatus: true, paymentUnlinkedAt: true, paymentUnlinkedFirstAt: true } });
      // Đơn đã PAID (nút "Đã nhận tiền" commit trước khoá): không còn gì chờ đối chiếu, không đặt cờ, không ghi dấu, không báo.
      if (!locked || locked.paymentStatus !== 'UNPAID') return null;
      const logged = await tx.orderStatusHistory.findFirst({ where: { orderId: order.id, actorType: 'PANCAKE', note }, select: { id: true } });
      if (logged) return null;
      // Mốc là phiên bản CAS của "Đã đối chiếu": tăng NGẶT (dưới khoá dòng đơn) để hai cặp trong cùng một mili giây vẫn cho hai mốc khác nhau.
      const now = new Date();
      const stamp = locked.paymentUnlinkedAt && locked.paymentUnlinkedAt.getTime() >= now.getTime() ? new Date(locked.paymentUnlinkedAt.getTime() + 1) : now;
      await tx.order.updateMany({
        where: { id: order.id, paymentStatus: 'UNPAID' },
        data: { paymentUnlinkedAt: stamp, paymentUnlinkedFirstAt: locked.paymentUnlinkedFirstAt ?? stamp },
      });
      await tx.orderStatusHistory.create({
        // createdAt = đúng mốc cờ: web liệt kê các khoản của đợt hiện tại bằng createdAt >= paymentUnlinkedFirstAt.
        data: { orderId: order.id, fromStatus: locked.status, toStatus: locked.status, actorType: 'PANCAKE', note, createdAt: stamp },
      });
      return { closed: isClosedOrder(locked.status) };
    });
    if (!written) return;
    const { closed } = written;
    const amount = reported > 0 ? `${formatVnd(reported)}/${formatVnd(order.total)}` : formatVnd(order.total);
    const next = closed
      ? 'Đơn đã huỷ/trả nên không có nút "Đã nhận tiền" và hệ thống KHÔNG tạo khoản hoàn: quản trị viên đối chiếu sao kê; khách đã chuyển thì ghi tiền về muộn của đơn (hệ thống tạo khoản hoàn), rồi bấm "Đã đối chiếu".'
      : 'Kế toán đối chiếu sao kê rồi bấm "Đã nhận tiền" nếu khách đã chuyển.';
    const reason =
      `Chờ đối chiếu: đơn Pancake #${pancakeRef} mang mã ${order.code} báo đã thanh toán (${amount}), nhưng đơn Tubu chưa gắn đúng đơn Pancake nên hệ thống KHÔNG tự xác nhận đã nhận tiền. ` +
      `${next} Kiểm tra đơn Pancake này có phải đơn do Tubu đẩy không.`;
    this.logger.warn(`Đơn ${order.code}: ${reason}`);
    // Tin in-app ngắn: đơn này không ghi pancakeAttention nên không nằm ở hàng "Cần xử lý Pancake"; cách xử lý đủ ở thẻ của tab Hôm nay.
    const short = closed
      ? `Pancake #${pancakeRef} báo đã trả ${amount} cho đơn đã huỷ/trả, KHÔNG tạo khoản hoàn`
      : `Pancake #${pancakeRef} báo đã trả ${amount} nhưng chưa gắn đúng đơn, KHÔNG tự xác nhận`;
    await this.alerts.alert(order.code, short, PANCAKE_ALERT_TEMPLATE, undefined, OPS_WHERE.paymentUnlinked);
  }

  private async recordLatePancakePayment(order: Order, reported: number): Promise<void> {
    await recordCumulativeLatePayment(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      order,
      { reportedTotal: reported, source: 'PANCAKE' },
    );
  }

  private async recordOverpayment(order: Order, reported: number): Promise<void> {
    if (!(reported > order.total)) return;
    await recordCumulativeOverpayment(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      order,
      { reportedTotal: reported, source: 'PANCAKE' },
    );
  }

  /**
   * Đơn đã đổi sang COD mà Pancake ghi nhận một phần chuyển khoản: không mời khách "chuyển thêm" (đơn đang thu COD), chỉ ghi số đã nhận và đưa vào
   * hàng cần xử lý để trừ khi thu COD hoặc hoàn lại. Huỷ đơn thì khoản này thành yêu cầu hoàn như mọi đơn khác.
   */
  /**
   * Đơn đã đổi sang COD, hàng đã rời kho, rồi Pancake báo phần chuyển khoản `amount` (0 = chỉ có cờ "đã thanh toán", không kèm số): không tự lật vì hãng
   * có thể vẫn thu COD; vào "Cần xử lý" để kho sửa thu hộ hay Kế toán hoàn. Mỗi số tiền chỉ nhắc một lần, kể cả khi ô nhắc đã bị bấm "Đã xử lý": dấu nằm
   * trong lịch sử đơn, ghi dưới khoá dòng đơn để hai worker của cùng webhook không nhắc đôi.
   */
  private async flagCodSwitchedPaidAfterHandover(order: Order, amount: number): Promise<void> {
    const note = `${PANCAKE_COD_SWITCH_PAID_NOTE} (${amount > 0 ? formatVnd(amount) : 'chỉ có cờ đã thanh toán'})`;
    const reason =
      amount > 0
        ? `${ATTENTION_COD_SWITCH_PAID_AFTER_HANDOVER}: Pancake ghi nhận ${amount.toLocaleString('vi-VN')}đ chuyển khoản. Kiểm tra để khách không trả hai lần.`
        : `${ATTENTION_COD_SWITCH_PAID_AFTER_HANDOVER}: Pancake báo đơn đã thanh toán (không kèm số tiền) khi hàng còn trên đường giao. ` +
          'Đối chiếu sao kê; khách đã chuyển khoản thì báo hãng sửa thu hộ về 0đ để khách không trả hai lần.';
    const written = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${order.id} FOR UPDATE`;
      const now = await tx.order.findUnique({ where: { id: order.id }, select: { status: true } });
      if (!now) return null;
      const logged = await tx.orderStatusHistory.findFirst({ where: { orderId: order.id, actorType: 'PANCAKE', note }, select: { id: true } });
      if (logged) return null;
      await tx.orderStatusHistory.create({ data: { orderId: order.id, fromStatus: now.status, toStatus: now.status, actorType: 'PANCAKE', note } });
      return writePancakeAttention(tx, order.id, reason);
    });
    if (!written) return;
    this.logger.warn(`Đơn ${order.code} cần xử lý (Pancake): ${written}`);
    await this.alerts.alert(order.code, reason, PANCAKE_ALERT_TEMPLATE);
  }

  private async flagCodSwitchedPartial(order: Order, paid: number): Promise<void> {
    await this.prisma.order.updateMany({ where: { id: order.id, paymentStatus: 'UNPAID' }, data: { pancakePaidReported: paid } });
    await this.flagAttention(
      order,
      // Số phải thu đứng đầu: tin trên điện thoại bị cắt còn khoảng 100 ký tự (opsAlertSlot).
      `${ATTENTION_UNDERPAID}: ${codSwitchDueText(order.total - paid)}, hoặc hoàn số đã nhận. Đơn đã đổi sang COD nhưng Pancake ghi nhận chuyển khoản ${formatVnd(paid)}/${formatVnd(order.total)}.`,
    );
  }

  private async flagUnderpaid(order: Order, paid: number): Promise<void> {
    // Đơn bị huỷ sau đó thì hoàn đúng số này ngay lúc huỷ (refundReportedUnderpayment).
    await this.prisma.order.updateMany({ where: { id: order.id, paymentStatus: 'UNPAID' }, data: { pancakePaidReported: paid } });
    const missing = order.total - paid;
    const flagged = await this.flagAttention(
      order,
      `${ATTENTION_UNDERPAID}: Pancake ghi nhận ${formatVnd(paid)}/${formatVnd(order.total)}, còn thiếu ${formatVnd(missing)} — chưa xác nhận thanh toán. Liên hệ khách chuyển thêm, hoặc huỷ đơn để hoàn số đã nhận.`,
    );
    if (!flagged) return;
    await this.notifications
      .notify(order.userId, 'ORDER_UNDERPAID', {
        order_code: order.code,
        paid: formatVnd(paid),
        missing: formatVnd(missing),
        total: formatVnd(order.total),
      })
      .catch((err) => this.logger.warn(`Không báo được khách chuyển thiếu đơn ${order.code}: ${safeErrorText(err)}`));
  }

  private async onShippingUpdated(data: Record<string, unknown>): Promise<void> {
    const order = await this.findOrder(data);
    if (!order) return;
    // Field vận chuyển THẬT của Pancake nằm trong `partner`; giữ fallback field phẳng.
    const partner = (data['partner'] as Record<string, unknown> | undefined) ?? {};
    const carrier = partner['partner_name'] ?? data['partner_name'];
    const waybill = partner['extend_code'] ?? data['tracking_number'];
    const shipStatus = partner['partner_status'] ?? data['shipping_status'];
    const trackingLink = data['tracking_link'] ?? partner['printed_form'];

    // Object/mảng/boolean không phải tên hãng, mã vận đơn hay trạng thái: String() của chúng ("[object Object]", "true") sẽ hiện cho khách.
    const carrierS = payloadText(carrier);
    const waybillS = payloadText(waybill);
    const shipStatusS = payloadText(shipStatus);
    const linkS = safeHttpUrl(payloadText(trackingLink));

    // Đơn có vận đơn Gomdon ĐANG SỐNG: Gomdon là nguồn DUY NHẤT của shippingCode/Partner/Status/History
    // (webhook Gomdon ghi, kèm chặn lùi trạng thái). Pancake không ghi đè — trước đây "ai ghi sau thắng":
    // khách thấy mã vận đơn hãng này với trạng thái của hãng kia. Pancake báo MỘT mã vận đơn KHÁC → nhiều
    // khả năng kho đã đặt thêm hãng vận chuyển (giao/thu COD 2 lần) → báo động. Gomdon hết sở hữu (huỷ / xử lý
    // tay) thì kho giao bằng hãng khác, cập nhật Pancake phải ghi được (không thì khách mãi thấy "Đơn hủy").
    if (gomdonOwnsShipping(order)) {
      if (
        waybillS &&
        waybillS !== order.gomdonPartnerCode &&
        waybillS !== order.gomdonOrderId &&
        waybillS !== order.shippingCode
      ) {
        await this.alertWaybillConflict(order, waybillS, carrierS);
      }
      return;
    }

    // Đơn đã huỷ/trả (đã hoàn tiền) mà Pancake gắn vận đơn MỚI: hàng có thể đang đi tới khách — việc cho người, không ghi
    // mã vận đơn lên đơn đã đóng (khách thấy vận đơn trên đơn đã huỷ). Cùng mã đã có (vd "Đã hoàn" kèm hãng) thì vẫn ghi.
    const newWaybill = Boolean(waybillS) && waybillS !== order.shippingCode;
    if (newWaybill && isClosedOrder(order.status)) {
      await this.flagWaybillOnClosedOrder(order, carrierS, waybillS!);
      return;
    }

    const history = Array.isArray(order.shippingHistory) ? order.shippingHistory : [];
    // Webhook tới trễ / sai thứ tự (Pancake gửi lại, cron chạy lại UNMATCHED): không lùi dòng vận chuyển. So theo
    // updated_at của Pancake với mốc mới nhất đã ghi; không có mốc giờ thì ít nhất không đưa đơn đã giao về "đang giao".
    const eventAt = pancakeTime(data['updated_at']);
    const lastAt = latestPancakeAt(history);
    if (eventAt && lastAt && eventAt.getTime() < lastAt.getTime()) {
      this.logger.warn(`Bỏ qua cập nhật vận chuyển cũ (${data['updated_at']}) cho đơn ${order.code}.`);
      return;
    }
    if (order.status === 'DELIVERED' && Number(data['status']) === PANCAKE_STATUS_SHIPPED) {
      this.logger.warn(`Bỏ qua "Đã gửi hàng" tới sau khi đơn ${order.code} đã giao.`);
      return;
    }
    // Ghi mốc khi TRẠNG THÁI hoặc MÃ VẬN ĐƠN đổi (gán waybill cũng là 1 mốc) — tránh ghi trùng.
    const last = history[history.length - 1] as { status?: string | null; code?: string | null } | undefined;
    const changed =
      (!!shipStatusS && shipStatusS !== (last?.status ?? null)) ||
      (!!waybillS && waybillS !== (last?.code ?? null));
    const nextHistory = changed
      ? [
          ...history,
          {
            at: new Date().toISOString(),
            status: shipStatusS,
            carrier: carrierS,
            code: waybillS,
            ...(eventAt ? { pancakeAt: eventAt.toISOString() } : {}),
          },
        ]
      : history;

    try {
      await this.prisma.order.update({
        // Vận đơn mới chỉ ghi khi đơn chưa bị huỷ/trả chen giữa lúc đọc và lúc ghi.
        where: newWaybill ? { id: order.id, status: { notIn: [...CLOSED_ORDER_STATUSES] } } : { id: order.id },
        data: {
          shippingPartner: carrierS ?? order.shippingPartner,
          shippingCode: waybillS ?? order.shippingCode,
          shippingStatus: shipStatusS ?? order.shippingStatus,
          trackingLink: linkS ?? order.trackingLink,
          shippingHistory: nextHistory as object,
        },
      });
    } catch (err) {
      if (!(newWaybill && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025')) throw err;
      const now = await this.prisma.order.findUnique({ where: { id: order.id } });
      if (now && isClosedOrder(now.status)) await this.flagWaybillOnClosedOrder(now, carrierS, waybillS!);
    }
  }

  private async flagWaybillOnClosedOrder(order: Pick<Order, 'id' | 'code' | 'status'>, carrier: string | null, waybill: string): Promise<void> {
    await this.flagAttention(
      order,
      `Pancake báo vận đơn ${carrier ?? 'hãng vận chuyển'} ${waybill} cho đơn đã "${STATUS_LABEL[order.status as OrderStatus] ?? order.status}" ` +
        '(đã hoàn tiền) — KHÔNG ghi lên đơn. Kiểm tra với kho/hãng: chặn giao và hoàn hàng về kho; khách đã nhận hàng thì xử lý thu hồi tiền/hàng.',
    );
  }

  /** Báo ADMIN (OPS_GOMDON_ALERT) khi Pancake gắn vận đơn khác cho đơn còn vận đơn Gomdon sống. */
  private async alertWaybillConflict(
    order: { id: string; code: string; gomdonPartnerCode: string | null; gomdonOrderId: string | null },
    waybill: string,
    carrier: string | null,
  ): Promise<void> {
    const key = `${order.id}|${waybill}`;
    if (this.waybillConflictAlerted.has(key)) return;
    if (this.waybillConflictAlerted.size >= WAYBILL_CONFLICT_MEMORY) this.waybillConflictAlerted.clear();
    this.waybillConflictAlerted.add(key);
    // GomdonAlertService tự nuốt lỗi gửi (best-effort) — không làm hỏng event Pancake.
    await this.alerts.alert(
      order.code,
      `Đã có vận đơn Gomdon ${order.gomdonPartnerCode ?? order.gomdonOrderId} nhưng Pancake báo vận đơn khác ${waybill} (${carrier ?? '?'}) — KIỂM TRA TRÙNG VẬN ĐƠN, huỷ bớt 1 vận đơn để không giao/thu COD 2 lần.`,
    );
  }

  private async onCancelled(data: Record<string, unknown>): Promise<void> {
    const order = await this.findOrder(data);
    if (!order) return;
    // Ủy quyền cho OrderStatusService — trước đây chỉ đảo điểm/hoa hồng mà KHÔNG hoàn tiền/
    // restock/release flash quota khi POS hủy đơn (P0-4, docs/2026-09-08-review-progress.md).
    await this.setStatusFromPancake(order, 'CANCELLED');
  }

  private async onInvoiceIssued(data: Record<string, unknown>): Promise<void> {
    const order = await this.findOrder(data);
    if (!order) return;
    // Khách thấy link trên đơn (web: nút "Tải PDF"): cùng luật với link Kế toán nhập. Link bị loại thì không ghi (giữ link cũ) nhưng vẫn
    // đặt ISSUED và báo khách. Sau ISSUED admin không còn chỗ nhập lại link (chỉ invoice.issued sau đó của Pancake điền được), nên báo
    // in-app ADMIN + CSKH để gửi hoá đơn qua chat. Không ghi vào ô pancakeAttention: nhiều luồng khác gỡ hoặc ghi đè cả ô.
    const incoming = data['invoice_url'] ? String(data['invoice_url']).trim() : '';
    const urlError = incoming ? vatInvoiceUrlError(incoming) : null;
    const safeUrl = incoming && !urlError ? incoming : undefined;
    const notice = { dedupeKey: invoiceIssuedDedupeKey(order.id) };
    const flipped =
      order.invoiceStatus !== 'ISSUED' &&
      (
        await this.prisma.order.updateMany({
          where: { id: order.id, OR: [{ invoiceStatus: null }, { invoiceStatus: { not: 'ISSUED' } }] },
          data: { invoiceStatus: 'ISSUED', ...(safeUrl ? { invoiceUrl: safeUrl } : {}) },
        })
      ).count === 1;
    if (!flipped) {
      // Đơn đã ISSUED: admin bấm "Đã xuất hoá đơn" (có thể không kèm link), một invoice.issued khác, hoặc lượt trước của chính sự kiện
      // này đã lật rồi lỗi trước khi báo khách. Bổ sung link khi đơn chưa có (không đè link đã có), không báo admin, rồi bảo đảm khách
      // có đúng một tin: cùng dedupeKey với nút admin và job thử lại; tin gửi trước khi có khoá thì nhận theo order_code. Chặn trùng dựa
      // vào notification_logs, mà data-retention xoá log sau 180 ngày: invoice.issued tới sau mốc đó thì khách nhận thêm một tin.
      if (safeUrl) {
        await this.prisma.order.updateMany({
          where: { id: order.id, invoiceStatus: 'ISSUED', OR: [{ invoiceUrl: null }, { invoiceUrl: '' }] },
          data: { invoiceUrl: safeUrl },
        });
      } else if (urlError) {
        this.logger.warn(`Đơn ${order.code} đã ISSUED, bỏ link hoá đơn VAT từ Pancake: ${urlError}`);
      }
      if (await this.invoiceNoticeSent(order)) return;
      await this.notifications.notify(order.userId, 'INVOICE_ISSUED', { order_code: order.code }, notice);
      return;
    }
    // Báo admin sau khi lật ISSUED (chỉ lượt lật được mới báo, nên đúng một lần) và trước tin cho khách. Tin khách lỗi thì ném: sự kiện
    // FAILED, cron redrive chạy lại và nhánh trên gửi nốt.
    if (urlError) {
      const message = `Link hoá đơn VAT từ Pancake bị bỏ, đơn chưa có link hoá đơn cho khách. ${urlError} Gửi hoá đơn cho khách qua chat CSKH.`;
      this.logger.warn(`Đơn ${order.code}: ${message}`);
      await notifyAdmins(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        {
          template: PANCAKE_ALERT_TEMPLATE,
          audience: 'admins+cskh',
          subject: `link hoá đơn VAT đơn ${order.code}`,
          data: () => ({ order_code: order.code, message }),
        },
      ).catch((err) => this.logger.warn(`Không báo được admin về link hoá đơn đơn ${order.code}: ${safeErrorText(err)}`));
    }
    await this.notifications.notify(order.userId, 'INVOICE_ISSUED', { order_code: order.code }, notice);
  }

  /** Khách đã có tin "đã xuất hoá đơn" của đơn này chưa, kể cả tin gửi trước khi có dedupeKey (chỉ mang order_code). */
  private async invoiceNoticeSent(order: Pick<Order, 'userId' | 'code'>): Promise<boolean> {
    const log = await this.prisma.notificationLog.findFirst({
      where: { userId: order.userId, templateCode: 'INVOICE_ISSUED', channel: 'INAPP', payload: { path: ['data', 'order_code'], equals: order.code } },
      select: { id: true },
    });
    return log !== null;
  }

  /**
   * Trả lý do khi bỏ qua sự kiện cũ hơn số đã áp (để ghi IGNORED); undefined = đã áp hoặc không có gì để áp.
   * `receivedAt` = lúc Tubu nhận webhook (giờ máy chủ) — mốc duy nhất được so với lượt đồng bộ danh mục.
   */
  private async onStockChanged(data: Record<string, unknown>, receivedAt: Date): Promise<string | undefined> {
    const pancakeVariationId = payloadId(data['variation_id']) ?? payloadId(data['id']);
    // `Number("")` = 0, `Number(true)` = 1, `Number([])` = 0: ô không phải số không được thành "hết hàng" hay "còn 1".
    const n = payloadQuantity(data['remain_quantity']);
    if (pancakeVariationId === null || n === null || n < 0) return;
    // KHÔNG nuốt lỗi: process() đánh dấu event PROCESSED sau khi handler trả về, nên nuốt ở đây
    // là mất hẳn một lần cập nhật tồn kho — BullMQ không retry, không có log, và tồn kho lệch
    // với kho thật cho tới lần đồng bộ sau. Mọi handler khác trong file này đều để lỗi nổi lên.
    //
    // Cùng lớp lỗi với sync định kỳ (P0-3): webhook cũng từng ghi `stock` TUYỆT ĐỐI, nên một sự
    // kiện mang số cũ hơn đơn vừa đặt là hồi sinh hàng đã bán. Dùng chung công thức chênh lệch +
    // giữ chỗ với sync — xem catalog/variation-stock.ts.
    //
    // Pancake không đảm bảo thứ tự giao webhook (và BullMQ thử lại làm lệch thêm): mang updated_at thì chỉ áp khi không cũ
    // hơn sự kiện đã áp (R4-SYNC-2). Nhận trước lúc lượt đồng bộ danh mục đã áp bắt đầu đọc Pancake thì số đồng bộ mới hơn
    // (R5-SYNC-3).
    const eventAt = pancakeTime(data['updated_at']) ?? undefined;
    // Cờ chỉ đổi kết quả khi Pancake báo 0, nên chỉ đọc lúc đó (SystemConfigService giữ bản đọc 60 giây).
    const keepPositiveOnZero = n === 0 && (await readKeepPositiveOnZero(this.systemConfig));
    const applied = await applyPancakeStock(this.prisma, pancakeVariationId, n, { kind: 'webhook', eventAt, receivedAt }, {
      keepPositiveOnZero,
      onKept: () => this.logger.log(`${PANCAKE_IGNORE_ZERO_STOCK_KEY} bật: giữ tồn biến thể Pancake ${pancakeVariationId}, Pancake báo 0 mà Tubu còn hàng.`),
    });
    if (applied) return;
    const current = await this.prisma.variation.findUnique({
      where: { pancakeId: pancakeVariationId },
      select: { pancakeStockEventAt: true, pancakeStockSyncReadAt: true, pancakeStockWebhookReceivedAt: true },
    });
    if (current?.pancakeStockSyncReadAt && current.pancakeStockSyncReadAt >= receivedAt) {
      this.logger.warn(`Bỏ qua tồn kho của biến thể Pancake ${pancakeVariationId}: ${n}, nhận trước lượt đồng bộ danh mục.`);
      return (
        `Webhook tồn kho (${n}) nhận lúc ${receivedAt.toISOString()}, không sau lúc lượt đồng bộ danh mục bắt đầu đọc số Pancake (` +
        `${current.pancakeStockSyncReadAt.toISOString()}) — số đồng bộ mới hơn, không áp để tồn kho không lùi.`
      );
    }
    // Webhook không có updated_at, hoặc chưa có mốc updated_at nào để so: chỉ còn mốc nhận để biết số này cũ hơn số đã áp.
    if ((!eventAt || !current?.pancakeStockEventAt) && current?.pancakeStockWebhookReceivedAt && current.pancakeStockWebhookReceivedAt > receivedAt) {
      this.logger.warn(`Bỏ qua tồn kho của biến thể Pancake ${pancakeVariationId}: ${n}, nhận trước webhook tồn kho đã áp.`);
      return (
        `Webhook tồn kho (${n}) nhận lúc ${receivedAt.toISOString()}, trước webhook đã áp (nhận lúc ` +
        `${current.pancakeStockWebhookReceivedAt.toISOString()}) — không có updated_at để so, số đã áp mới hơn nên không áp để tồn kho không lùi.`
      );
    }
    if (!eventAt || !current?.pancakeStockEventAt) return;
    this.logger.warn(`Bỏ qua tồn kho cũ của biến thể Pancake ${pancakeVariationId}: ${n} lúc ${data['updated_at']}.`);
    return (
      `Sự kiện tồn kho cũ hơn số đã áp (${n} lúc ${eventAt.toISOString()}, đã áp sự kiện lúc ` +
      `${current.pancakeStockEventAt.toISOString()}) — không áp để tồn kho không lùi.`
    );
  }
}
