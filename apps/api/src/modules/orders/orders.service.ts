import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { safeErrorText } from '../../common/prisma-log-safe';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { Prisma } from '@prisma/client';
import { exposedStock, overStockTarget, parcelOfShippingAddress, type OrderStatus, type ParcelDelivery } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { INCLUDE_DELETED } from '../../prisma/soft-delete';
import { decodeKeysetCursor, encodeKeysetCursor, KEYSET_ORDER, keysetAfter } from '../../common/keyset-cursor';
import { paginated, skipTake } from '../../common/pagination';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { CartService, type AddItemsOutcome } from '../cart/cart.service';
import { FlashSaleService, type EffectivePrice } from '../flash-sale/flash-sale.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { AffiliateService } from '../affiliate/affiliate.service';
import { OrderReversalService, type ReversalResult } from './order-reversal.service';
import { OrderStatusService } from './order-status.service';
import { WastePickupHooks } from '../waste-exchange/pickup/waste-pickup-hooks.service';
import { cancelReasonNote, cancelReasonSentence, customerReasonCode } from './cancel-reasons';
import { customerCancelReason } from './customer-cancel-reason';
import { parseRefundDestination, type RefundDestinationInput } from './refund-destination';
import { announceBankRefund, announceDeletedAccountRefund, receivedRefundNote, refundReportedUnderpayment } from './refund-queue';
import { codSwitchEligible } from './cod-switch';
import { guestCancelRefusal } from './guest-cancel-rule';
import { OrderCustomerEditService } from './order-customer-edit.service';
import { orderCsatAsk, recordOrderCsat, type OrderCsatAnswer, type OrderCsatPlatform } from './order-csat';
import { refundNote } from './order-returns.service';
import { pendingPaymentDeadlines } from './pending-payment-ttl';
import { cancelHandover } from './order-transition';
import { notifyMerchantOwner } from './merchant-order-notify';
import { notifyStaffOrderCancelled } from './staff-order-notify';
import { isPartnerPrepaid } from './partner-prepaid';
import { QUEUE_GOMDON_PUSH } from '../../jobs/queues';
import { enqueueGomdonCancel } from '../integrations/gomdon/gomdon-queue';
import { toPublicCart } from '../checkout/checkout-split';
import { forBuyer, type BuyerHiddenOrderField } from './buyer-order-fields';
import { ACTIVE_ORDER_STATUSES, ORDER_STATUS_GROUPS, type OrderStatusGroup } from './order-status-groups';
import { returnPointsTaken } from './return-ledger';
import { markReversalEffectsDone } from './reversal-effects';
import { foldVietnamese } from '../catalog/search-text';
import { isPublicProduct } from '../catalog/public-product';
import { orderLineReviews, pendingReviewCounts, type OrderLineReview } from '../reviews/review-eligibility';
import { publicProductThumb } from '../../common/public-image';
import { withCoverImages } from '../catalog/card-select';
import { MssOrderEventRecorder } from '../integrations/mss/mss-order-event.recorder';
import { customerFacingNote } from '../subscriptions/subscription-note';
import { firstStatusTimes } from './order-status-times';
import { buyerOrderNotices, lateConsentBlock, lateConsentOrderBlock, ORDER_ZALO_ACTIVE_STATUSES, ORDER_ZALO_CONSENT_TEXT_VERSION, type BuyerOrderNotice } from '../integrations/mss/mss-order-event-types';
import { usesExpiringPoints } from './points-used-split';
import { isAwaitingZaloCod } from './zalo-cod-hold';
import { touchOrderMirror } from '../integrations/mss/mss-order-mirror.touch';

export type CancelOrderInput = RefundDestinationInput & { cancelReasonCode?: string; cancelReasonText?: string };

export interface OrderListFilter {
  status?: OrderStatus;
  group?: OrderStatusGroup;
  /** Tìm theo mã đơn hoặc tên sản phẩm trong đơn (không phân biệt hoa thường, không cần gõ dấu). */
  q?: string;
  /** Con trỏ keyset (createdAt, id) của trang trước; có thì bỏ qua `page`. Không dùng cùng `q` (tìm kiếm giữ phân trang offset). */
  cursor?: string;
}

/** Số đơn tối đa quét khi tìm kiếm: khách thật chỉ có vài chục đơn; trần này chặn tài khoản khổng lồ làm nặng truy vấn. */
const ORDER_SEARCH_SCAN_CAP = 2000;

export interface OrderItemMedia {
  thumbnail: string | null;
  stock: number;
  available: boolean;
  /** Trang sản phẩm còn mở công khai (đang bán và đã duyệt): false thì nút "Viết đánh giá" / liên kết sản phẩm sẽ dẫn tới 404. */
  productPublic: boolean;
  /** Không còn bán biến thể này nữa (biến thể tắt hay bị xoá, sản phẩm tắt hay chưa duyệt), khác hết hàng tạm thời: sheet Mua lại ghi "Ngừng bán". */
  discontinued: boolean;
  currentPrice: number | null;
  /** Biến thể đang có đợt Giờ vàng chạy. Client cũ dùng cờ này để khỏi so giá; client mới dùng `flashPrice` và `flashAllowance`. */
  flashActive: boolean;
  /**
   * Giá Giờ vàng giỏ sẽ tính cho khách đang xem khi số lượng không vượt `flashAllowance` (đã lấy min với giá đang bán, cùng luật
   * priceFlashLine của giỏ); null = không có suất Giờ vàng mở. Trường luôn có mặt ở API mới.
   */
  flashPrice: number | null;
  /** Số suất Giờ vàng khách này còn mua được (0 = đã dùng hết, giỏ tính giá thường); null khi không có suất mở. */
  flashAllowance: number | null;
}
export type OrderWithItems = Prisma.OrderGetPayload<{ include: { items: true } }>;

/** Cột Json chỉ màn chi tiết đơn đọc (hành trình vận chuyển) hoặc chỉ admin/checkout đọc (yêu cầu xuất hoá đơn): danh sách đơn không đọc. */
/**
 * Danh sách đơn không đọc hai cột Json chỉ màn chi tiết đơn (hành trình vận chuyển) hoặc chỉ admin/checkout (yêu cầu xuất hoá đơn) dùng.
 * Liệt kê từng cột (không dựng động) để kiểu của dòng đơn suy ra từ chính `select`; test orders.service.spec giữ danh sách này khớp schema.
 */
export const ORDER_LIST_SELECT = {
  id: true, code: true, idempotencyKey: true, pancakeOrderId: true, userId: true, type: true, status: true, subtotal: true,
  discount: true, couponDiscount: true, comboDiscount: true, tierDiscount: true, pointsDiscount: true, shippingFee: true, total: true, pointsEarned: true,
  pointsUsed: true, pointsUsedConverted: true, pointsUsedMarketplace: true, paymentMethod: true, paymentStatus: true, paymentTxnId: true, shippingAddress: true, recipientSearch: true, shippingPartner: true,
  shippingCode: true, shippingStatus: true, trackingLink: true, invoiceUrl: true, invoiceStatus: true, referrerUserId: true, storefrontSlug: true, storefrontId: true,
  fulfiller: true, fulfillerStorefrontId: true, merchantCommissionPct: true, checkoutGroup: true, merchantAcceptedAt: true, shippedAt: true, merchantSlaNotifiedAt: true, placedForCustomer: true,
  commission: true, source: true, platform: true, backendRoute: true, paidAt: true, subscriptionId: true, endCustomerKey: true, couponCode: true, note: true,
  hasRecyclingPickup: true, recyclingNote: true, recyclingWeightGrams: true, gomdonOrderId: true, gomdonPartnerCode: true, gomdonStatus: true, gomdonStatusAt: true, gomdonCancelStatus: true, gomdonCancelRetrySince: true,
  gomdonAttempt: true, deliveredAt: true, deliveredEffectsAt: true, reversalEffectsAt: true, reviewInvitedAt: true, pancakeAttention: true, pancakeAttentionAt: true, paymentUnlinkedAt: true, paymentUnlinkedFirstAt: true, autoCancelBlockedAt: true, paymentHoldUntil: true,
  pancakePaidReported: true, pancakePushStatus: true, pancakeSyncError: true, pancakeErrorKind: true, pancakePushAttempts: true, pancakeLastAttemptAt: true, pancakePushClaimedAt: true, pancakePaymentSynced: true, pancakeCancelStatus: true,
  createdAt: true, updatedAt: true,
  items: true,
} satisfies Prisma.OrderSelect;
/** Dòng đơn của danh sách: các cột của `ORDER_LIST_SELECT` kèm dòng hàng. */
export type OrderListRow = Prisma.OrderGetPayload<{ select: typeof ORDER_LIST_SELECT }>;
export type OrderItemView = OrderWithItems['items'][number] & OrderItemMedia;
/** Ai giao đơn (D4): kho Tubu hay gian hàng đối tác tự giao, kèm hotline gian hàng để khách liên hệ. */
export interface OrderFulfilmentView {
  kind: 'TUBU' | 'MERCHANT';
  name: string;
  phone: string | null;
}

export interface SiblingOrderView {
  code: string;
  status: string;
  total: number;
  fulfillerName: string;
  parcel: ParcelDelivery;
}

export type OrderView = Omit<OrderListRow, 'items' | BuyerHiddenOrderField> & {
  /** Chỉ màn chi tiết (detailView) kèm trạng thái đánh giá từng dòng; danh sách đơn không có. */
  items: (OrderItemView & Partial<OrderLineReview>)[];
  fulfilment?: OrderFulfilmentView;
  /** Loại kiện + lịch giao của chính đơn này (chỉ chi tiết đơn). */
  parcel?: ParcelDelivery;
  /** Các đơn khác cùng lần đặt bị tách theo nơi giao. */
  siblings?: SiblingOrderView[];
  /**
   * Mã giảm giá của lần đặt khi chính đơn này không giữ lượt dùng mã (chỉ đơn đầu của nhóm giữ — `couponCode` chỉ có ở đó) nhưng nhận
   * một phần giảm của mã: để màn chi tiết ghi đúng "Mã giảm giá (XANH10)" thay vì khoản giảm không rõ nguồn. null = không có.
   */
  groupCouponCode?: string | null;
  /** Đơn trả trước chờ thanh toán: quá mốc này cron tự huỷ (BUYERMINI-8 — QR và chi tiết đơn ghi rõ hạn). */
  paymentDeadline?: string | null;
  /** Người xem tự huỷ được đơn này không (customerCancelBlock) — app/web chỉ bày nút "Hủy đơn" khi true (R3-CANCEL-2). */
  canCancel: boolean;
  /** Chỉ chi tiết đơn: đơn chuyển khoản chưa trả này đổi được sang trả tiền khi nhận (COD) bằng POST /orders/:code/switch-to-cod (`codSwitchEligible`). */
  codSwitchable?: boolean;
  /** Chỉ chi tiết đơn: chủ đơn tự sửa được địa chỉ cùng tỉnh và ghi chú bằng PATCH /orders/:code/delivery (`OrderCustomerEditService.canEdit`). */
  canEdit?: boolean;
  /** Chỉ chi tiết đơn: hiện thẻ "Đơn này thế nào?" (`orderCsatAsk`): đơn lẻ đã giao trong 30 ngày, chưa trả lời, chưa có yêu cầu trả. */
  csatAsk?: boolean;
  /**
   * Chỉ danh sách đơn, chỉ đơn đã nhận mua lẻ cho chính mình (REVIEWABLE_ORDER): số sản phẩm của đơn còn chờ khách đánh giá (`pendingReviewCounts`),
   * cho nút "Đánh giá (n SP)" ở thẻ đơn. Đơn khác không có trường này.
   */
  pendingReviewCount?: number;
  /** Chỉ chi tiết đơn: Điểm Xanh tích của đơn thực sự đã thu lại do trả một phần (returnPointsTaken). */
  pointsReturnReversed?: number;
  /** Chỉ chi tiết đơn: lúc đơn chạm từng trạng thái (ISO), từ sổ lịch sử; chỉ trạng thái + giờ, không ghi chú hay người thao tác. */
  statusTimes?: Record<string, string>;
  /**
   * Chỉ chi tiết đơn phía khách: lý do huỷ viết sẵn cho khách đọc (customerCancelReason); null khi đơn chưa huỷ hoặc không rõ ai huỷ.
   * Không bao giờ là ghi chú nội bộ của sổ lịch sử.
   */
  cancelReason?: string | null;
  /**
   * Đơn chờ thanh toán mà hàng đã bàn giao vận chuyển (Pancake đã gửi hàng, hệ thống thôi tự huỷ): Tubu xử lý tay với khách.
   * App/web thay hạn thanh toán, nút trả tiền và nút huỷ bằng câu trung tính "Tubu đang xử lý đơn này" (R5-SYNC-1).
   */
  manualHandling: boolean;
  /** Chỉ chi tiết đơn: cờ `orders.timeline_v2_enabled` (một dòng thời gian thay hai khối). */
  timelineV2?: boolean;
  /** Chỉ chi tiết đơn: `orders.tracking_stale_hours`. */
  trackingStaleHours?: number;
  /** Chỉ chi tiết đơn: tin đã tới khách qua Zalo (MSS) hoặc ZNS đường lui; rỗng khi cờ MSS hay cờ dòng thời gian tắt. */
  notices?: BuyerOrderNotice[];
  /** Chỉ chi tiết đơn: bật được tin hành trình qua Zalo cho đơn này ngay ở chi tiết đơn (lateConsentBlock null). */
  orderZaloAvailable?: boolean;
  /** Chỉ chi tiết đơn: tin hành trình của đơn này đang được gửi qua Zalo thật (đơn có đồng ý, khách chưa tắt, không có lý do bỏ qua). */
  orderZaloOn?: boolean;
};

export const ORDER_TIMELINE_V2_KEY = 'orders.timeline_v2_enabled';
const NO_ORDER_ZALO = { available: false, on: false } as const;
export const ORDER_TRACKING_STALE_HOURS_KEY = 'orders.tracking_stale_hours';
export const ORDER_TRACKING_STALE_HOURS_DEFAULT = 72;

/** Giờ đứng yên hợp lệ 1..720; admin lưu sai kiểu thì dùng mặc định. */
export function trackingStaleHoursOf(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 720 ? raw : ORDER_TRACKING_STALE_HOURS_DEFAULT;
}

const MISSING_MEDIA: OrderItemMedia = {
  thumbnail: null, stock: 0, available: false, productPublic: false, discontinued: true, currentPrice: null, flashActive: false, flashPrice: null, flashAllowance: null,
};

export type RepurchaseAddSource = 'repurchase' | 'reorder_notification';
export type RepurchaseSkipReason = 'OUT_OF_STOCK' | 'INACTIVE' | 'NOT_APPROVED' | 'EXCEEDS_STOCK';
export interface RepurchaseLineResult {
  orderItemId: string;
  status: 'added' | 'partial' | 'skipped';
  reason?: RepurchaseSkipReason;
  addedQuantity: number;
  /** Giá một cái đã đổi so với lúc đặt đơn cũ (đồng): chỉ có ở dòng đã thêm vào giỏ. Giá giỏ vẫn do máy chủ tính lúc thanh toán. */
  priceChange?: { from: number; to: number };
}
export interface RepurchaseInput {
  items?: { orderItemId: string; quantity: number }[];
  addSource?: RepurchaseAddSource;
  /** Tuỳ chọn (bản khách cũ không gửi): gửi lại cùng khoá thì trả kết quả lần đầu, không cộng thêm. */
  idempotencyKey?: string;
}

function statusWhere(filter: OrderListFilter): Prisma.OrderWhereInput {
  if (filter.status) return { status: filter.status };
  if (filter.group) return { status: { in: [...ORDER_STATUS_GROUPS[filter.group]] } };
  return {};
}

const CUSTOMER_CANCELLABLE: readonly string[] = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED'];
const CUSTOMER_CANCELLABLE_DEALER: readonly string[] = ['PENDING_PAYMENT', 'CONFIRMED'];

type CustomerCancelFacts = {
  status: string;
  type?: string | null;
  paymentStatus?: string | null;
  placedForCustomer?: boolean | null;
  referrerUserId?: string | null;
  hasRecyclingPickup?: boolean | null;
  gomdonStatus?: string | null;
  gomdonOrderId?: string | null;
  gomdonPartnerCode?: string | null;
  shippingCode?: string | null;
  shippingPartner?: string | null;
  shippedAt?: Date | null;
  autoCancelBlockedAt?: Date | null;
};

/** Hàng đã ở hãng vận chuyển (mốc thôi tự huỷ) nhưng đơn vẫn chờ tiền: khách chỉ thấy câu trung tính, CSKH xử lý. */
function isManualHandling(order: { status: string; autoCancelBlockedAt?: Date | null }): boolean {
  return order.status === 'PENDING_PAYMENT' && !!order.autoCancelBlockedAt;
}

/**
 * Lý do khách KHÔNG tự huỷ được (null = huỷ được) — cùng một luật cho nút "Hủy đơn" (OrderView.canCancel) và cho lần huỷ
 * thật. Pancake đã gửi hàng mà webhook chưa về thì chỉ lộ ra lúc huỷ (hỏi Pancake trước khi huỷ).
 */
export function customerCancelBlock(order: CustomerCancelFacts, actorId: string | null | undefined): string | null {
  // D1: khách huỷ được tới trước khi bàn giao vận chuyển (gồm cả đang đóng gói — Pancake quyết lần cuối). Đơn đại
  // lý giữ mốc cũ: PACKED đã tính doanh số thưởng (DEALER_SETTLED_STATUSES).
  const cancellable = order.type === 'DEALER' ? CUSTOMER_CANCELLABLE_DEALER : CUSTOMER_CANCELLABLE;
  if (!cancellable.includes(order.status)) {
    return 'Đơn đã vào quy trình giao, bạn liên hệ hotline hoặc Zalo OA của Tubu để được hỗ trợ nhé.';
  }
  // Tiền của đơn lên hộ là của khách cuối: để CTV tự huỷ sau khi khách đã trả thì CTV quyết định
  // dòng tiền của người khác (C-001/Q-01). Chỉ admin huỷ, hoàn về khách qua OrderReversalService.
  if (order.placedForCustomer && order.paymentStatus === 'PAID' && !!actorId && order.referrerUserId === actorId) {
    return 'Đơn lên hộ khách đã thanh toán, CTV không tự huỷ được. Bạn liên hệ Tubu để admin huỷ và hoàn tiền cho khách nhé.';
  }
  // Pancake đã báo gửi hàng (mốc ghi khi hệ thống hoặc người bấm huỷ hỏi Pancake): từ chối ngay, không hỏi lại Pancake — mỗi lần
  // hỏi lại là đồng bộ lại trạng thái và đưa đơn về "Cần xử lý Pancake" dù admin đã xử lý (R5-SYNC-1).
  if (order.autoCancelBlockedAt) {
    return 'Đơn đã bàn giao cho đơn vị vận chuyển và Tubu đang xử lý, bạn không tự huỷ được nữa. Bạn liên hệ hotline hoặc Zalo OA của Tubu nếu cần hỗ trợ nhé.';
  }
  // D1 cùng một luật với admin/nhà bán (cancelHandover): đã có mã vận đơn hãng, bưu tá Gomdon đã lấy hàng (webhook
  // chuyển SHIPPING có thể tới trễ)... thì khách không tự huỷ được nữa.
  const handover = cancelHandover(order);
  if (!handover) return null;
  return handover.kind === 'GOMDON_PICKED_UP'
    ? 'Đơn đã được bưu tá lấy hàng, bạn liên hệ hotline hoặc Zalo OA của Tubu để được hỗ trợ nhé.'
    : 'Đơn đã bàn giao cho đơn vị vận chuyển, bạn liên hệ hotline hoặc Zalo OA của Tubu để được hỗ trợ nhé.';
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly loyalty: LoyaltyService,
    private readonly cart: CartService,
    private readonly notifications: NotificationsService,
    private readonly config: SystemConfigService,
    private readonly affiliate: AffiliateService,
    private readonly reversal: OrderReversalService,
    // Optional: test/call site cũ dựng tay 7 tham số vẫn chạy (xem order-status.service.ts).
    @Optional() @InjectQueue(QUEUE_GOMDON_PUSH) private readonly gomdonQueue?: Queue,
    // Optional như trên: huỷ đơn đã lên Pancake phải hỏi/huỷ cả bên Pancake (D1).
    @Optional() private readonly orderStatus?: OrderStatusService,
    // Optional như trên: call site dựng tay 7-9 tham số vẫn chạy.
    @Optional() private readonly wastePickupHooks?: WastePickupHooks,
    // Optional như trên: không có thì dòng đơn không mang giá Giờ vàng (sheet Mua lại dùng giá đang bán).
    @Optional() private readonly flashSale?: FlashSaleService,
    @Optional() private readonly mssOrderEvents?: MssOrderEventRecorder,
    // Optional như trên: không có thì chi tiết đơn không bày lối tự sửa (canEdit false).
    @Optional() private readonly customerEdit?: OrderCustomerEditService,
  ) {}

  async list(userId: string, filter: OrderListFilter, page: number, limit: number) {
    const base: Prisma.OrderWhereInput = { userId, ...statusWhere(filter) };
    const needle = foldVietnamese((filter.q ?? '').replace(/^\s*#/, ''));
    if (needle) return this.search(base, needle, page, limit, userId);
    const cursor = filter.cursor ? decodeKeysetCursor(filter.cursor) : null;
    // Song song, không gói `$transaction([...])`: gói đó không cho chung ảnh chụp (READ COMMITTED chụp lại mỗi câu) mà chỉ thêm
    // BEGIN/COMMIT và bắt hai câu xếp hàng trên một kết nối (thêm ba vòng chờ DB mỗi lần mở tab Đơn hàng).
    const [fetched, total] = await Promise.all([
      this.prisma.order.findMany({
        where: cursor ? { AND: [base, keysetAfter(cursor)] } : base,
        orderBy: KEYSET_ORDER,
        ...(cursor ? { take: limit + 1 } : skipTake(page, limit)),
        select: ORDER_LIST_SELECT,
      }),
      this.prisma.order.count({ where: base }),
    ]);
    const hasMore = cursor ? fetched.length > limit : page * limit < total;
    const items = cursor ? fetched.slice(0, limit) : fetched;
    const last = items[items.length - 1];
    const result = paginated(await this.attachItemMedia(items, userId, { pendingReviews: true }), page, limit, total);
    result.meta.nextCursor = hasMore && last ? encodeKeysetCursor(last) : null;
    return result;
  }

  /**
   * Tìm trong đơn của một khách: khớp mã đơn hoặc tên sản phẩm sau khi bỏ dấu cả hai phía (cùng bảng với tìm sản phẩm).
   * Tên sản phẩm của dòng đơn không có cột bỏ dấu và số đơn của một khách nhỏ, nên quét nhẹ (id, mã, tên dòng) rồi
   * lọc ở bộ nhớ; chỉ trang cần hiển thị mới tải đủ dòng + ảnh.
   */
  private async search(where: Prisma.OrderWhereInput, needle: string, page: number, limit: number, viewerId: string) {
    const rows = await this.prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: ORDER_SEARCH_SCAN_CAP,
      select: { id: true, code: true, items: { select: { productName: true } } },
    });
    const matched = rows
      .filter((o) => foldVietnamese(o.code).includes(needle) || o.items.some((it) => foldVietnamese(it.productName).includes(needle)))
      .map((o) => o.id);
    const pageIds = matched.slice((page - 1) * limit, page * limit);
    if (pageIds.length === 0) return paginated([], page, limit, matched.length);
    const found = await this.prisma.order.findMany({ where: { id: { in: pageIds } }, select: ORDER_LIST_SELECT });
    const byId = new Map(found.map((o) => [o.id, o]));
    const ordered = pageIds.flatMap((id) => byId.get(id) ?? []);
    return paginated(await this.attachItemMedia(ordered, viewerId, { pendingReviews: true }), page, limit, matched.length);
  }

  /** Số đơn đang xử lý — endpoint nhẹ cho badge tab Đơn hàng. */
  async activeCount(userId: string): Promise<{ count: number }> {
    const count = await this.prisma.order.count({
      where: { userId, status: { in: [...ACTIVE_ORDER_STATUSES] } },
    });
    return { count };
  }

  async detail(userId: string, code: string) {
    const order = await this.prisma.order.findUnique({
      where: { code },
      include: { items: true },
    });
    if (!order || order.userId !== userId || order.deletedAt) throw new NotFoundException('Không tìm thấy đơn hàng.');
    return order;
  }

  /** Chi tiết đơn cho màn khách (GET /orders/:code) — kèm ảnh/tồn kho từng dòng. Các luồng nội bộ
   * (cancel/repurchase/requestReturn) dùng detail() thô, không tốn thêm truy vấn; đơn trả ra cho khách vẫn qua forBuyer. */
  async detailView(userId: string, code: string): Promise<OrderView> {
    const order = await this.detail(userId, code);
    const [[view], fulfilment, reviewOf, pointsReturnReversed, statusTimes, cancelReason, journey, codSwitchable, csatAsk, canEdit] = await Promise.all([
      this.attachItemMedia([order], userId),
      this.fulfilmentOf(order),
      orderLineReviews(this.prisma, order),
      order.status === 'DELIVERED' || order.status === 'RETURNED' ? returnPointsTaken(this.prisma, order) : undefined,
      this.statusTimesOf(order),
      this.cancelReasonOf(order),
      this.journeyOf(order),
      codSwitchEligible(this.prisma, order),
      orderCsatAsk(this.prisma, order),
      this.customerEdit?.canEdit(order) ?? false,
    ]);
    return {
      ...view!,
      // Đơn định kỳ: chỉ phần khách viết; dấu hệ thống ở lại cho kho và không bị vòng điền sẵn → sửa → gửi mang theo.
      note: customerFacingNote(order),
      statusTimes,
      cancelReason,
      items: view!.items.map((it) => ({ ...it, ...reviewOf(it.id) })),
      ...fulfilment,
      pointsReturnReversed,
      ...journey,
      codSwitchable,
      csatAsk,
      canEdit,
    };
  }

  /** Thẻ "Đơn này thế nào?" (POST /orders/:code/csat): luật ở `order-csat.ts`. */
  submitCsat(userId: string, code: string, input: { answer: OrderCsatAnswer; platform: OrderCsatPlatform }): Promise<{ recorded: boolean }> {
    return recordOrderCsat(this.prisma, userId, code, input);
  }

  /**
   * Phần dòng thời gian một khối của chi tiết đơn: cờ, số giờ đứng yên, tin đã báo ngoài ứng dụng, và đơn có bật được Zalo
   * từ chi tiết đơn không. Cờ MSS tắt thì không đọc outbox hay người dùng: không thêm truy vấn nào ngoài hai khoá cấu hình (có đệm).
   */
  private async journeyOf(order: {
    id: string;
    userId: string;
    status: string;
    type: string;
    platform: string | null;
    placedForCustomer: boolean;
    orderZaloConsent: boolean | null;
    shippingAddress: Prisma.JsonValue;
    guestPhone: string | null;
  }): Promise<Pick<OrderView, 'timelineV2' | 'trackingStaleHours' | 'notices' | 'orderZaloAvailable' | 'orderZaloOn'>> {
    const [v2, staleRaw] = await Promise.all([this.config.get<unknown>(ORDER_TIMELINE_V2_KEY, false), this.config.get<unknown>(ORDER_TRACKING_STALE_HOURS_KEY, ORDER_TRACKING_STALE_HOURS_DEFAULT)]);
    const timelineV2 = v2 === true;
    const gate = this.mssOrderEvents?.gate();
    const mssOn = !!gate?.enabled;
    const [notices, zalo] = await Promise.all([timelineV2 && mssOn ? this.noticesOf(order.id) : [], mssOn ? this.orderZaloStateOf(order, gate) : NO_ORDER_ZALO]);
    return { timelineV2, trackingStaleHours: trackingStaleHoursOf(staleRaw), notices, orderZaloAvailable: zalo.available, orderZaloOn: zalo.on };
  }

  private async noticesOf(orderId: string): Promise<BuyerOrderNotice[]> {
    const rows = await this.prisma.mssOrderEventOutbox.findMany({
      // Dòng chỉ của người mua: tin giao hàng gửi người nhận không phải "đã báo qua Zalo" cho chủ đơn.
      where: { orderId, recipientRole: 'buyer', OR: [{ status: 'RESULT_SENT' }, { fallbackChannel: 'ZNS', fallbackAt: { not: null } }] },
      orderBy: { occurredAt: 'asc' },
      select: { eventType: true, status: true, resultAt: true, deliveredAt: true, occurredAt: true, fallbackChannel: true, fallbackAt: true },
    });
    return buyerOrderNotices(rows);
  }

  /**
   * Nút bật Zalo (`available`) và dòng "Sẽ báo qua Zalo" (`on`) theo đúng luật bỏ qua của bộ ghi sự kiện, để màn không hứa tin máy chủ sẽ không gửi:
   * `on` chỉ khi đơn có đồng ý VÀ lựa chọn gần nhất của khách còn bật (tắt ở Cài đặt hay nhắn dừng trên Zalo đều làm bộ ghi bỏ qua) VÀ không có lý do
   * bỏ qua nào (không có số nào nhắn được, ngoài tỉ lệ thử...).
   */
  private async orderZaloStateOf(order: Parameters<typeof lateConsentBlock>[0]['order'], gate: Parameters<typeof lateConsentBlock>[0]['gate']): Promise<{ available: boolean; on: boolean }> {
    const asks = { ...order, orderZaloConsent: false };
    // Chặn sớm những lý do không cần đọc người dùng (đơn đã đóng, cổng đóng, đặt hộ...) để đơn cũ không tốn thêm truy vấn.
    if (lateConsentOrderBlock(gate, asks) !== null) return NO_ORDER_ZALO;
    const user = await this.prisma.user.findUnique({ where: { id: order.userId }, select: { phone: true, phoneVerifiedAt: true, notifyOrderZalo: true } });
    if (!user || lateConsentBlock({ order: asks, gate, user }) !== null) return NO_ORDER_ZALO;
    return order.orderZaloConsent === true ? { available: false, on: user.notifyOrderZalo === true } : { available: true, on: false };
  }

  /**
   * Khách bật tin hành trình qua Zalo cho một đơn đang đi, từ chi tiết đơn. Idempotent: bấm đúp hay hai yêu cầu cùng lúc chỉ ghi một lần (UPDATE có
   * điều kiện `orderZaloConsent` chưa true), lần sau trả cùng kết quả. Ghi đồng ý của đơn và lựa chọn gần nhất của khách (nguồn `order_detail`, phiên bản
   * câu chữ) trong một transaction. Không ghi outbox: chỉ sự kiện xảy ra sau lúc này mới được báo, không gửi bù, không gửi tin "đã bật".
   */
  async enableOrderZalo(userId: string, code: string): Promise<{ orderZaloConsent: true }> {
    const gate = this.mssOrderEvents?.gate();
    if (!gate?.enabled) throw new NotFoundException('Không tìm thấy đơn hàng.');
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { code },
        select: { id: true, userId: true, status: true, type: true, platform: true, placedForCustomer: true, orderZaloConsent: true, shippingAddress: true, guestPhone: true, deletedAt: true },
      });
      if (!order || order.userId !== userId || order.deletedAt) throw new NotFoundException('Không tìm thấy đơn hàng.');
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { phone: true, phoneVerifiedAt: true } });
      const block = lateConsentBlock({ order, gate, user });
      if (block === 'already') return { orderZaloConsent: true as const };
      if (block === 'not_active') throw new ConflictException('Đơn này đã kết thúc nên không còn tin hành trình để báo qua Zalo.');
      if (block) throw new ConflictException('Đơn này chưa nhận được tin hành trình qua Zalo.');
      const now = new Date();
      const updated = await tx.order.updateMany({
        where: { id: order.id, userId, status: { in: ORDER_ZALO_ACTIVE_STATUSES as OrderStatus[] }, OR: [{ orderZaloConsent: null }, { orderZaloConsent: false }] },
        data: { orderZaloConsent: true, orderZaloConsentAt: now, orderZaloConsentSource: 'order_detail' },
      });
      if (updated.count === 0) {
        const fresh = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { orderZaloConsent: true } });
        if (fresh.orderZaloConsent === true) return { orderZaloConsent: true as const };
        throw new ConflictException('Đơn này đã kết thúc nên không còn tin hành trình để báo qua Zalo.');
      }
      await tx.user.update({
        where: { id: userId },
        data: { notifyOrderZalo: true, notifyOrderZaloAt: now, notifyOrderZaloSource: 'order_detail', notifyOrderZaloTextVersion: ORDER_ZALO_CONSENT_TEXT_VERSION },
      });
      return { orderZaloConsent: true as const };
    });
  }

  /** Lý do huỷ cho khách: chỉ đơn đã huỷ mới đọc sổ lịch sử (có ghi chú), và chỉ đưa ra câu đã qua customerCancelReason. */
  private async cancelReasonOf(order: { id: string; status: string }): Promise<string | null> {
    if (order.status !== 'CANCELLED') return null;
    const rows = await this.prisma.orderStatusHistory.findMany({
      where: { orderId: order.id, toStatus: 'CANCELLED' },
      orderBy: { createdAt: 'desc' },
      select: { fromStatus: true, toStatus: true, actorType: true, note: true, createdAt: true },
    });
    return customerCancelReason(rows);
  }

  /** Lúc đơn chạm từng trạng thái lần đầu (luật ở `firstStatusTimes`). */
  private async statusTimesOf(order: { id: string }): Promise<Record<string, string>> {
    const rows = await this.prisma.orderStatusHistory.findMany({
      where: { orderId: order.id },
      orderBy: { createdAt: 'asc' },
      select: { fromStatus: true, toStatus: true, createdAt: true },
    });
    return firstStatusTimes(rows);
  }

  private async fulfilmentOf(order: {
    userId: string;
    code: string;
    fulfiller?: string | null;
    fulfillerStorefrontId?: string | null;
    checkoutGroup?: string | null;
    couponCode?: string | null;
    shippingAddress?: unknown;
  }): Promise<{ fulfilment: OrderFulfilmentView; parcel: ParcelDelivery; siblings: SiblingOrderView[]; groupCouponCode: string | null }> {
    const nameOf = async (fulfiller: string | null | undefined, storefrontId: string | null | undefined) => {
      if (fulfiller !== 'MERCHANT' || !storefrontId) return { kind: 'TUBU' as const, name: 'Tubu Tree', phone: null };
      const sf = await this.prisma.storefront.findUnique({
        where: { id: storefrontId },
        select: { title: true, warehousePhone: true },
      });
      return { kind: 'MERCHANT' as const, name: sf?.title ?? 'Nhà cung cấp', phone: sf?.warehousePhone ?? null };
    };
    const fulfilment = await nameOf(order.fulfiller, order.fulfillerStorefrontId);
    const parcel = parcelOfShippingAddress(order.shippingAddress);
    if (!order.checkoutGroup) return { fulfilment, parcel, siblings: [], groupCouponCode: null };
    const rows = await this.prisma.order.findMany({
      where: { checkoutGroup: order.checkoutGroup, userId: order.userId, code: { not: order.code }, ...INCLUDE_DELETED },
      select: {
        code: true,
        status: true,
        total: true,
        fulfiller: true,
        fulfillerStorefront: { select: { title: true } },
        couponCode: true,
        deletedAt: true,
        shippingAddress: true,
      },
      orderBy: [{ fulfiller: 'asc' }, { code: 'asc' }],
    });
    return {
      fulfilment,
      parcel,
      groupCouponCode: order.couponCode ? null : (rows.find((r) => r.couponCode)?.couponCode ?? null),
      siblings: rows.filter((r) => !r.deletedAt).map((r) => ({
        code: r.code,
        status: r.status,
        total: r.total,
        fulfillerName: r.fulfiller === 'MERCHANT' ? (r.fulfillerStorefront?.title ?? 'Nhà cung cấp') : 'Tubu Tree',
        parcel: parcelOfShippingAddress(r.shippingAddress),
      })),
    };
  }

  /** Ảnh + tồn kho + còn bán được của từng dòng, join theo variationId (OrderItem không có FK/ảnh —
   * spec §3.2 không thêm cột). Một truy vấn cho cả trang đơn. `pendingReviews`: danh sách đơn kèm số sản phẩm còn chờ đánh giá (chi tiết đơn đã có
   * trạng thái đánh giá từng dòng nên không cần). */
  private async attachItemMedia(orders: OrderListRow[], viewerId: string, opts: { pendingReviews?: boolean } = {}): Promise<OrderView[]> {
    const ids = [...new Set(orders.flatMap((o) => o.items.map((it) => it.variationId)))];
    // Hạn thanh toán của đơn chờ chuyển khoản: danh sách đơn cũng cần để thẻ đơn ghi "Hạn …" (cùng luật với chi tiết đơn).
    const deadlines = await pendingPaymentDeadlines(orders, this.config);
    const now = new Date();
    const [variations, flashing, offers] = ids.length
      ? await Promise.all([
          this.prisma.variation.findMany({
            where: { id: { in: ids } },
            select: {
              id: true,
              stock: true,
              isActive: true,
              retailPrice: true,
              salePrice: true,
              product: { select: { id: true, thumbnail: true, isActive: true, approvalStatus: true } },
            },
          }),
          this.prisma.flashSaleItem.findMany({
            where: { variationId: { in: ids }, flashSale: { isActive: true, startAt: { lte: now }, endAt: { gt: now } } },
            select: { variationId: true },
          }),
          // Cùng nguồn giá với giỏ: suất còn lại và số suất của chính khách này.
          this.flashSale?.resolveEffective(ids, now, viewerId) ?? new Map<string, EffectivePrice>(),
        ])
      : [[], [], new Map<string, EffectivePrice>()];
    const flashActive = new Set(flashing.map((f) => f.variationId));
    // Ảnh đầu chỉ cần cho sản phẩm không có thumbnail (dự phòng) và chỉ đọc phần tử đầu, không kéo cả mảng base64.
    const covered = await withCoverImages(this.prisma, variations.map((v) => v.product));
    const coverOf = new Map(covered.map((p) => [p.id, p.images]));
    const byId = new Map(variations.map((v) => [v.id, { ...v, product: { ...v.product, images: coverOf.get(v.product.id) ?? [] } }]));
    const reviewCounts = opts.pendingReviews
      ? pendingReviewCounts(
          this.prisma,
          orders.map((o) => ({
            ...o,
            items: o.items.map((it) => {
              const v = byId.get(it.variationId);
              return { id: it.id, productId: v?.product.id ?? null, isGift: it.isGift, open: !!v && !!it.productSlug && isPublicProduct(v.product) };
            }),
          })),
        )
      : Promise.resolve(new Map<string, number>());
    // Biến thể có thể bị xoá hẳn (gắn mã Pancake xoá biến thể tạm của sản phẩm đối tác) trong khi sản phẩm vẫn đang bán: dòng đơn chỉ còn
    // slug đã lưu, tra sản phẩm theo đó để khách không mất nút "Viết đánh giá" của một sản phẩm còn mở.
    const orphanSlugs = [...new Set(orders.flatMap((o) => o.items.flatMap((it) => (!byId.has(it.variationId) && it.productSlug ? [it.productSlug] : []))))];
    const [orphanProducts, pendingReview] = await Promise.all([
      orphanSlugs.length
        ? this.prisma.product.findMany({ where: { slug: { in: orphanSlugs } }, select: { slug: true, isActive: true, approvalStatus: true } })
        : [],
      reviewCounts,
    ]);
    const publicBySlug = new Map(orphanProducts.map((p) => [p.slug, isPublicProduct(p)]));
    const media = (variationId: string, productSlug: string | null): OrderItemMedia => {
      const v = byId.get(variationId);
      if (!v) return { ...MISSING_MEDIA, productPublic: productSlug ? (publicBySlug.get(productSlug) ?? false) : false };
      const standing = v.salePrice ?? v.retailPrice;
      const offer = offers.get(variationId);
      return {
        thumbnail: publicProductThumb(v.product),
        stock: exposedStock(v.stock),
        available: v.isActive && isPublicProduct(v.product) && v.stock > 0,
        productPublic: isPublicProduct(v.product),
        discontinued: !(v.isActive && isPublicProduct(v.product)),
        currentPrice: standing,
        flashActive: flashActive.has(variationId),
        flashPrice: offer ? Math.min(offer.flashPrice, standing) : null,
        flashAllowance: offer?.allowance ?? null,
      };
    };
    return orders.map((o) => ({
      ...forBuyer(o),
      // Đơn định kỳ: chỉ phần khách viết, như chi tiết đơn (Admin vẫn đọc `note` thô qua API quản trị).
      note: customerFacingNote(o),
      items: o.items.map((it) => ({ ...it, ...media(it.variationId, it.productSlug) })),
      canCancel: customerCancelBlock(o, viewerId) === null,
      manualHandling: isManualHandling(o),
      paymentDeadline: deadlines.get(o.id) ?? null,
      ...(pendingReview.has(o.id) ? { pendingReviewCount: pendingReview.get(o.id) } : null),
    }));
  }

  /** `opts.guest`: khách chưa đăng nhập huỷ bằng mã đơn + SĐT, thêm luật chặt hơn của `guestCancelBlock` (kiểm lại dưới khoá dòng đơn). */
  async cancel(userId: string, code: string, refundInput: CancelOrderInput = {}, opts: { guest?: boolean } = {}) {
    const order = await this.cancelOrder(userId, code, refundInput, opts);
    return { ...forBuyer(order), note: customerFacingNote(order), canCancel: customerCancelBlock(order, userId) === null, manualHandling: isManualHandling(order) };
  }

  private async cancelOrder(userId: string, code: string, refundInput: CancelOrderInput, opts: { guest?: boolean }) {
    // Kiểm tra sớm trên ảnh chụp (thông báo thân thiện, không mở tx vô ích). Ảnh chụp này đọc NGOÀI tx
    // nên KHÔNG được dùng để quyết định ghi — tx bên dưới khoá dòng đơn rồi kiểm tra lại trên dữ liệu thật.
    const order = await this.detail(userId, code);
    // Huỷ lần hai (double-tap, mạng chậm, bấm lại từ màn cũ): đơn đã huỷ rồi thì trả đúng đơn đó như nhánh `won=false`
    // bên dưới, không để assertCustomerCancellable báo "đã vào quy trình giao" cho một đơn vừa huỷ thành công.
    if (order.status === 'CANCELLED') return order;
    this.assertCustomerCancellable(order, userId);
    if (opts.guest) await this.assertGuestCancellable(this.prisma, order);
    // D2: khách chọn nhận tiền hoàn về Ví (ngay) hay tài khoản ngân hàng (admin chuyển tay). Kiểm trước tx để báo lỗi
    // nhập liệu sớm; chỉ có tác dụng khi đơn thật sự đã thanh toán (guard PAID→REFUNDED trong reverseFinancials).
    const destination = parseRefundDestination(refundInput, order.paymentMethod);
    // Đơn đối tác chuyển khoản trước: khách chưa chọn nơi nhận thì để trống cho reverseFinancials ghi khoản chờ hoàn, không mặc định Ví.
    const destinationOpt = refundInput.refundMethod || !isPartnerPrepaid(order) ? { destination } : {};
    let reversed: ReversalResult | null = null;
    // Gian hàng chưa từng được báo đơn COD mà khách chưa xác nhận trong Zalo, nên cũng không nhận tin huỷ.
    let neverPlaced = false;
    // D1: đơn đã lên Pancake → huỷ bên Pancake TRƯỚC; Pancake đã gửi hàng thì dừng ở đây (đồng bộ trạng thái, báo
    // khách liên hệ CSKH); không hỏi được Pancake thì cũng dừng ("Kho chưa phản hồi…") — webhook "Đã gửi hàng" có thể
    // chưa về, huỷ lúc này là hoàn tiền cho hàng đang ở hãng.
    const pancakeDecision = await this.orderStatus?.precheckPancakeCancel(order, 'CUSTOMER');
    // Điểm thường khách đã tiêu hoàn trong tx huỷ (cùng commit với lần lật CANCELLED): hoàn sau commit mà lỗi thì bấm huỷ lại bị
    // chặn bởi "đã huỷ" và khách mất điểm vĩnh viễn. Hạn của điểm hoàn đọc ngoài tx để không giữ kết nối trong lúc chờ cấu hình.
    const standardPointsExpiresAt =
      usesExpiringPoints(order) ? await this.loyalty.pointsExpiresAt(new Date()) : undefined;
    // Chuyển trạng thái ATOMIC — chống hủy đồng thời (double-tap/retry) gây HOÀN VÍ 2 LẦN: chỉ request
    // THẮNG (count=1) mới hoàn điểm/ví. Bọc flip-status + hoàn ví trong CÙNG $transaction để chống crash
    // giữa chừng: nếu process chết sau khi đơn đã CANCELLED nhưng trước khi increment ví → retry bị guard
    // chặn → khách mất tiền.
    //
    // Giữa lần đọc ở detail() và tx này, admin xác nhận chuyển khoản (PENDING_PAYMENT+UNPAID →
    // CONFIRMED+PAID), webhook Pancake/ZaloPay lật PAID, admin chuyển giao vận, hay Gomdon báo đã lấy
    // hàng đều có thể chen vào. Nên trong tx: khoá dòng đơn (FOR UPDATE — các đường ghi kia xếp hàng sau
    // lần huỷ này), đọc lại, kiểm tra lại, lật guard theo ĐÚNG trạng thái vừa đọc, và đưa bản đọc lại
    // (không phải ảnh chụp) vào reverseFinancials + sổ lịch sử.
    const won = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${order.id} FOR UPDATE`;
      const current = await tx.order.findUnique({ where: { id: order.id }, include: { items: true } });
      if (!current || current.status === 'CANCELLED') return false; // request khác đã huỷ trước → không hoàn lần 2
      this.assertCustomerCancellable(current, userId);
      if (opts.guest) {
        // Đơn vừa về tài khoản Zalo giữa hai lần đọc: từ đây chỉ chủ tài khoản được huỷ.
        if (current.userId !== userId) throw new NotFoundException('Không tìm thấy đơn hàng.');
        await this.assertGuestCancellable(tx, current);
      }
      const res = await tx.order.updateMany({
        where: { id: current.id, status: current.status },
        data: { status: 'CANCELLED' },
      });
      if (res.count === 0) return false;
      neverPlaced = isAwaitingZaloCod(current);
      // Ghi vết trong cùng transaction — luồng khách tự huỷ không đi qua OrderStatusService
      // nhưng vẫn phải để lại actor, nếu không thì sổ lịch sử có lỗ đúng ở nhóm đơn đông nhất.
      await tx.orderStatusHistory.create({
        data: {
          orderId: current.id,
          fromStatus: current.status,
          toStatus: 'CANCELLED',
          actorType: 'CUSTOMER',
          actorId: userId,
          note: cancelReasonNote(refundInput.cancelReasonCode, refundInput.cancelReasonText),
          reasonCode: customerReasonCode(refundInput.cancelReasonCode),
        },
      });
      await this.mssOrderEvents?.onStatusChanged(tx, current.id, 'CANCELLED', { from: current.status, actorType: 'CUSTOMER', paidBefore: current.paymentStatus === 'PAID' });
      // Hoàn ví/Điểm Xanh + restock + release flash quota — logic dùng chung với admin.reviewReturn/
      // OrderStatusService (xem order-reversal.service.ts), tránh chép tay lệch nhau (P0-4
      // trong docs/2026-09-08-review-progress.md). Hoàn tiền quyết bằng guard PAID→REFUNDED
      // trong reverseFinancials (DB quyết, không phải paymentStatus của bản đọc).
      reversed = await this.reversal.reverseFinancials(tx, current, { ...destinationOpt, ...(standardPointsExpiresAt ? { standardPointsExpiresAt } : {}) });
      return true;
    }).catch(async (err: unknown) => {
      // Pancake đã huỷ đơn ở bước trên mà tx này không huỷ được (vừa PAID/giao vận, hay lỗi DB): để lại dấu cho CSKH; lỗi trả khách giữ nguyên.
      await this.orderStatus?.flagPancakeCancelDivergence(order.id, pancakeDecision, `khách bấm huỷ nhưng lần huỷ ở Tubu lỗi: ${safeErrorText(err)}`);
      throw err;
    });
    if (!won) {
      await this.orderStatus?.flagPancakeCancelDivergence(order.id, pancakeDecision, 'đơn đổi trạng thái trong lúc khách bấm huỷ');
      return this.detail(userId, code); // đã bị huỷ bởi request khác → không hoàn lần 2
    }
    await touchOrderMirror(order.id);
    await this.wastePickupHooks?.onOrderCancelled(order.id).catch((err: unknown) => this.logger.error(`Hook thu kèm rác (huỷ) lỗi cho đơn ${code}: ${safeErrorText(err)}`));
    let swallowedFailure = (await this.orderStatus?.afterPancakeCancel(order.id, pancakeDecision)) === false;
    // reverseOrderPoints/reverseCommissionsForOrder idempotent (guard riêng + $transaction nội bộ) nên để ngoài tx được; khách tự huỷ
    // cũng phải thu hồi hoa hồng PENDING của CTV như admin/pancake. Đơn đã CANCELLED nên bấm huỷ lại thoát sớm ở đầu hàm: lỗi đảo ở
    // đây không được làm bỏ các bước sau (hoàn tiền thiếu, vận đơn Gomdon, tin khách), chúng chạy hết rồi mới ném lỗi đầu tiên.
    let reversalFailure: unknown = null;
    let standardPointsBack = 0;
    try {
      standardPointsBack = (await this.loyalty.reverseOrderPoints(order.id)) || 0;
    } catch (err) {
      reversalFailure ??= err;
      this.logger.error(`Đảo điểm của đơn ${code} sau khi khách huỷ lỗi: ${safeErrorText(err)}`);
    }
    try {
      await this.affiliate.reverseCommissionsForOrder(order.id);
    } catch (err) {
      reversalFailure ??= err;
      this.logger.error(`Thu hồi hoa hồng của đơn ${code} sau khi khách huỷ lỗi: ${safeErrorText(err)}`);
    }
    const receivedBack = await refundReportedUnderpayment(
      { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
      order.id,
    ).catch((err: unknown) => {
      swallowedFailure = true;
      this.logger.error(`Chưa ghi được khoản hoàn số tiền khách chuyển thiếu của đơn ${code}: ${safeErrorText(err)}`);
      return 0;
    });
    // Đơn thu gom tái chế: huỷ luôn vận đơn Gomdon (job có retry). Best-effort — lỗi enqueue chỉ log,
    // cron GomdonReconcileService quét đơn CANCELLED còn vận đơn chưa huỷ và enqueue lại.
    if (order.hasRecyclingPickup && this.gomdonQueue) {
      await enqueueGomdonCancel(this.gomdonQueue, order.id).catch((err) =>
        this.logger.error(`Enqueue huỷ vận đơn Gomdon lỗi cho đơn ${code}: ${safeErrorText(err)}`),
      );
    }
    // Không để lỗi gửi thông báo (best-effort) làm 500 hoá cả response — đơn đã CANCELLED +
    // hoàn ví/điểm/stock xong xuôi ở trên; guard đầu hàm (status !== PENDING_PAYMENT/CONFIRMED)
    // chặn mọi lần gọi lại cancel() sau đó nên nếu để throw ở đây, client sẽ nhận 500 vĩnh viễn
    // cho một thao tác thực ra đã thành công. Nhất quán với requestReturn() bên dưới.
    const refund = (reversed as ReversalResult | null)?.refund ?? null;
    const bank = destination.method === 'BANK' ? { bankName: destination.bank.bankName, bankAccountNo: destination.bank.accountNumber } : null;
    if (refund?.to === 'BANK' && (bank || refund.awaitingDestination)) {
      await announceBankRefund(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        { orderCode: code, kind: 'CANCEL', amount: refund.amount, userId, guestPhone: order.guestPhone, ...(bank ?? { bankName: null, bankAccountNo: null }) },
        { notifyCustomer: false },
      );
    }
    if (refund?.to === 'DELETED_ACCOUNT') {
      await announceDeletedAccountRefund({ prisma: this.prisma, notifications: this.notifications, logger: this.logger }, { orderCode: code, amount: refund.amount });
    }
    const pointsBack = ((reversed as ReversalResult | null)?.pointsRefunded ?? 0) + standardPointsBack;
    await this.notifications
      .notifySafe(userId, 'ORDER_CANCELLED', {
        order_code: code,
        refund_note: cancelReasonSentence(refundInput.cancelReasonCode) + refundNote(refund, bank, pointsBack) + receivedRefundNote(receivedBack, !!order.placedForCustomer),
      }, undefined, `order=${code}`);
    if (!neverPlaced) {
      await notifyMerchantOwner(this.prisma, this.notifications, this.logger, order.id, 'MERCHANT_ORDER_CANCELLED', {
        order_code: code,
        reason: 'Khách huỷ đơn',
      });
      await notifyStaffOrderCancelled(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        { code, total: order.total, paymentMethod: order.paymentMethod, moneyReceived: refund !== null || receivedBack > 0, reasonCode: refundInput.cancelReasonCode },
      );
    }
    // Đảo điểm/hoa hồng lỗi đã ném ở dòng trên nên tới đây là đảo xong: lỗi thì đơn không có mốc và ReversalEffectsResyncCron làm nốt
    // (bấm huỷ lại bị chặn vì đã huỷ).
    if (reversalFailure !== null) throw reversalFailure;
    // Hoàn số tiền chuyển thiếu và lệnh huỷ Pancake lỗi bị nuốt để khách vẫn thấy huỷ thành công, nhưng chưa xong thì không ghi mốc.
    if (swallowedFailure) this.logger.warn(`Đơn ${code}: hoàn số tiền chuyển thiếu hoặc xếp lệnh huỷ Pancake chưa xong, chưa ghi mốc để cron chạy lại.`);
    else await markReversalEffectsDone(this.prisma, order.id, this.logger);
    return this.detail(userId, code);
  }

  /** Luật khách tự huỷ — dùng cả cho ảnh chụp (kiểm tra sớm) lẫn bản đọc lại trong tx (quyết định). */
  private assertCustomerCancellable(order: CustomerCancelFacts, actorId: string) {
    const blocked = customerCancelBlock(order, actorId);
    if (blocked) throw new BadRequestException(blocked);
  }

  private async assertGuestCancellable(db: Parameters<typeof guestCancelRefusal>[0], order: Parameters<typeof guestCancelRefusal>[1]) {
    const blocked = await guestCancelRefusal(db, order);
    if (blocked) throw new BadRequestException(blocked);
  }

  /**
   * Mua lại đơn (spec §3.2). Mỗi dòng xử lý ĐỘC LẬP — một dòng hết hàng/ngừng bán/vượt tồn không
   * dừng vòng lặp (bản cũ: addItem ném giữa vòng lặp → 400 sau khi đã thêm một phần, A2-05).
   * Response giữ các trường giỏ ở top-level (bản miniapp cũ: setQueryData(['cart'], res)) + `cart`
   * (spec §3.2) + `results` từng dòng.
   *
   * Có `idempotencyKey` (cùng bảng khoá với thêm giỏ): khoá và kết quả từng dòng ghi cùng giao dịch với lần cộng, gửi lại thì trả kết quả đã lưu.
   * `noneLeftInCart` báo món của lần đó đã rời giỏ (khách xoá hay đặt đơn xong): khách bấm lúc này là muốn thêm nữa nên app gửi khoá mới.
   */
  async repurchase(userId: string, code: string, input: RepurchaseInput = {}) {
    const order = await this.detail(userId, code);
    const requested = input.items ? new Map(input.items.map((i) => [i.orderItemId, i.quantity])) : null;
    if (requested) {
      const known = new Set(order.items.map((i) => i.id));
      if ([...requested.keys()].some((id) => !known.has(id))) {
        throw new BadRequestException('Có dòng hàng không thuộc đơn này.');
      }
    }
    // Quà tặng dùng thử 0đ không mua lại (vào giỏ sẽ thành giá thường); app cũ gửi cả id dòng quà thì bỏ qua, không báo dòng lỗi.
    const buyable = order.items.filter((i) => !i.isGift);
    const lines = requested ? buyable.filter((i) => requested.has(i.id)) : buyable;
    const key = input.idempotencyKey;
    const content = `repurchase:${order.code}:${requested ? [...requested].map(([id, quantity]) => `${id}:${quantity}`).sort().join('|') : '*'}`;
    const savedLines = async () => (key ? this.cart.savedRepurchaseLines<RepurchaseLineResult>(userId, key, content) : null);
    // Hỏi trước mọi kiểm tra tồn: lần trước đã lấy nốt hàng thì lần gửi lại vẫn nhận "đã thêm".
    let saved = await savedLines();
    let results = saved;
    let fallbackPrice = new Map<string, number>();
    if (!results) {
      const added = await this.addRepurchaseLines(userId, lines, requested, input.addSource ?? 'repurchase', key ? { key, content } : undefined);
      // Hỏi lại sau khi ghi: yêu cầu song song cùng khoá có thể đã ghi trước, khi đó kết quả đúng là bản đã lưu chứ không phải bản vừa tính.
      saved = await savedLines();
      results = saved ?? added.results;
      fallbackPrice = added.price;
    }

    const cartNow = await this.cart.getCart(userId);
    const { items = [], unavailableItems = [] } = cartNow as unknown as {
      items?: { variationId?: string; unitPrice?: number }[];
      unavailableItems?: { variationId?: string }[];
    };
    // Giá hiện tại lấy từ giỏ vừa dựng (đã qua luật Giờ vàng), không tự tính lại từ giá niêm yết.
    const cartPrice = new Map(items.map((it) => [it.variationId, it.unitPrice] as const));
    const lineById = new Map(lines.map((l) => [l.id, l]));
    const inCart = new Set([...items, ...unavailableItems].map((it) => it.variationId));
    let left = false;
    const priced = results.map((r) => {
      const line = lineById.get(r.orderItemId);
      if (!line || r.addedQuantity === 0) return r;
      if (inCart.has(line.variationId)) left = true;
      const now = cartPrice.get(line.variationId) ?? fallbackPrice.get(line.variationId);
      return typeof now === 'number' && now !== line.unitPrice ? { ...r, priceChange: { from: line.unitPrice, to: now } } : r;
    });
    const cart = toPublicCart(cartNow);
    return { ...cart, cart, results: priced, ...(saved && !left ? { noneLeftInCart: true } : {}) };
  }

  /** Kiểm từng dòng rồi thêm cả loạt vào giỏ một lần. `price` là giá đang bán của phân loại, dùng khi giỏ không cho biết giá. */
  private async addRepurchaseLines(
    userId: string,
    lines: { id: string; variationId: string; quantity: number }[],
    requested: Map<string, number> | null,
    addSource: RepurchaseAddSource,
    claim: { key: string; content: string } | undefined,
  ): Promise<{ results: RepurchaseLineResult[]; price: Map<string, number> }> {
    const [variations, cartRow] = await Promise.all([
      this.prisma.variation.findMany({
        where: { id: { in: [...new Set(lines.map((l) => l.variationId))] } },
        select: { id: true, stock: true, retailPrice: true, salePrice: true, isActive: true, product: { select: { isActive: true, approvalStatus: true } } },
      }),
      this.prisma.cart.findUnique({
        where: { userId },
        select: { items: { select: { variationId: true, quantity: true } } },
      }),
    ]);
    const byId = new Map(variations.map((v) => [v.id, v]));
    const inCart = new Map<string, number>((cartRow?.items ?? []).map((ci) => [ci.variationId, ci.quantity]));
    const price = new Map(variations.map((v) => [v.id, v.salePrice ?? v.retailPrice]));
    const results: RepurchaseLineResult[] = [];
    // Dòng qua được kiểm tra đọc sẵn; ghi cả loạt một lần (addItems) rồi mới chốt kết quả, để không dựng lại giỏ theo từng dòng.
    const pending: { slot: number; line: (typeof lines)[number]; variationId: string; qty: number; want: number }[] = [];

    for (const line of lines) {
      const skip = (reason: RepurchaseSkipReason) =>
        results.push({ orderItemId: line.id, status: 'skipped', reason, addedQuantity: 0 });
      const v = byId.get(line.variationId);
      if (!v || !v.isActive || !v.product.isActive) { skip('INACTIVE'); continue; }
      if (v.product.approvalStatus !== 'APPROVED') { skip('NOT_APPROVED'); continue; }
      if (v.stock <= 0) { skip('OUT_OF_STOCK'); continue; }
      const room = v.stock - (inCart.get(v.id) ?? 0);
      if (room <= 0) { skip('EXCEEDS_STOCK'); continue; }
      const want = requested?.get(line.id) ?? line.quantity;
      // Thiếu hàng thì kẹp. Tồn trên 20 không kẹp sát tồn (số trong giỏ và câu "chỉ thêm được n" sẽ in tồn thật) mà kẹp tổng trong giỏ về overStockTarget.
      const qty = want <= room ? want : Math.min(room, overStockTarget(v.stock) - (inCart.get(v.id) ?? 0));
      if (qty <= 0) { skip('EXCEEDS_STOCK'); continue; }
      inCart.set(v.id, (inCart.get(v.id) ?? 0) + qty);
      pending.push({ slot: results.length, line, variationId: v.id, qty, want });
      results.push({ orderItemId: line.id, status: 'added', addedQuantity: qty });
    }

    if (pending.length === 0) return { results, price };
    const settle = (outcomes: AddItemsOutcome[]): RepurchaseLineResult[] => {
      const settled = [...results];
      pending.forEach((p, i) => {
        const outcome = outcomes[i]!;
        // Lỗi nghiệp vụ của RIÊNG dòng này (tồn kho đổi giữa lúc đọc và ghi, SP vừa bị ẩn) → bỏ qua dòng; lỗi hạ tầng do addItems ném ra.
        if (!outcome.ok) {
          settled[p.slot] = { orderItemId: p.line.id, status: 'skipped', reason: outcome.error === 'UNAVAILABLE' ? 'INACTIVE' : 'EXCEEDS_STOCK', addedQuantity: 0 };
          return;
        }
        const added = p.qty + (outcome.toppedUp ?? 0);
        if (added < p.want) settled[p.slot] = { orderItemId: p.line.id, status: 'partial', reason: 'EXCEEDS_STOCK', addedQuantity: added };
        else settled[p.slot] = { orderItemId: p.line.id, status: 'added', addedQuantity: added };
      });
      return settled;
    };
    // Thêm bù chạy trong CÙNG lần addItems (callback nhận kết quả vòng đầu): lần ghi thứ hai riêng để lại giỏ nửa vời khi lỗi hạ tầng và ghi add_to_cart hai lần.
    // Chỗ mà dòng bị từ chối đã giữ trong inCart nhưng không vào giỏ được trả lại cho dòng sau cùng variation đã bị kẹp nhỏ vì phần đó.
    const outcomes = await this.cart.addItems(userId, pending.map((p) => ({ variationId: p.variationId, quantity: p.qty, addSource })), {
      claim: claim && { ...claim, lines: settle },
      topUp: (first) => {
        const freed = new Map<string, number>();
        const topUps: { index: number; quantity: number }[] = [];
        pending.forEach((p, i) => {
          const outcome = first[i]!;
          if (!outcome.ok) {
            freed.set(p.variationId, (freed.get(p.variationId) ?? 0) + p.qty);
          } else if (p.qty < p.want) {
            const extra = Math.min(p.want - p.qty, freed.get(p.variationId) ?? 0);
            if (extra > 0) {
              freed.set(p.variationId, (freed.get(p.variationId) ?? 0) - extra);
              topUps.push({ index: i, quantity: extra });
            }
          }
        });
        return topUps;
      },
    });
    return { results: settle(outcomes), price };
  }
}
