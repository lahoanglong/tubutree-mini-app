import { Injectable, Logger } from '@nestjs/common';
import { safeErrorText } from '../../../common/prisma-log-safe';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';
import { PancakeClient } from './pancake.client';
import {
  awaitsGomdonWaybill,
  mayExistOnPancake,
  PANCAKE_CANCEL,
  PANCAKE_CANCEL_REFUSED_PREFIX,
  PANCAKE_PUSH,
  PANCAKE_PUSHABLE_STATUSES,
  NOT_STALE_WHERE,
  PancakeOrderService,
  pushLeaseFreeWhere,
} from './pancake-order.service';
import { DEALER_AWAITING_STOCK_WHERE, isDealerAwaitingStock } from '../../dealer/dealer-awaiting-stock';
import { ATTENTION_CLEARABLE_AFTER_CANCEL, ATTENTION_PUSH_FAILED, clearAttentionAfterBothCancelled, flagPancakeAttention } from './pancake-attention';
import { PUSH_ERROR_KIND, PUSH_RETRY } from './pancake-push-error';
import { TUBU_FULFILLED_ORDER_WHERE } from './pancake-fulfilment';
import { PREPAID_METHODS } from '../../orders/order-transition';
import { GOMDON_STATE, isGomdonPayable } from '../gomdon/gomdon-status';
import { GOMDON_ALERT_KIND, GOMDON_ALERT_TEMPLATE, GomdonAlertService } from '../gomdon/gomdon-alert.service';
import { CRON_TZ } from '../../../common/cron-tz';
import { AWAITING_ZALO_COD_WHERE } from '../../orders/zalo-cod-hold';
import { markCronSkipped, TrackCron } from '../../../common/cron-run/track-cron';

/**
 * Lưới an toàn cuối cho P0-2 (docs/2026-09-08-review-progress.md): nếu enqueuePush() ở
 * checkout.service THẤT BẠI ngay lúc gọi (Redis blip khi add job — hiếm nhưng có thể),
 * hoặc job đã hết 5 lần retry mà Pancake vẫn lỗi, đơn sẽ kẹt vĩnh viễn với
 * pancakeOrderId=null mà không ai biết. Cron này quét định kỳ và re-enqueue.
 *
 * Đơn thu gom tái chế (hasRecyclingPickup) còn đang chờ Gomdon (gomdonStatus null/CREATING, chưa có
 * mã vận đơn): việc tạo vận đơn do GomdonReconcileService lo (không phụ thuộc Pancake). Cron này chỉ
 * BỎ CUỘC sau GOMDON_GIVE_UP_MINUTES: chốt trạng thái (null → FAILED "tạo tay", CREATING →
 * NEEDS_MANUAL_CHECK "kiểm tra Gomdon") bằng updateMany có guard RỒI mới đẩy Pancake + báo ADMIN — để
 * Gomdon không tự tạo thêm vận đơn sau khi kho đã được báo tạo tay. Nhờ vậy đơn luôn tới kho, kể cả
 * khi đường Gomdon/DB hỏng hẳn (fail-safe của worker cũng lỗi).
 * Ngoại lệ: đơn trả trước CHƯA thanh toán (null) → AWAITING_PAYMENT chứ không FAILED — tiền về sau
 * (lật PAID) vẫn tự đặt vận đơn; FAILED sẽ chặn vĩnh viễn việc đó.
 *
 * Chỉ tự đẩy đơn còn trong kho (PENDING_PAYMENT/CONFIRMED/PACKED) đặt trong MAX_AGE_HOURS: đơn đã giao/đã rời kho
 * hay đơn cũ (đặt lúc Pancake chưa cấu hình, sự cố kéo dài) mà đẩy lên thì kho giao lần hai. Đơn còn mở nhưng quá
 * cửa sổ → STALE + "Cần xử lý Pancake" để người kiểm tra rồi bấm "Đẩy lại Pancake".
 * Cùng nhịp: thử lại huỷ đơn Pancake (đơn huỷ ở Tubu) và báo "đã thanh toán" cho đơn đã lên Pancake lúc chưa trả.
 */
@Injectable()
export class PancakePushReconcileService {
  private readonly logger = new Logger(PancakePushReconcileService.name);
  static readonly STALE_MINUTES = PUSH_RETRY.FAST_MINUTES;
  static readonly GOMDON_GIVE_UP_MINUTES = 60;
  static readonly BATCH_SIZE = 50;
  /** Hàng "Cần xử lý" do người dọn nên nhỏ; trần chỉ để một lượt không phình khi ai đó bỏ quên lâu. */
  static readonly ATTENTION_SWEEP_SIZE = 500;
  /** Quá mốc này mà đơn chưa lên Pancake thì không tự đẩy nữa (đối soát tay). */
  static readonly MAX_AGE_HOURS = PUSH_RETRY.MAX_AGE_HOURS;
  /** Cửa sổ tự thử lại huỷ / cập nhật thanh toán trên Pancake. */
  static readonly FOLLOW_UP_WINDOW_HOURS = 72;
  /** Huỷ trên Pancake: thử lại với đơn đặt trong chừng này ngày (đơn chưa giao có thể nằm kho lâu hơn 72 giờ). */
  static readonly CANCEL_FOLLOW_UP_DAYS = 14;
  /**
   * Đơn đã bị đẩy lỗi từng này lượt (mỗi lượt claim cộng 1, nút "Đẩy lại" đặt về 0) thì cron chỉ thử lại mỗi
   * SLOW_RETRY_MINUTES: Pancake từ chối dứt khoát (4xx) hay chập kéo dài không nên bị gõ cửa mỗi 15 phút suốt 72 giờ.
   */
  static readonly SLOW_RETRY_AFTER_ATTEMPTS = PUSH_RETRY.SLOW_AFTER_ATTEMPTS;
  static readonly SLOW_RETRY_MINUTES = PUSH_RETRY.SLOW_MINUTES;
  /** Pancake đã trả lời và từ chối lệnh huỷ (đơn chưa bàn giao): người đã được báo huỷ tay, cron chỉ hỏi lại thưa. */
  static readonly CANCEL_REFUSED_RETRY_HOURS = 6;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: PancakeClient,
    private readonly pancakeOrder: PancakeOrderService,
    private readonly alerts: GomdonAlertService,
  ) {}

  // Toàn thân bọc try/catch: @Cron không tự bắt lỗi — findMany lỗi (DB blip...) ném ra ngoài là
  // unhandledRejection, Node 20 mặc định crash cả process. Lỗi enqueuePush từng đơn đã được cô
  // lập ở try/catch trong vòng lặp bên dưới; lớp ngoài này bắt phần còn lại (query, v.v).
  @Cron('0 */15 * * * *', { timeZone: CRON_TZ }) // mỗi 15 phút, lệch mốc với PancakeSyncService cho dễ đọc log
  @TrackCron({ alertAfter: 2 })
  async reconcile(): Promise<void> {
    try {
      if (!this.client.isConfigured()) { markCronSkipped('NOT_CONFIGURED'); return; } // dev: Pancake chưa cấu hình, bỏ qua như pushOrder()
    } catch (err) {
      this.logger.error(`reconcile lỗi: ${safeErrorText(err)}`);
      return;
    }
    await this.pushStale();
    await this.probeConfigBlocked();
    await this.sweepFailedJobs();
    await this.markOverdue();
    await this.retryCancels();
    await this.retryPayments();
    await this.clearSettledCancelAttention();
  }

  /**
   * Gỡ "Cần xử lý" chỉ chạy theo sự kiện huỷ, nên cờ ghi trước một bản sửa (hoặc lượt gỡ lỗi) nằm lại mãi: quét lại đơn đã huỷ ở cả hai bên.
   * Đọc lại từng đơn ngay trước khi gỡ: lần đẩy về muộn hay lệnh huỷ bị từ chối chen giữa lúc quét thì lời nhắc mới phải ở lại.
   */
  private async clearSettledCancelAttention(): Promise<void> {
    try {
      const flagged = await this.prisma.order.findMany({
        where: {
          status: 'CANCELLED',
          pancakeAttentionAt: { not: null },
          OR: ATTENTION_CLEARABLE_AFTER_CANCEL.map((prefix) => ({ pancakeAttention: { contains: prefix } })),
        },
        orderBy: { pancakeAttentionAt: 'desc' },
        select: { id: true, code: true },
        take: PancakePushReconcileService.ATTENTION_SWEEP_SIZE,
      });
      for (const { id, code } of flagged) {
        try {
          if (await this.goneOnPancake(id)) await clearAttentionAfterBothCancelled(this.prisma, id);
        } catch (err) {
          this.logger.error(`Gỡ "Cần xử lý Pancake" của đơn đã huỷ ${code} lỗi: ${safeErrorText(err)}`);
        }
      }
    } catch (err) {
      this.logger.error(`Quét "Cần xử lý Pancake" của đơn đã huỷ lỗi: ${safeErrorText(err)}`);
    }
  }

  private async goneOnPancake(orderId: string): Promise<boolean> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { status: true, pancakeCancelStatus: true, pancakeOrderId: true, pancakePushClaimedAt: true },
    });
    if (order?.status !== 'CANCELLED') return false;
    if (order.pancakeCancelStatus) return order.pancakeCancelStatus === PANCAKE_CANCEL.CANCELLED || order.pancakeCancelStatus === PANCAKE_CANCEL.NOT_FOUND;
    if (!mayExistOnPancake(order)) return true;
    if (!order.pancakeOrderId) return false;
    // Có đơn Pancake mà chưa có kết quả huỷ: hoặc chính Pancake huỷ, hoặc lệnh huỷ chưa xếp được (đơn Pancake còn sống).
    const flip = await this.prisma.orderStatusHistory.findFirst({
      where: { orderId, toStatus: 'CANCELLED', fromStatus: { not: 'CANCELLED' } },
      orderBy: { createdAt: 'desc' },
      select: { actorType: true },
    });
    return flip?.actorType === 'PANCAKE';
  }

  private async pushStale(): Promise<void> {
    try {
      const cutoff = new Date(Date.now() - PancakePushReconcileService.STALE_MINUTES * 60_000);
      const maxAge = new Date(Date.now() - PancakePushReconcileService.MAX_AGE_HOURS * 3_600_000);
      const giveUpCutoff = new Date(Date.now() - PancakePushReconcileService.GOMDON_GIVE_UP_MINUTES * 60_000);
      const slowCutoff = new Date(Date.now() - PancakePushReconcileService.SLOW_RETRY_MINUTES * 60_000);
      const stale = await this.prisma.order.findMany({
        where: {
          pancakeOrderId: null,
          // Đơn đối tác tự giao không đi Pancake (docs/2026-10-14-merchant-fulfilment-design.md mục 9).
          ...TUBU_FULFILLED_ORDER_WHERE,
          // Chỉ đơn còn trong kho: đơn đã huỷ/trả không tồn tại để giao, đơn đã rời kho/đã giao mà đẩy thì giao 2 lần.
          status: { in: [...PANCAKE_PUSHABLE_STATUSES] },
          createdAt: { lt: cutoff, gte: maxAge },
          AND: [
            // Đơn đại lý còn hàng đặt trước (chưa đủ 100%) chỉ được đẩy khi DealerBackorderService lấp đủ
            // (thiết kế duyệt 12/09): lọc ngay trong query để chúng không chiếm lô BATCH_SIZE của đơn khác.
            { NOT: DEALER_AWAITING_STOCK_WHERE },
            // Trả trước qua cổng chưa có tiền: chờ thanh toán (lật PAID tự xếp đẩy), không chiếm lô.
            { NOT: { paymentStatus: { not: 'PAID' }, paymentMethod: { in: GATEWAY_METHODS } } },
            { NOT: AWAITING_ZALO_COD_WHERE },
            // Khoá API sai (CONFIG): thử đơn nào cũng cùng lỗi, nên cả nhóm nghỉ; probeConfigBlocked dò bằng đúng một đơn mỗi giờ.
            { OR: [{ pancakeErrorKind: null }, { pancakeErrorKind: { notIn: [PUSH_ERROR_KIND.CONFIG] } }] },
            // 15 phút một lần cho lỗi tạm; lỗi Pancake từ chối dứt khoát (DATA/REJECTED) hay đã quá SLOW_RETRY_AFTER_ATTEMPTS lượt thì mỗi giờ.
            {
              OR: [
                {
                  AND: [
                    { pancakePushAttempts: { lt: PancakePushReconcileService.SLOW_RETRY_AFTER_ATTEMPTS } },
                    { OR: [{ pancakeErrorKind: null }, { pancakeErrorKind: { notIn: [PUSH_ERROR_KIND.DATA, PUSH_ERROR_KIND.REJECTED] } }] },
                  ],
                },
                { pancakeLastAttemptAt: { lt: slowCutoff } },
              ],
            },
            // Đơn STALE không có đường tự động nào (pushOrder bỏ qua): để lại thì chiếm lô, bị đóng dấu lần thử và xếp job vô ích mỗi 15 phút.
            NOT_STALE_WHERE,
          ],
        },
        select: {
          id: true,
          code: true,
          type: true,
          items: { select: { backorderedQty: true } },
          createdAt: true,
          hasRecyclingPickup: true,
          gomdonOrderId: true,
          gomdonPartnerCode: true,
          gomdonStatus: true,
          paymentMethod: true,
          paymentStatus: true,
        },
        // Lâu chưa thử nhất trước (chưa thử bao giờ đứng đầu): đơn bị Pancake từ chối mãi không chiếm hết lô.
        orderBy: { pancakeLastAttemptAt: { sort: 'asc', nulls: 'first' } },
        take: PancakePushReconcileService.BATCH_SIZE,
      });
      if (stale.length === 0) return;
      this.logger.warn(`Phát hiện ${stale.length} đơn chưa đẩy Pancake sau ${PancakePushReconcileService.STALE_MINUTES} phút — re-enqueue.`);
      // Đóng dấu "đã xét" cho cả lô: đơn thoát trước bước claim (thiếu người nhận, không có dòng hàng Pancake, còn chờ vận đơn
      // Gomdon) không bao giờ có mốc thử nên luôn đứng đầu `nulls first` và chiếm hết lô, đơn thật cần thử lại bị bỏ đói. Bỏ qua đơn
      // đang PUSHING: mốc đó là hạn thuê quyền đẩy, kéo dài nó làm tiến trình đã chết giữ đơn lâu hơn.
      await this.prisma.order.updateMany({
        where: {
          id: { in: stale.map((o) => o.id) },
          pancakeOrderId: null,
          OR: [{ pancakePushStatus: null }, { pancakePushStatus: { not: PANCAKE_PUSH.PUSHING } }],
        },
        data: { pancakeLastAttemptAt: new Date() },
      });
      for (const order of stale) {
        try {
          if (isDealerAwaitingStock(order)) continue;
          // Cùng điều kiện với cổng đẩy (pancakePushGate WAIT_GOMDON): gồm cả đơn vừa trả tiền còn AWAITING_PAYMENT.
          const waitingGomdon = awaitsGomdonWaybill(order);
          let giveUpAlert: string | null = null;
          if (waitingGomdon) {
            if (order.createdAt >= giveUpCutoff) continue; // GomdonReconcileService đang lo
            const noWaybill = { id: order.id, gomdonOrderId: null, gomdonPartnerCode: null };
            if (order.gomdonStatus === GOMDON_STATE.CREATING) {
              const r = await this.prisma.order.updateMany({
                where: { ...noWaybill, gomdonStatus: GOMDON_STATE.CREATING },
                data: { gomdonStatus: GOMDON_STATE.NEEDS_MANUAL_CHECK },
              });
              if (r.count > 0) {
                giveUpAlert = `Quá ${PancakePushReconcileService.GOMDON_GIVE_UP_MINUTES} phút vẫn đang tạo vận đơn Gomdon (không rõ đã tạo chưa) — KIỂM TRA GOMDON theo mã đơn ${order.code} trước khi tạo vận đơn tay.`;
              }
            } else if (!isGomdonPayable(order)) {
              // Trả trước chưa thanh toán: chưa được đặt bưu tá. Chờ thanh toán (không phải lỗi) — lật PAID
              // sau đó enqueue lại tạo vận đơn, GomdonReconcileService quét AWAITING_PAYMENT+PAID.
              await this.prisma.order.updateMany({
                where: { ...noWaybill, gomdonStatus: null },
                data: { gomdonStatus: GOMDON_STATE.AWAITING_PAYMENT },
              });
            } else {
              const r = await this.prisma.order.updateMany({
                where: { ...noWaybill, OR: [{ gomdonStatus: null }, { gomdonStatus: GOMDON_STATE.AWAITING_PAYMENT }] },
                data: { gomdonStatus: GOMDON_STATE.FAILED },
              });
              if (r.count > 0) {
                giveUpAlert = `Quá ${PancakePushReconcileService.GOMDON_GIVE_UP_MINUTES} phút chưa tạo được vận đơn Gomdon — cần TẠO VẬN ĐƠN TAY và hẹn thu gom với khách (đơn đã đẩy Pancake kèm ghi chú tạo tay).`;
              }
            }
            this.logger.error(
              `Đơn thu gom ${order.code} quá ${PancakePushReconcileService.GOMDON_GIVE_UP_MINUTES} phút chưa có vận đơn Gomdon — đẩy Pancake với cảnh báo tạo/kiểm tra vận đơn tay.`,
            );
          }
          await this.pancakeOrder.enqueuePush(order.id);
          // Báo SAU khi đã đẩy Pancake (kho có đơn để tạo tay); lỗi gửi báo động tự nuốt trong alert().
          if (giveUpAlert) await this.alerts.alert(order.code, giveUpAlert, GOMDON_ALERT_TEMPLATE, GOMDON_ALERT_KIND.WAYBILL_NEEDED);
        } catch (err) {
          this.logger.error(`Re-enqueue lỗi cho đơn ${order.code}: ${safeErrorText(err)}`);
        }
      }
    } catch (err) {
      this.logger.error(`reconcile lỗi: ${safeErrorText(err)}`);
    }
  }

  /**
   * Đơn đang bị lỗi cấu hình Pancake (401/403): cả nhóm bị loại khỏi lô thử lại; mỗi giờ thử đúng MỘT đơn để biết khoá đã được sửa chưa.
   * Đẩy thành công thì PancakeOrderService thả cả nhóm (xem saveCreated); lại 401 thì lượt thử của đơn dò được hoàn lại.
   */
  private async probeConfigBlocked(): Promise<void> {
    try {
      const slowCutoff = new Date(Date.now() - PancakePushReconcileService.SLOW_RETRY_MINUTES * 60_000);
      const maxAge = new Date(Date.now() - PancakePushReconcileService.MAX_AGE_HOURS * 3_600_000);
      const [probe] = await this.prisma.order.findMany({
        where: {
          pancakeOrderId: null,
          ...TUBU_FULFILLED_ORDER_WHERE,
          status: { in: [...PANCAKE_PUSHABLE_STATUSES] },
          createdAt: { gte: maxAge },
          pancakeErrorKind: PUSH_ERROR_KIND.CONFIG,
          OR: [{ pancakeLastAttemptAt: null }, { pancakeLastAttemptAt: { lt: slowCutoff } }],
          AND: [
            { NOT: DEALER_AWAITING_STOCK_WHERE },
            { NOT: { paymentStatus: { not: 'PAID' }, paymentMethod: { in: GATEWAY_METHODS } } },
            { NOT: AWAITING_ZALO_COD_WHERE },
          ],
        },
        select: { id: true, code: true },
        orderBy: { pancakeLastAttemptAt: { sort: 'asc', nulls: 'first' } },
        take: 1,
      });
      if (!probe) return;
      // pancakeLastAttemptAt vừa là hạn thuê vừa là token hàng rào của lượt đẩy: đơn vừa được lượt khác claim (PUSHING trong hạn thuê) giữa lúc chọn và
      // lúc đóng dấu thì không đóng, kẻo kéo dài hạn thuê và làm câu ghi cuối của lượt đó hụt.
      await this.prisma.order.updateMany({
        where: { id: probe.id, pancakeOrderId: null, AND: [pushLeaseFreeWhere()] },
        data: { pancakeLastAttemptAt: new Date() },
      });
      await this.pancakeOrder.enqueuePush(probe.id);
      this.logger.warn(`Khoá API Pancake đang bị từ chối: dò lại bằng đơn ${probe.code}.`);
    } catch (err) {
      this.logger.error(`Dò lại lỗi cấu hình Pancake lỗi: ${safeErrorText(err)}`);
    }
  }

  /** Gỡ job push lỗi của đơn đã lên Pancake/huỷ/giao khỏi tập failed của BullMQ (go-live và bảng hàng đợi không đếm rác). */
  private async sweepFailedJobs(): Promise<void> {
    try {
      const n = await this.pancakeOrder.sweepSettledFailedJobs();
      if (n > 0) this.logger.log(`Đã gỡ ${n} job đẩy Pancake lỗi của đơn đã có kết cục.`);
    } catch (err) {
      this.logger.error(`Dọn job đẩy Pancake lỗi lỗi: ${safeErrorText(err)}`);
    }
  }

  /** Đơn còn mở quá cửa sổ tự đẩy mà chưa lên Pancake: STALE (một lần) + "Cần xử lý Pancake". */
  private async markOverdue(): Promise<void> {
    try {
      const maxAge = new Date(Date.now() - PancakePushReconcileService.MAX_AGE_HOURS * 3_600_000);
      const overdue = await this.prisma.order.findMany({
        where: {
          pancakeOrderId: null,
          ...TUBU_FULFILLED_ORDER_WHERE,
          status: { in: [...PANCAKE_PUSHABLE_STATUSES] },
          createdAt: { lt: maxAge },
          OR: [{ pancakePushStatus: null }, { pancakePushStatus: { notIn: [PANCAKE_PUSH.STALE] } }],
          AND: [
            { NOT: DEALER_AWAITING_STOCK_WHERE },
            { NOT: { paymentStatus: { not: 'PAID' }, paymentMethod: { in: GATEWAY_METHODS } } },
            { NOT: AWAITING_ZALO_COD_WHERE },
            // Lượt đẩy còn trong hạn thuê sắp ghi kết cục của nó: không đánh STALE chen ngang (nếu lượt đó lỗi, đơn phải còn đúng trạng thái
            // của nó). Lần quét sau mới đánh; tiến trình đẩy đã chết (quá hạn thuê) thì đánh ngay.
            pushLeaseFreeWhere(),
          ],
        },
        select: { id: true, code: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
        take: PancakePushReconcileService.BATCH_SIZE,
      });
      for (const order of overdue) {
        const r = await this.prisma.order.updateMany({
          where: { id: order.id, pancakeOrderId: null, AND: [pushLeaseFreeWhere()] },
          data: { pancakePushStatus: PANCAKE_PUSH.STALE },
        });
        if (r.count === 0) continue;
        await flagPancakeAttention(
          this.prisma,
          this.alerts,
          order,
          `${ATTENTION_PUSH_FAILED} sau ${PancakePushReconcileService.MAX_AGE_HOURS} giờ nên hệ thống KHÔNG tự đẩy nữa (tránh kho giao đơn cũ). Kiểm tra kho đã giao tay chưa; chưa thì bấm "Đẩy lại Pancake".`,
          this.logger,
        );
      }
    } catch (err) {
      this.logger.error(`Đánh dấu đơn quá hạn đẩy Pancake lỗi: ${safeErrorText(err)}`);
    }
  }

  /** Huỷ trên Pancake chưa xong (mất kết nối lúc huỷ, job hết lượt) → thử lại trong cửa sổ. */
  private async retryCancels(): Promise<void> {
    try {
      const now = Date.now();
      const refusedQuiet = new Date(now - PancakePushReconcileService.CANCEL_REFUSED_RETRY_HOURS * 3_600_000);
      const refused = { pancakeSyncError: { startsWith: PANCAKE_CANCEL_REFUSED_PREFIX } };
      const due = await this.prisma.order.findMany({
        where: {
          status: 'CANCELLED',
          ...TUBU_FULFILLED_ORDER_WHERE,
          // updatedAt đổi theo mỗi lần thử (ghi lỗi) nên dùng làm mốc "lần thử gần nhất"; cửa sổ tính từ ngày đặt.
          updatedAt: { lt: new Date(now - PancakePushReconcileService.STALE_MINUTES * 60_000) },
          createdAt: { gte: new Date(now - PancakePushReconcileService.CANCEL_FOLLOW_UP_DAYS * 86_400_000) },
          OR: [
            { pancakeCancelStatus: PANCAKE_CANCEL.PENDING },
            // Mất kết nối/hết lượt: thử lại như trước. Pancake từ chối dứt khoát: hỏi lại thưa (người đã được báo huỷ tay).
            { pancakeCancelStatus: PANCAKE_CANCEL.FAILED, OR: [{ pancakeSyncError: null }, { NOT: refused }] },
            { pancakeCancelStatus: PANCAKE_CANCEL.FAILED, ...refused, updatedAt: { lt: refusedQuiet } },
          ],
        },
        select: { id: true, code: true },
        take: PancakePushReconcileService.BATCH_SIZE,
      });
      for (const o of due) {
        await this.pancakeOrder
          .enqueueCancel(o.id)
          .catch((err) => this.logger.error(`Re-enqueue huỷ Pancake lỗi cho đơn ${o.code}: ${safeErrorText(err)}`));
      }
    } catch (err) {
      this.logger.error(`Thử lại huỷ Pancake lỗi: ${safeErrorText(err)}`);
    }
  }

  /** Đơn đã lên Pancake lúc chưa trả tiền, nay PAID mà Pancake chưa biết → cập nhật để không thu COD. */
  private async retryPayments(): Promise<void> {
    try {
      const now = Date.now();
      const due = await this.prisma.order.findMany({
        where: {
          pancakeOrderId: { not: null },
          ...TUBU_FULFILLED_ORDER_WHERE,
          pancakePaymentSynced: false,
          paymentStatus: 'PAID',
          paymentMethod: { in: [...PREPAID_METHODS] },
          status: { in: ['CONFIRMED', 'PACKED'] },
          paidAt: {
            lt: new Date(now - PancakePushReconcileService.STALE_MINUTES * 60_000),
            gte: new Date(now - PancakePushReconcileService.FOLLOW_UP_WINDOW_HOURS * 3_600_000),
          },
        },
        select: { id: true, code: true },
        take: PancakePushReconcileService.BATCH_SIZE,
      });
      for (const o of due) {
        await this.pancakeOrder
          .enqueuePayment(o.id)
          .catch((err) => this.logger.error(`Re-enqueue cập nhật thanh toán Pancake lỗi cho đơn ${o.code}: ${safeErrorText(err)}`));
      }
    } catch (err) {
      this.logger.error(`Thử lại cập nhật thanh toán Pancake lỗi: ${safeErrorText(err)}`);
    }
  }
}

/** Trả trước qua cổng/ví: chưa PAID thì chưa đẩy kho (xem pancakePushGate). */
const GATEWAY_METHODS = PREPAID_METHODS.filter((m) => m !== 'BANK_TRANSFER');
