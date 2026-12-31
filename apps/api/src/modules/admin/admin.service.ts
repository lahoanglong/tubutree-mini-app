import { affiliateRevocationPatch } from '../affiliate/affiliate-revocation';
import { safeErrorText } from '../../common/prisma-log-safe';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { nextPushRetryAt } from '../integrations/pancake/pancake-push-error';
import { pushRetryGateDecision } from '../integrations/pancake/pancake-order.service';
import { DEALER_APPLICATION_LIST_SELECT } from '../dealer/dealer-application-select';
import { decodeServedImage } from '../../common/served-image';
import { OTP_ONLY_ROLE_MESSAGE, isOtpOnlyAccount } from '../../common/real-user';
import { reviewAdminImageRefFromVersion, reviewImageRefFromVersion } from '../reviews/reviews.service';
import { reviewMediaKey } from '../reviews/review-green-corner';
import { isUploadedMediaUrl } from '../../common/uploaded-image';
import type { OrderStatus, StaffCancelReasonCode } from '@tubutree/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { VARIATION_ORDER_BY } from '../catalog/variation-order';
import { SystemConfigService } from '../system-config/system-config.service';
import { REVIEW_SHOP_REPLY_BULK_ENABLED_KEY, REVIEW_SHOP_REPLY_ENABLED_KEY } from '../reviews/review-feedback';
import { LoyaltyService } from '../loyalty/loyalty.service';
import { AffiliateService } from '../affiliate/affiliate.service';
import { revokeLostCtvMilestones } from '../affiliate/ctv-milestone-revoke';
import { debitLinkForRejectedCommission } from '../affiliate/affiliate-link-stats';
import { vnMonthBounds } from '../affiliate/ctv-milestones';
import { NotificationsService } from '../notifications/notifications.service';
import { paginated, skipTake } from '../../common/pagination';
import { TtlMemo } from '../../common/ttl-memo';
import { removeInvisible } from '../../common/text-trim';
import { escapePrismaLike, foldVietnamese } from '../catalog/search-text';
import { OrderReversalService } from '../orders/order-reversal.service';
import { COD_SWITCH_HISTORY_NOTE, beforeHandover, switchedFromTransfer } from '../orders/cod-switch';
import { OrderStatusService, toHttpBadRequest } from '../orders/order-status.service';
import { assertManualStatusChange, manualOutcome } from '../orders/status-race';
import { allowedNextStatuses } from '../orders/order-transition';
import { ADMIN_ORDER_NOTE_PREFIX } from '../orders/customer-cancel-reason';
import { actorAllowedTransitions, actorTransitionBlock, seesFullOrderPhones, type OrderActor } from './order-actor-transitions';
import { ADMIN_LATE_PAYMENT_REF, COD_RETURN_UNVERIFIED_REF, HELD_RETURN_UNVERIFIED_REF, recordLatePaymentRefund } from '../orders/refund-queue';
import { formatVnd } from '../orders/refund-destination';
import { RbacService } from '../staff/rbac/rbac.service';
import { GomdonOrderService } from '../integrations/gomdon/gomdon-order.service';
import { GomdonClient } from '../integrations/gomdon/gomdon.client';
import { MerchantFulfilmentService } from '../merchant/merchant-fulfilment.service';
import { ImageResizeService } from '../catalog/image-resize.service';
import { markCardPricesChanged } from '../catalog/card-price-signal';
import { losesPartnerStore } from '../merchant/partner-store';
import { throwIfLockBusy } from '../../common/lock-busy';
import { storedThumbnailOf } from '../../common/public-image';
import { GOMDON_RECYCLING_TOGGLE_KEY } from '../integrations/gomdon/gomdon-config';
import { computeWastePublicFlags } from '../waste-exchange/core/waste-public-config';
import { findOverdueCancelledIds, latestCancellations, orderGuestSource } from './admin-order-ops';
import { pendingPaymentDeadlines, readPendingPaymentTtlHours } from '../orders/pending-payment-ttl';
import { ORDER_DELETE_FLAG, orderDeleteBlocks, recentTransferCancels } from '../orders/order-delete';
import { findStuckOrderIds, readStuckOrderDays, stuckDaysByOrder } from '../orders/stuck-orders';
import { isPartnerPrepaid, partnerAutoCancelAt } from '../orders/partner-prepaid';
import { paymentUnlinkedHoldOverWhere } from '../orders/pending-payment-hold';
import { holdUntilNotHeldWhere, ttlNotHeldWhere } from '../orders/night-transfer-hold';
import {
  ADMIN_SEARCH_USER_CAP,
  BANK_TRANSFER_TO_CONFIRM_WHERE,
  buildAdminOrderWhere,
  ENTRY_SOURCE_OPTIONS_MAX,
  findSearchUserIds,
  NO_ENTRY_SOURCE,
  NO_SUCH_STOREFRONT_ID,
  FLASH_ORDER_WHERE,
  normalizeAdminOrderSearch,
  ORDERS_FLASH_FILTER_KEY,
  OVERDUE_CANCELLED_ID_CAP,
  recipientPhoneVariants,
  searchPhone,
  type AdminOrderFilterInput,
  type InvoiceFilter,
  type OrderListExtra,
  type PancakeFilter,
  type RecyclingFilter,
} from './admin-order-filter';
import { orderCsvChunks, userCsvChunks } from './admin-export';
import { GMV_ORDER_SQL, REVENUE_ORDER_SQL } from './admin-revenue';
import { couponRoiBatch, ZERO_COUPON_ROI } from './coupon-roi';
import { NEW_CUSTOMER_SQL, sourceLabel } from './admin-source-report';
import { redactConfigRows, redactValueForKey, restoreRedactedSecrets } from './config-redaction';
import { isDeadConfigKey } from '../system-config/dead-config-keys';
import { ZALO_LINK_TESTER_IDS_KEY } from '../system-config/zalo-link-public';
import { configPartnerKeys, hasAdminConfigRule, validateAdminConfigValue } from './admin-config-rules';
import {
  DEALER_PRICE_CSV_MAX_ROWS,
  classifyDealerPrices,
  DEALER_MAX_DISCOUNT_KEY,
  DEFAULT_DEALER_MAX_DISCOUNT,
  dealerPriceRowsFromJson,
  parseDealerPriceCsv,
  publicPreview,
} from './dealer-price-import';
import { normalizeCouponCode } from '../coupons/coupons.service';
import { recordUserAdminEvent } from '../../common/user-admin-events';
import { LAST_ADMIN_MESSAGE, assertAnotherActiveAdmin, lockAdminRoster } from '../../common/admin-roster';
import { STAFF_PERMISSIONS, isStaffPermission } from '../../common/staff-permissions';
import {
  CONSIGNMENT_PENDING_LINK_WHERE,
  PANCAKE_CODE_CHANGED,
  type MerchantReviewSeen,
  describePancakeLinks,
  linkTubuFulfilledVariation,
  seenValue,
  unlinkTubuFulfilledVariation,
} from '../merchant/merchant-pancake-link';
import {
  MERCHANT_PRODUCT_ALREADY_REVIEWED,
  MERCHANT_PRODUCT_CONTENT_CHANGED,
  MERCHANT_PRODUCT_EDIT_STALE,
  PENDING_MERCHANT_PRODUCT_WHERE,
} from '../merchant/merchant-product-review';
import { startOfVnDay } from '../../common/vn-time';
import { loadCampaignOps } from './campaign-ops';
import { loadCampaignWatch } from './campaign-watch';
import { loadCommandCenter } from './command-center';
import { ReviewImageAssessmentService } from '../reviews/review-image-assessment.service';
import { activeRemovals, matchOf, reviewIdsWithRemovals, suspectReviewIds, type ReviewMatchFilter } from './review-image-moderation';
import { hideFlowerCardInNote, maskPhone, maskPhoneKeepLast3, maskVnPhonesInText } from '../../common/mask-pii';
import { staffNoteViews } from './order-staff-note.service';
import { flashAddBlock } from '../flash-sale/flash-sale-messages';
import { flashHiddenReason, readFlashBounds } from '../flash-sale/flash-hidden';
import { variationHiddenReason } from '../cart/sellable';
import { isStaffOwnOrder } from '../../common/staff-own-order';
import { invoiceIssuedDedupeKey, vatInvoiceUrlError } from '../../common/vat-invoice-url';
import {
  actorLabel,
  actorUserId,
  assertClaimUsageLimit,
  assertCouponInput,
  assertListable,
  assertNotOwnCoupon,
  assertStaffCouponCaps,
  assertNotDisabledByAdmin,
  assertStaffCreatedCoupons,
  assertStaffDailyBudget,
  cleanCouponTitle,
  loadStaffCouponCaps,
  parseCouponInstant,
  staffCouponExposure,
  SYSTEM_ACTOR,
  type CouponActor,
  type CouponListStatus,
  type StaffCouponCaps,
} from './coupon-input-rules';


function reviewConflict(code: string, message: string) {
  return new ConflictException({ statusCode: 409, error: 'Conflict', code, message });
}

/** `data:<md5 10 ký tự>` do pendingImageRefs trả cho ảnh base64 thành đường dẫn route admin; URL và đường dẫn công khai giữ nguyên. */
function adminProductImageRef(productId: string, source: 'product' | 'draft', slot: 'thumb' | number, tag: string | null): string | null {
  if (!tag) return null;
  return tag.startsWith('data:') ? `/admin/merchant-products/${productId}/images/${source}/${slot}?v=${tag.slice(5)}` : tag;
}

function staleEditReview() {
  return reviewConflict(
    MERCHANT_PRODUCT_EDIT_STALE,
    'Bản sửa này vừa được xử lý hoặc đối tác vừa sửa tiếp nên không còn là bản bạn đang xem.',
  );
}

function productContentChanged() {
  return reviewConflict(
    MERCHANT_PRODUCT_CONTENT_CHANGED,
    'Đối tác vừa sửa sản phẩm này (tên, mô tả, ảnh hoặc giá) sau lần bạn mở danh sách. Hãy xem lại nội dung mới rồi mới duyệt.',
  );
}

function productAlreadyReviewed(status: string | null | undefined) {
  const what =
    status === 'APPROVED'
      ? 'Sản phẩm này đã được admin khác duyệt xuất bản.'
      : status === 'REJECTED'
        ? 'Sản phẩm này đã được admin khác từ chối. Chỉ duyệt lại được khi đối tác sửa và gửi lại.'
        : 'Sản phẩm này vừa được xử lý ở nơi khác nên không còn ở hàng chờ duyệt.';
  return reviewConflict(MERCHANT_PRODUCT_ALREADY_REVIEWED, what);
}

/** `expectedUpdatedAt` admin gửi lên thành mốc thời gian; trống = không gửi, ngày giờ sai = 400. */
function seenVersionTime(value: string | null | undefined): number | undefined {
  const raw = seenValue(value);
  if (raw === undefined) return undefined;
  const time = new Date(raw).getTime();
  if (Number.isNaN(time)) throw new BadRequestException('expectedUpdatedAt phải là ngày giờ hợp lệ (ISO 8601).');
  return time;
}

function pancakeCodeChanged(current: string | null) {
  return new ConflictException({
    statusCode: 409,
    error: 'Conflict',
    code: PANCAKE_CODE_CHANGED,
    message: `Đối tác vừa đổi mã Pancake của sản phẩm này${current ? ` sang ${current}` : ''}, khác với mã bạn đang xem. Hãy xem lại sản phẩm sẽ bị chuyển rồi mới duyệt.`,
  });
}

/**
 * Nút "Đã nhận tiền" (confirmOrderPayment) có tác dụng: đơn lẻ chuyển khoản còn UNPAID và chưa huỷ/trả.
 * Đơn đại lý đi panel riêng (DealerPaymentPanel / confirmDealerOrderPayment).
 */
/** `shippingAddress.flower` của đơn hoa: che SĐT người nhận và ẩn lời chúc (tin nhắn riêng), giữ tên, ngày và khung giờ giao để xử lý đơn. */
function maskFlowerOf(flower: unknown): { flower?: Record<string, unknown> } {
  if (!flower || typeof flower !== 'object' || Array.isArray(flower)) return {};
  const f = flower as Record<string, unknown>;
  const rec = f.recipient && typeof f.recipient === 'object' ? (f.recipient as Record<string, unknown>) : null;
  return {
    flower: {
      ...f,
      ...(rec ? { recipient: { ...rec, ...(typeof rec.phone === 'string' ? { phone: maskPhoneKeepLast3(rec.phone) } : {}) } } : {}),
      ...(typeof f.cardMessage === 'string' && f.cardMessage !== '' ? { cardMessage: '[đã ẩn]' } : {}),
    },
  };
}

/** Che SĐT khách/người nhận và số dạng SĐT trong ghi chú/cảnh báo của một dòng danh sách đơn (người xem không phải ADMIN/CSKH/KHO). */
export function maskOrderPhones<
  T extends {
    user?: { phone: string | null } | null;
    shippingAddress?: unknown;
    note?: string | null;
    endCustomerKey?: string | null;
    guestPhone?: string | null;
    recyclingNote?: string | null;
    gomdonAlerts?: { message: string }[];
    cancellation?: { note: string | null } | null;
    staffNote?: { note: string } | null;
  },
>(o: T): T {
  const addr = o.shippingAddress && typeof o.shippingAddress === 'object' ? (o.shippingAddress as Record<string, unknown>) : null;
  return {
    ...o,
    ...(o.user ? { user: { ...o.user, phone: o.user.phone ? maskPhoneKeepLast3(o.user.phone) : o.user.phone } } : {}),
    ...(addr ? { shippingAddress: { ...addr, ...(typeof addr.phone === 'string' ? { phone: maskPhoneKeepLast3(addr.phone) } : {}), ...maskFlowerOf(addr.flower) } } : {}),
    ...(o.note ? { note: hideFlowerCardInNote(maskVnPhonesInText(o.note)) } : {}),
    ...(o.endCustomerKey ? { endCustomerKey: maskPhoneKeepLast3(o.endCustomerKey) } : {}),
    ...(o.guestPhone ? { guestPhone: maskPhoneKeepLast3(o.guestPhone) } : {}),
    ...(o.cancellation?.note ? { cancellation: { ...o.cancellation, note: maskVnPhonesInText(o.cancellation.note) } } : {}),
    ...(o.recyclingNote ? { recyclingNote: maskVnPhonesInText(o.recyclingNote) } : {}),
    ...(o.staffNote ? { staffNote: { ...o.staffNote, note: maskVnPhonesInText(o.staffNote.note) } } : {}),
    ...(o.gomdonAlerts ? { gomdonAlerts: o.gomdonAlerts.map((a) => ({ ...a, message: maskVnPhonesInText(a.message) })) } : {}),
  };
}

type PaymentFlagFacts = { type: string; paymentMethod: string; paymentStatus: string; status: OrderStatus; shippedAt: Date | null };

/**
 * Đơn chuyển khoản, hoặc đơn khách đã đổi chuyển khoản sang COD khi hàng chưa rời kho (`codSwitched`): khách vẫn chuyển khoản thì Kế toán xác nhận
 * được, đơn trở lại chuyển khoản đã trả (OrderStatusService.markPaid) hay thành khoản hoàn khi đơn đã huỷ.
 */
const takesTransfer = (o: PaymentFlagFacts, codSwitched: boolean) =>
  o.paymentMethod === 'BANK_TRANSFER' || (codSwitched && o.paymentMethod === 'COD' && beforeHandover(o));

function canAdminConfirmRetailPayment(o: PaymentFlagFacts, codSwitched = false) {
  return (
    o.type !== 'DEALER' &&
    takesTransfer(o, codSwitched) &&
    o.paymentStatus === 'UNPAID' &&
    o.status !== 'CANCELLED' &&
    o.status !== 'RETURNED'
  );
}

/**
 * Nút "Ghi nhận tiền về muộn": đơn lẻ chuyển khoản đã huỷ/trả mà chưa từng ghi nhận tiền — admin đối soát sao kê thấy
 * khách chuyển sau khi huỷ thì ghi một khoản hoàn vào hàng đợi Hoàn tiền khách (D2).
 */
function canAdminRecordLatePayment(o: PaymentFlagFacts, codSwitched = false) {
  return (
    o.type !== 'DEALER' &&
    takesTransfer(o, codSwitched) &&
    o.paymentStatus === 'UNPAID' &&
    (o.status === 'CANCELLED' || o.status === 'RETURNED')
  );
}

/**
 * Phiên khách vãng lai: mỗi thiết bị chưa đăng nhập tự tạo một user `guest_<deviceId>` không SĐT (AuthService.loginAsGuest).
 * Nâng cấp lên tài khoản thật thì zaloId đổi hoặc có SĐT nên rời nhóm này. Không xoá, chỉ tách khỏi số "người dùng".
 */
export const GUEST_USER_WHERE: Prisma.UserWhereInput = { role: 'CUSTOMER', phone: null, zaloId: { startsWith: 'guest_' } };
/**
 * Bù của GUEST_USER_WHERE trừ dòng đã gộp: mọi tài khoản admin quản lý (nhân viên, CTV, tài khoản Email kể cả SĐT chưa xác minh). Danh sách, file
 * xuất và số "người dùng" ở dashboard admin đếm tập này. Dòng đã gộp (dòng khách đã gộp, dòng bí danh đăng nhập Email của tài khoản đã gắn Zalo)
 * không phải người riêng nên bị loại. KHÁC luật "user thật" nhận quà (`REAL_USER_WHERE` ở common/real-user.ts), nên không mang tên đó.
 * Viết rõ từng nhánh vì NOT(... zaloId LIKE ...) trên zaloId NULL ra NULL và làm tài khoản đã ẩn danh biến mất.
 */
export const NON_GUEST_USER_WHERE: Prisma.UserWhereInput = {
  mergedIntoId: null,
  OR: [{ role: { not: 'CUSTOMER' } }, { phone: { not: null } }, { zaloId: null }, { NOT: { zaloId: { startsWith: 'guest_' } } }],
};

/** Dòng bí danh giữ khoá đăng nhập Email của tài khoản đã gắn Zalo (W75-01): không phải người riêng, kể cả khi danh sách kèm khách. */
const NOT_EMAIL_ALIAS_WHERE: Prisma.UserWhereInput = { OR: [{ mergedIntoId: null }, { NOT: { zaloId: { startsWith: 'email_' } } }] };

/** Tập người dùng của danh sách và file xuất: mặc định chỉ tài khoản thật, `includeGuests` thêm phiên khách vãng lai. */
export function adminUserListWhere(search?: string, includeGuests = false): Prisma.UserWhereInput | undefined {
  const searchWhere = adminUserSearchWhere(search);
  if (includeGuests) return searchWhere ? { AND: [NOT_EMAIL_ALIAS_WHERE, searchWhere] } : NOT_EMAIL_ALIAS_WHERE;
  return searchWhere ? { AND: [NON_GUEST_USER_WHERE, searchWhere] } : NON_GUEST_USER_WHERE;
}

/** Ô tìm người dùng: SĐT (cả +84/84), tên có hoặc không dấu, hoặc đúng id. `%`/`_` khớp đúng nghĩa đen. */
export function adminUserSearchWhere(search?: string): Prisma.UserWhereInput | undefined {
  const s = search?.trim();
  if (!s) return undefined;
  const like = escapePrismaLike(s);
  const phone = searchPhone(s);
  const folded = escapePrismaLike(foldVietnamese(s));
  return {
    OR: [
      { phone: { contains: like } },
      ...(phone && phone !== s ? [{ phone: { contains: phone } }] : []),
      { fullName: { contains: like, mode: 'insensitive' } },
      ...(folded ? [{ fullNameSearch: { contains: folded } }] : []),
      { id: s },
    ],
  };
}

/**
 * Khoản hoàn của đơn cho danh sách/chi tiết đơn admin (nhãn "Đang hoàn tiền", dòng khoản hoàn ở ngăn kéo). Không gồm
 * tài khoản ngân hàng: nhân viên CSKH/kho cũng xem danh sách này. DISMISSED không phải tiền Tubu nợ khách.
 */
const ORDER_LIST_REFUNDS = {
  where: { status: { not: 'DISMISSED' } },
  orderBy: { createdAt: 'asc' },
  select: { id: true, kind: true, method: true, status: true, amount: true, createdAt: true, completedAt: true },
} satisfies Prisma.Order$customerRefundsArgs;

export const DEALER_APPLICATION_IMAGE_COLUMNS = {
  cccdFront: 'cccdFrontUrl',
  cccdBack: 'cccdBackUrl',
  storeFront: 'storeFrontUrl',
} as const;
export type DealerApplicationImageField = keyof typeof DEALER_APPLICATION_IMAGE_COLUMNS;

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);
  /** Lần cuối ghi cảnh báo tập id tự huỷ quá hạn chạm trần: ô đếm gọi lại mỗi lần mở tab Đơn hàng, chỉ cần nhắc vận hành thưa. */
  private overdueCapWarnedAt = 0;
  private readonly userCounts = new TtlMemo<number>(60_000);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly loyalty: LoyaltyService,
    private readonly affiliate: AffiliateService,
    private readonly notifications: NotificationsService,
    private readonly reversal: OrderReversalService,
    private readonly orderStatus: OrderStatusService,
    private readonly rbac: RbacService,
    private readonly gomdonOrder: GomdonOrderService,
    private readonly gomdonClient: GomdonClient,
    private readonly fulfilment?: MerchantFulfilmentService,
    private readonly imageResize?: ImageResizeService,
    private readonly imageAssessments?: ReviewImageAssessmentService,
  ) {}

  /**
   * Lịch sử đổi trạng thái của một đơn — ai đổi, từ đâu sang đâu, lúc nào.
   *
   * Có bảng mà không có đường đọc thì vẫn phải vào DB bằng SQL mỗi lần cần tra.
   */
  async orderStatusHistory(orderCode: string, viewer: OrderActor = { role: 'ADMIN' }) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: orderCode }, { code: orderCode }] },
      select: { id: true, code: true },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
    const rows = await this.prisma.orderStatusHistory.findMany({
      where: { orderId: order.id },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    const actorIds = [...new Set(rows.map((r) => r.actorId).filter((id): id is string => !!id))];
    const actors = actorIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, fullName: true, phone: true },
        })
      : [];
    const actorMap = new Map(actors.map((a) => [a.id, a]));
    const full = seesFullOrderPhones(viewer);
    return {
      orderCode: order.code,
      history: rows.map((r) => {
        const actor = r.actorId ? (actorMap.get(r.actorId) ?? null) : null;
        return {
          ...r,
          note: !full && r.note ? maskVnPhonesInText(r.note) : r.note,
          actor: !full && actor ? { ...actor, phone: actor.phone ? maskPhoneKeepLast3(actor.phone) : actor.phone } : actor,
        };
      }),
    };
  }

  // ── Dealer applications ──
  async listDealerApplications(status: string | undefined, page: number, limit: number, order?: 'asc' | 'desc') {
    const where = status ? { status: status as never } : {};
    const [items, total] = await this.prisma.$transaction([
      this.prisma.dealerApplication.findMany({
        where,
        select: DEALER_APPLICATION_LIST_SELECT,
        // Hàng chờ duyệt (PENDING) web gửi order=asc — hồ sơ cũ nhất lên đầu.
        orderBy: { createdAt: order ?? 'desc' },
        ...skipTake(page, limit),
      }),
      this.prisma.dealerApplication.count({ where }),
    ]);
    // Ảnh có thể là base64 hàng trăm KB: danh sách chỉ báo có/không (xoá tài khoản đặt ảnh về chuỗi rỗng), ảnh lấy từng tấm qua dealerApplicationImage.
    const flagRows = items.length
      ? await this.prisma.$queryRaw<{ id: string; hasCccdFront: boolean; hasCccdBack: boolean; hasStoreFront: boolean }[]>`
          SELECT "id",
            COALESCE("cccdFrontUrl", '') <> '' AS "hasCccdFront",
            COALESCE("cccdBackUrl", '') <> '' AS "hasCccdBack",
            COALESCE("storeFrontUrl", '') <> '' AS "hasStoreFront"
          FROM "dealer_applications"
          WHERE "id" IN (${Prisma.join(items.map((a) => a.id))})`
      : [];
    const flags = new Map(flagRows.map((r) => [r.id, r]));
    // Duyệt hồ sơ không xoá dấu thu hồi CTV (đại lý bị hạ rồi duyệt lại vẫn không rút được hoa hồng cũ): báo ra để người duyệt biết trước.
    const applicantIds = [...new Set(items.map((a) => a.userId))];
    const revoked = applicantIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: applicantIds }, affiliateRevokedAt: { not: null } }, select: { id: true } })
      : [];
    const revokedIds = new Set(revoked.map((u) => u.id));
    const data = items.map((a) => ({
      ...a,
      hasCccdFront: flags.get(a.id)?.hasCccdFront ?? false,
      hasCccdBack: flags.get(a.id)?.hasCccdBack ?? false,
      hasStoreFront: flags.get(a.id)?.hasStoreFront ?? false,
      applicantAffiliateRevoked: revokedIds.has(a.userId),
    }));
    return paginated(data, page, limit, total);
  }

  /** Một ảnh của hồ sơ đại lý: ảnh base64 trả byte, ảnh host upload (Cloudinary) trả URL để web tự hiện. */
  async dealerApplicationImage(
    id: string,
    field: DealerApplicationImageField,
  ): Promise<{ kind: 'data'; mime: string; data: Buffer } | { kind: 'url'; url: string }> {
    const column = DEALER_APPLICATION_IMAGE_COLUMNS[field];
    if (!column) throw new NotFoundException('Không tìm thấy ảnh.');
    const app = await this.prisma.dealerApplication.findUnique({ where: { id }, select: { [column]: true } });
    const value = (app as Record<string, string | null> | null)?.[column];
    if (!value) throw new NotFoundException('Không tìm thấy ảnh.');
    const decoded = decodeServedImage(value);
    if (decoded) return { kind: 'data', ...decoded };
    if (isUploadedMediaUrl(value)) return { kind: 'url', url: value };
    throw new NotFoundException('Không tìm thấy ảnh.');
  }

  async reviewDealerApplication(
    adminId: string,
    id: string,
    approve: boolean,
    tierId?: string,
    reason?: string,
  ) {
    const app = await this.prisma.dealerApplication.findUnique({ where: { id }, select: DEALER_APPLICATION_LIST_SELECT });
    if (!app) throw new NotFoundException('Không tìm thấy đơn đăng ký.');
    if (app.status !== 'PENDING') throw new BadRequestException('Đơn đã được xử lý.');

    if (approve) {
      if (!tierId) throw new BadRequestException('Cần chọn bậc đại lý khi duyệt.');
      const tier = await this.prisma.dealerTier.findUnique({ where: { id: tierId } });
      if (!tier) throw new BadRequestException('Bậc đại lý không tồn tại.');
      // Atomic guard status='PENDING' TRONG transaction — chống 2 admin duyệt cùng đơn
      // (check status ở ngoài chỉ để trả lỗi rõ ràng, không đủ chống race: cả 2 request có thể
      // đọc PENDING trước khi bên nào ghi xong). Không guard → user.update DEALER chạy 2 lần
      // (idempotent nhưng có thể ghi đè dealerTierId của admin thắng race sau).
      let applicantPhone: string | null = null;
      await this.prisma.$transaction(async (tx) => {
        // Duyệt đổi vai trò người nộp sang DEALER: người nộp là admin thì đây cũng là một lần hạ quyền admin.
        await lockAdminRoster(tx);
        // Gian hàng của người nộp khoá trước dòng users (cùng thứ tự với thu hồi đại lý và ẩn danh tài khoản), nếu không bên ghi
        // users trước rồi đợi gian hàng sẽ deadlock với bên giữ gian hàng rồi đợi users.
        const ownerStores = await tx.$queryRaw<{ id: string; type: string; isPartner: boolean }[]>`
          SELECT "id", "type"::text AS "type", "isPartner" FROM "storefronts" WHERE "ownerUserId" = ${app.userId} ORDER BY "id" FOR UPDATE`;
        // Rồi tới dòng users (FOR UPDATE) TRƯỚC mọi ghi vào hồ sơ: người nộp chưa có gian hàng thì không có dòng gian hàng nào để
        // khoá, mà bên ghi hồ sơ rồi đợi users sẽ deadlock với ẩn danh tài khoản (giữ users rồi ghi hồ sơ).
        // NO KEY UPDATE (không phải FOR UPDATE): FOR UPDATE đợi FOR KEY SHARE của khoá ngoại (đơn người nộp đang đặt qua slug của mình
        // giữ KEY SHARE rồi đợi gian hàng mà ta đang giữ ⇒ 40P01), còn NO KEY UPDATE vẫn chặn ẩn danh và các ghi khác vào users.
        const [applicant] = await tx.$queryRaw<{ role: string; isBlocked: boolean; metadata: unknown; phone: string | null; zaloId: string | null; staffPermissions: string[] | null }[]>`
          SELECT "role"::text AS "role", "isBlocked", "metadata", "phone", "zaloId", "staffPermissions"::text[] AS "staffPermissions" FROM "users" WHERE "id" = ${app.userId} FOR NO KEY UPDATE`;
        if (!applicant || applicant.isBlocked) {
          throw new BadRequestException('Tài khoản người nộp đã bị khoá hoặc đã xoá — không thể duyệt hồ sơ đại lý.');
        }
        if (applicant.role === 'ADMIN') {
          if (app.userId === adminId) {
            throw new BadRequestException('Không thể tự duyệt hồ sơ đại lý của chính mình — nhờ một quản trị viên khác thực hiện.');
          }
          await assertAnotherActiveAdmin(tx, app.userId, LAST_ADMIN_MESSAGE.dealer);
        }
        if (applicant.role === 'CUSTOMER' && isOtpOnlyAccount(applicant)) throw new BadRequestException(OTP_ONLY_ROLE_MESSAGE);
        applicantPhone = applicant.phone;
        // Nhóm việc CSKH/KHO chỉ có nghĩa với STAFF: rời STAFF thì gỡ, như setUserRole.
        const droppedPerms = applicant.staffPermissions ?? [];
        const flipped = await tx.dealerApplication.updateMany({
          where: { id, status: 'PENDING' },
          data: { status: 'APPROVED', reviewedBy: adminId, reviewedAt: new Date() },
        });
        if (flipped.count === 0) throw new BadRequestException('Đơn đã được xử lý.');
        await tx.user.update({
          where: { id: app.userId },
          // Merge vào metadata đọc từ dòng đã khoá — KHÔNG ghi đè (giữ segments/onboardedAt từ onboarding quiz, kể cả ghi chen vừa xong).
          data: {
            role: 'DEALER',
            ...(droppedPerms.length ? { staffPermissions: [] } : {}),
            metadata: { ...((applicant.metadata as Record<string, unknown> | null) ?? {}), dealerTierId: tierId } as Prisma.InputJsonObject,
          },
        });
        if (droppedPerms.length) {
          await recordUserAdminEvent(tx, { userId: app.userId, kind: 'STAFF_PERMISSIONS', from: droppedPerms.join(','), to: '', actorId: adminId });
        }
        await tx.storefront.updateMany({ where: { ownerUserId: app.userId, type: { not: 'BRAND' } }, data: { isPartner: true } });
        for (const store of ownerStores) {
          if (store.type === 'BRAND' || store.isPartner) continue;
          await recordUserAdminEvent(tx, { userId: app.userId, kind: 'STOREFRONT_PARTNER', from: 'false', to: 'true', reason: store.id, actorId: adminId });
        }
      }, { maxWait: 15_000, timeout: 60_000 }).catch(throwIfLockBusy);
      this.imageResize?.invalidateRegistry();
      // Như setUserRole: grant STAFF/ADMIN còn hiệu lực sẽ được applyGrants nâng lại ở lần refresh token kế tiếp (chỉ nâng, không hạ).
      const revoked = applicantPhone
        ? await this.rbac.revokeGrantsAbove(applicantPhone, 'DEALER').catch((err) => {
            this.logger.error(`revokeGrantsAbove lỗi khi duyệt đại lý ${id}: ${safeErrorText(err)}`);
            return 0;
          })
        : 0;
      if (revoked > 0) this.logger.warn(`Admin ${adminId} duyệt đại lý ${id} → thu hồi ${revoked} grant xếp hạng cao hơn DEALER.`);
    } else {
      const flipped = await this.prisma.dealerApplication.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'REJECTED', reviewedBy: adminId, reviewedAt: new Date(), rejectionReason: reason },
      });
      if (flipped.count === 0) throw new BadRequestException('Đơn đã được xử lý.');
    }
    // SELLER-12: người đăng ký nhận kết quả (kèm lý do khi từ chối) thay vì phải tự mở lại trang để đoán.
    const tierName = approve && tierId
      ? (await this.prisma.dealerTier.findUnique({ where: { id: tierId }, select: { name: true } }))?.name ?? ''
      : '';
    await this.notifications
      .notify(app.userId, approve ? 'DEALER_APPLICATION_APPROVED' : 'DEALER_APPLICATION_REJECTED', {
        tier: tierName,
        reason: reason?.trim() || 'Hồ sơ chưa đủ điều kiện',
      })
      .catch((e: unknown) => this.logger.warn(`Báo kết quả hồ sơ đại lý ${id} lỗi: ${safeErrorText(e)}`));
    return this.prisma.dealerApplication.findUnique({ where: { id }, select: DEALER_APPLICATION_LIST_SELECT });
  }

  /**
   * Không có ô tìm kiếm thì đếm bằng SQL literal: Prisma gửi `role = CAST($1 ...) AND "zaloId" LIKE $2` dạng tham số nên
   * planner không chứng minh được partial index users_guest_idx (điều kiện GUEST_USER_WHERE), chỉ SQL literal mới dùng nó.
   */
  private async countGuestUsers(searchWhere?: Prisma.UserWhereInput): Promise<number> {
    if (searchWhere) return this.prisma.user.count({ where: { AND: [GUEST_USER_WHERE, searchWhere] } });
    const rows = await this.prisma.$queryRaw<{ n: bigint | number }[]>`
      SELECT count(*) AS n FROM users WHERE role = 'CUSTOMER' AND phone IS NULL AND "zaloId"::text LIKE 'guest_%'`;
    return Number(rows[0]?.n ?? 0);
  }

  // ── Users & orders ──
  async listUsers(page: number, limit: number, search?: string, includeGuests = false) {
    const searchWhere = adminUserSearchWhere(search);
    const where = adminUserListWhere(search, includeGuests);
    // Đếm cả bảng users mỗi lượt mở/lật trang là lượt quét tuần tự chỉ để vẽ số tổng; cache 60 giây theo đúng bộ lọc
    // (đổi trang hay limit không đổi khoá). Số tổng có thể cũ tới một TTL, danh sách thì luôn đọc mới.
    const filterKey = `${includeGuests ? 'g' : 'r'}:${search?.trim() ?? ''}`;
    const [items, total, guestCount] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(page, limit),
        select: {
          id: true, zaloId: true, phone: true, fullName: true, role: true,
          pointsBalance: true, pointsConvertedBalance: true, pointsMarketplaceBalance: true, walletBalance: true, tierId: true, createdAt: true,
          isBlocked: true, blockedAt: true, blockedReason: true,
        },
      }),
      this.userCounts.get(`total:${filterKey}`, () => this.prisma.user.count({ where })),
      this.userCounts.get(`guest:${search?.trim() ?? ''}`, () => this.countGuestUsers(searchWhere)),
    ]);
    // Số tổng nhớ có thể cũ hơn danh sách vừa đọc: không để nó nhỏ hơn số dòng đã chắc chắn tồn tại tới trang này.
    // Trang rỗng (vượt cuối) không chứng minh gì về số dòng nên giữ số đếm.
    const seen = items.length > 0 ? (page - 1) * limit + items.length : 0;
    return { ...paginated(items, page, limit, Math.max(total, seen)), guestCount };
  }

  // ── Tra cứu cho ô chọn (thay nhập ID thô) + màn duyệt đánh giá / gói định kỳ (C-092) ──

  /**
   * Tìm sản phẩm kèm biến thể cho ô chọn của admin (Flash Sale cần Variation ID, Content Kit cần Product ID).
   * Khớp tên không dấu (cột nameSearch có index trigram), slug hoặc SKU; KHÔNG lọc isActive để admin thấy cả
   * hàng đang ẩn — cờ isActive đi kèm để ô chọn cảnh báo. Tối đa 20 sản phẩm.
   */
  async searchProducts(raw: string) {
    const q = raw.trim();
    if (q.length < 2) return [];
    const folded = escapePrismaLike(foldVietnamese(q));
    const products = await this.prisma.product.findMany({
      where: {
        OR: [
          { nameSearch: { contains: folded } },
          { slug: { contains: folded.replace(/ /g, '-') } },
          { variations: { some: { sku: { contains: escapePrismaLike(q), mode: 'insensitive' } } } },
        ],
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      take: 20,
      select: {
        id: true,
        name: true,
        slug: true,
        brand: true,
        thumbnail: true,
        isActive: true,
        approvalStatus: true,
        variations: {
          orderBy: VARIATION_ORDER_BY,
          select: { id: true, name: true, sku: true, retailPrice: true, salePrice: true, stock: true, isActive: true },
        },
      },
    });
    return products.map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      brand: p.brand,
      thumbnail: p.thumbnail,
      isActive: p.isActive,
      approvalStatus: p.approvalStatus,
      variations: p.variations.map((v) => ({
        id: v.id,
        name: v.name,
        sku: v.sku,
        price: v.salePrice ?? v.retailPrice,
        stock: v.stock,
        isActive: v.isActive,
        // Lý do Giờ vàng từ chối thêm tay biến thể này (cùng hàm, cùng thứ tự với `FlashSaleService.addItem`); null = thêm được.
        flashBlock: flashAddBlock({ retailPrice: v.retailPrice, salePrice: v.salePrice, isActive: v.isActive, product: { approvalStatus: p.approvalStatus } }),
      })),
    }));
  }

  /** Nhãn "Sản phẩm · Biến thể (SKU)" cho các Variation ID đã lưu (vd danh sách mặt hàng của đợt Flash Sale). */
  async lookupVariations(idsCsv: string) {
    const ids = [...new Set(idsCsv.split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 100);
    if (ids.length === 0) return [];
    const rows = await this.prisma.variation.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, name: true, sku: true, productId: true, isActive: true, retailPrice: true, salePrice: true,
        product: { select: { name: true, isActive: true, approvalStatus: true } },
      },
    });
    return rows.map((v) => ({
      id: v.id,
      name: v.name,
      sku: v.sku,
      productId: v.productId,
      productName: v.product.name,
      // Vì sao khách chưa thấy món này theo điều kiện bán (cùng `isSellableVariation`); chưa tính trường hợp giá flash không còn rẻ hơn giá hiện tại. null = không vướng.
      hiddenFromCustomers: variationHiddenReason(v),
    }));
  }

  /** Bậc đại lý để chọn khi duyệt/cấp vai trò DEALER (thay nhập Tier ID). */
  async listDealerTiers() {
    const tiers = await this.prisma.dealerTier.findMany({ orderBy: { minOrderVolume: 'asc' } });
    return tiers.map((t) => ({
      id: t.id,
      name: t.name,
      minOrderVolume: t.minOrderVolume,
      creditLimit: t.creditLimit,
      paymentTerms: t.paymentTerms,
    }));
  }

  /**
   * Danh sách đánh giá cho admin duyệt (kể cả đã ẩn). Ẩn/hiện dùng POST /reviews/:id/visibility sẵn có — nó tính
   * lại điểm sao của sản phẩm, nên không viết lại ở đây.
   */
  async listReviews(page: number, limit: number, visibility?: 'visible' | 'hidden' | 'pending', rating?: number, match?: ReviewMatchFilter, removedOnly = false, unansweredOnly = false, ai?: 'unsuitable' | 'needs_review' | 'any') {
    // Lọc theo mức nghi ngờ ảnh (phân loại bằng chữ) và theo "còn ảnh đã gỡ chưa khôi phục" đi bằng danh sách id, giao nhau khi dùng cả hai.
    let idFilter: string[] | null = null;
    // Nhãn AI (cờ reviews.ai_image_suggest_enabled): bật thì gộp vào cùng hàng chờ, một dòng một đánh giá dù vừa nghi bằng chữ vừa có nhãn. Tắt: bỏ qua hoàn toàn.
    const aiOn = this.imageAssessments ? await this.imageAssessments.isEnabled() : false;
    const aiIds = aiOn && ai ? await this.imageAssessments!.reviewIdsByLabel(ai) : null;
    if (match) idFilter = await suspectReviewIds(this.prisma, match);
    if (aiIds) idFilter = idFilter ? [...new Set([...idFilter, ...aiIds])] : aiIds;
    if (removedOnly) {
      const ids = await reviewIdsWithRemovals(this.prisma);
      idFilter = idFilter ? idFilter.filter((id) => ids.includes(id)) : ids;
    }
    const where: Prisma.ReviewWhereInput = {
      ...(idFilter ? { id: { in: idFilter } } : {}),
      ...(visibility === 'pending'
        ? { awaitingApproval: true }
        : visibility === 'hidden'
          ? { isVisible: false, awaitingApproval: false }
          : visibility === 'visible'
            ? { isVisible: true }
            : {}),
      ...(rating ? { rating } : {}),
      // Hàng chờ trả lời: chỉ đánh giá trong app đang hiện (đánh giá sàn và đánh giá ẩn không nhận trả lời), chưa có câu trả lời.
      ...(unansweredOnly ? { AND: [{ source: 'APP' as const }, { isVisible: true }, { shopReplyText: null }] } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.review.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...skipTake(page, limit),
        select: {
          id: true,
          rating: true,
          comment: true,
          imageVersions: true,
          videoUrl: true,
          isVisible: true,
          isVerified: true,
          createdAt: true,
          ecoTags: true,
          awaitingApproval: true,
          approvedAt: true,
          photoQueuedAt: true,
          photoRewardPoints: true,
          shopReplyText: true,
          shopReplyAt: true,
          helpfulCount: true,
          source: true,
          sourceShopName: true,
          externalAuthorName: true,
          guestAuthorName: true,
          variantLabel: true,
          externalReviewedAt: true,
          user: { select: { id: true, fullName: true, phone: true } },
          product: { select: { id: true, name: true, slug: true, variations: { select: { name: true } } } },
        },
      }),
      this.prisma.review.count({ where }),
    ]);
    const removals = await activeRemovals(this.prisma, items.map((r) => r.id));
    const aiLabels = aiOn ? await this.imageAssessments!.labelsForReviews(items.map((r) => ({ id: r.id, imageVersions: r.imageVersions }))) : null;
    // Ảnh base64 nặng tới ~700 nghìn ký tự/ảnh nên không nhúng trong JSON: trả đường dẫn để trình duyệt tải từng ảnh.
    const data = items.map(({ imageVersions, user, product, ...r }) => ({
      ...r,
      product: { id: product.id, name: product.name, slug: product.slug },
      // Gỡ từng ảnh: `imageKeys[i]` là dấu của ảnh thứ i (gửi lại khi gỡ để không gỡ nhầm ảnh vừa đổi); `match` là mức nghi ngờ ảnh gắn sai sản phẩm.
      imageKeys: imageVersions,
      match: matchOf({ source: r.source, variantLabel: r.variantLabel, product }),
      removedImages: removals.get(r.id) ?? [],
      ...(aiLabels ? { aiImages: aiLabels.get(r.id) ?? [] } : {}),
      // Đánh giá nhập từ sàn không có khách: màn duyệt đọc `user.fullName`/`user.phone` nên trả người viết phía sàn ở cùng chỗ (id rỗng).
      // Khách đặt không đăng nhập: dòng khách chỉ mang tên chung "Khách", nên hiện tên rút gọn của người nhận.
      user: user ? (r.guestAuthorName ? { ...user, fullName: `${r.guestAuthorName} (chưa đăng nhập)` } : user) : { id: '', fullName: `${r.externalAuthorName?.trim() || 'Khách hàng'} (${r.sourceShopName ?? r.source})`, phone: null },
      mediaKey: reviewMediaKey(imageVersions, r.videoUrl),
      images: imageVersions.map((entry, i) => (r.isVisible ? reviewImageRefFromVersion(r.id, i, entry) : reviewAdminImageRefFromVersion(r.id, i, entry))),
    }));
    // Màn "Chưa trả lời" cần biết có hiện ô chọn trả lời hàng loạt không: báo cờ (chỉ khi lọc đó, một lần đọc cấu hình) thay vì để web đoán rồi nhận 404.
    const bulkReplyEnabled = unansweredOnly
      ? (await this.config.get<boolean>(REVIEW_SHOP_REPLY_ENABLED_KEY, false)) === true && (await this.config.get<boolean>(REVIEW_SHOP_REPLY_BULK_ENABLED_KEY, false)) === true
      : undefined;
    return { ...paginated(data, page, limit, total), ...(bulkReplyEnabled === undefined ? {} : { bulkReplyEnabled }) };
  }

  /** Ảnh base64 thứ `index` của một đánh giá (kể cả đã ẩn) cho màn duyệt; chỉ đọc đúng phần tử cần, không kéo cả mảng ảnh. */
  async reviewImage(reviewId: string, index: number): Promise<{ mime: string; data: Buffer }> {
    if (!Number.isInteger(index) || index < 0 || index >= 1000) throw new NotFoundException('Không tìm thấy ảnh.');
    // `?v=` của đường dẫn chỉ để trình duyệt đổi cache, cố ý không đối chiếu: luôn phát ảnh hiện tại; lúc duyệt/hiện lại máy chủ đối chiếu
    // `mediaKey` của dòng admin đang xem nên ảnh khách đổi sau đó không được duyệt mù.
    const rows = await this.prisma.$queryRaw<{ image: string | null }[]>`
      SELECT "images"[${index + 1}::int] AS "image" FROM "reviews" WHERE "id" = ${reviewId}`;
    const decoded = decodeServedImage(rows[0]?.image);
    if (!decoded) throw new NotFoundException('Không tìm thấy ảnh.');
    return decoded;
  }

  /** Gói mua định kỳ để CSKH tra (chỉ xem; khách tự tạm dừng/huỷ trong app). Không trả addressId. */
  async listSubscriptions(page: number, limit: number, status?: 'ACTIVE' | 'PAUSED' | 'CANCELLED', pausedReason?: string) {
    const where: Prisma.SubscriptionWhereInput = status ? { status } : {};
    // `pausedReason` chỉ có nghĩa với gói PAUSED (cột có thể còn sót mã ở gói đã chạy lại/huỷ), nên luôn đi kèm status PAUSED trong AND:
    // `status=ACTIVE&pausedReason=...` ra rỗng thay vì lẫn gói khác. "system" = đã có mã và không phải khách tự dừng; gói dừng từ trước khi có cột (null) không tính.
    if (pausedReason) {
      where.AND = [
        { status: 'PAUSED' },
        pausedReason === 'system' ? { AND: [{ pausedReason: { not: null } }, { pausedReason: { not: 'customer' } }] } : { pausedReason },
      ];
    }
    const [items, total] = await this.prisma.$transaction([
      this.prisma.subscription.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(page, limit),
        select: {
          id: true,
          status: true,
          pausedReason: true,
          quantity: true,
          intervalWeeks: true,
          nextRunAt: true,
          lastOrderId: true,
          createdAt: true,
          user: { select: { id: true, fullName: true, phone: true } },
          variation: { select: { id: true, name: true, sku: true, product: { select: { id: true, name: true } } } },
        },
      }),
      this.prisma.subscription.count({ where }),
    ]);
    return paginated(items, page, limit, total);
  }

  /**
   * Cấp/đổi role cho user theo SĐT — THAY cho script SSH grant-admin.js (không audit, đi ngoài
   * hạ tầng quyền). Gọi qua endpoint @Roles('ADMIN') nên chỉ admin đăng nhập mới chạy được;
   * ghi log ai đổi (adminId) + role cũ→mới. KHÔNG tự tạo user (khác script test): SĐT chưa mở app
   * → NotFound để admin biết đối tác cần đăng nhập Zalo Mini App ít nhất 1 lần trước. SĐT dán từ Zalo (+84…, 84…,
   * có khoảng trắng/chấm) về dạng User.phone đang lưu (0xxxxxxxxx) bằng cùng hàm ô tìm người dùng dùng.
   */
  async setUserRole(
    adminId: string,
    phone: string,
    role: 'CUSTOMER' | 'AFFILIATE' | 'DEALER' | 'STAFF' | 'ADMIN',
    tierId?: string,
    reason?: string,
  ) {
    const normalized = searchPhone(removeInvisible(phone));
    if (!normalized) throw new BadRequestException('Số điện thoại không hợp lệ: chỉ nhập chữ số, ví dụ 0912345678.');
    const dealerTierId = role === 'DEALER' ? tierId?.trim() : undefined;
    // DEALER không bậc → dealerContext trả tier null và đơn CREDIT bỏ qua hạn mức công nợ (C-008); cùng
    // luật với duyệt hồ sơ đại lý: bắt buộc chọn bậc tồn tại, merge vào metadata sẵn có (giữ segments/onboardedAt).
    if (role === 'DEALER') {
      if (!dealerTierId) throw new BadRequestException('Cần chọn bậc đại lý khi cấp vai trò DEALER.');
      const tier = await this.prisma.dealerTier.findUnique({ where: { id: dealerTierId } });
      if (!tier) throw new BadRequestException('Bậc đại lý không tồn tại.');
    }
    // Đọc cấu hình đối soát trước khi mở tx (như setStorePartner): chỉ dùng khi người này được đặt về CUSTOMER/AFFILIATE.
    const partnerCfg = losesPartnerStore('DEALER', role) ? await this.fulfilment?.settlementConfig() : undefined;
    const { updated, previousRole, revoked } = await this.prisma.$transaction(async (tx) => {
      await lockAdminRoster(tx);
      // Thu hồi mọi RoleGrant (STAFF/ADMIN) xếp hạng CAO HƠN role vừa gán, cùng giao dịch với lệnh đổi role: applyGrants (chỉ nâng, chạy ở mỗi
      // lần refresh token) khoá grant của SĐT rồi dòng users và đọc lại grant, nên hoặc thấy grant đã thu hồi, hoặc đợi giao dịch này xong. Lỗi ở đây phải làm
      // hỏng cả lệnh (không được nuốt): role hạ mà grant còn thì lần refresh kế tự nâng lại. Đặt trước lệnh ghi users để thứ tự khoá
      // (grant rồi tới users) trùng addGrant/revokeGrant.
      const revoked = await this.rbac.revokeGrantsAbove(normalized, role, tx);
      const user = await tx.user.findUnique({ where: { phone: normalized } });
      if (!user) throw new NotFoundException(`Không tìm thấy người dùng có SĐT ${normalized} (cần mở Mini App Zalo ≥1 lần).`);
      if (user.phoneVerifiedAt === null) {
        throw new BadRequestException(
          `Số điện thoại ${normalized} chưa được xác minh trên Mini App Zalo — nhờ người dùng mở Mini App Zalo xác minh SĐT trước khi gán vai trò.`,
        );
      }
      const previousRole = user.role;
      if (previousRole === 'CUSTOMER' && role !== 'CUSTOMER' && isOtpOnlyAccount(user)) throw new BadRequestException(OTP_ONLY_ROLE_MESSAGE);
      // Hai cách khoá cả tổ chức ra ngoài, trước đây đều không có gì chặn — và khôi phục thì chỉ
      // còn đường vào thẳng DB bằng SQL. Nút "Thu hồi" trong app nằm ngay trên dòng của chính
      // admin đang đăng nhập, chỉ cần một cú chạm nhầm.
      if (user.id === adminId && role !== 'ADMIN') {
        throw new BadRequestException('Không thể tự hạ quyền của chính mình — nhờ một quản trị viên khác thực hiện.');
      }
      if (previousRole === 'ADMIN' && role !== 'ADMIN') {
        await assertAnotherActiveAdmin(tx, user.id, LAST_ADMIN_MESSAGE.demote);
      }
      // Nhóm việc CSKH/KHO chỉ có nghĩa với STAFF: rời STAFF thì gỡ, lên lại STAFF phải gán lại có chủ đích. Nâng lên STAFF từ vai trò
      // khác cũng bỏ nhóm còn sót (vd. ghi chen lúc bị hạ) để quyền cũ không tự sống lại.
      const droppedPerms = role !== 'STAFF' || previousRole !== 'STAFF' ? (user.staffPermissions ?? []) : [];
      const data: Prisma.UserUpdateInput = {
        role,
        ...(droppedPerms.length ? { staffPermissions: [] } : {}),
      };
      // Gian hàng khoá trước dòng users (cùng thứ tự với checkout); vướng mắc đối tác thì 409 và vai trò không đổi.
      // Đặt về CUSTOMER/AFFILIATE khi người này không vừa rơi từ DEALER/STAFF/ADMIN (vd. lần thu hồi quyền nhân viên bị gian hàng chặn
      // rồi admin đặt lại vai trò) vẫn chuyển gian hàng MERCHANT về CTV: loại này luôn là đối tác và cờ không tắt tay được.
      if (losesPartnerStore('DEALER', role)) {
        if (!this.fulfilment || !partnerCfg) throw new Error('AdminService thiếu MerchantFulfilmentService để thu hồi cờ đối tác.');
        await this.fulfilment.clearPartnerOnRoleLoss(tx, user.id, adminId, partnerCfg, previousRole, {
          spareAdminToggled: !losesPartnerStore(previousRole, role),
        });
      }
      // Tính dấu SAU khi gian hàng đối tác (MERCHANT) đã chuyển về CTV: chủ gian hàng đối tác không hoa hồng vẫn có dấu vết CTV khi về khách.
      Object.assign(data, await affiliateRevocationPatch(tx, user.id, previousRole, role));
      if (dealerTierId) {
        // Gộp dealerTierId vào metadata đọc từ dòng users đã khoá (như duyệt hồ sơ), không phải bản findUnique ở trên: ghi metadata chen
        // giữa (nhóm da, onboardedAt) không bị ghi đè. Khoá users đứng cuối thứ tự khoá, sau gian hàng.
        const [locked] = await tx.$queryRaw<{ metadata: unknown }[]>`
          SELECT "metadata" FROM "users" WHERE "id" = ${user.id} FOR NO KEY UPDATE`;
        data.metadata = { ...((locked?.metadata as Record<string, unknown> | null) ?? {}), dealerTierId } as Prisma.InputJsonObject;
      }
      const updated = await tx.user.update({
        where: { id: user.id },
        data,
        select: { id: true, phone: true, fullName: true, role: true },
      });
      if (previousRole !== role) {
        await recordUserAdminEvent(tx, { userId: user.id, kind: 'ROLE', from: previousRole, to: role, reason, actorId: adminId });
      }
      // Dấu đổi giá trị mà vai trò không đổi (DEALER→DEALER mở lại quyền rút) vẫn phải có dòng sổ: lịch sử vai trò không nói được ai mở lại.
      const markBefore = user.affiliateRevokedAt ?? null;
      const markAfter = 'affiliateRevokedAt' in data ? ((data.affiliateRevokedAt as Date | null | undefined) ?? null) : markBefore;
      if ((markBefore === null) !== (markAfter === null)) {
        await recordUserAdminEvent(tx, {
          userId: user.id,
          kind: 'AFFILIATE_REVOKE',
          from: markBefore?.toISOString() ?? null,
          to: markAfter?.toISOString() ?? null,
          reason,
          actorId: adminId,
        });
      }
      if (droppedPerms.length) {
        await recordUserAdminEvent(tx, {
          userId: user.id,
          kind: 'STAFF_PERMISSIONS',
          from: droppedPerms.join(','),
          to: '',
          reason,
          actorId: adminId,
        });
      }
      return { updated, previousRole, revoked };
    }, { maxWait: 15_000, timeout: 60_000 }).catch(throwIfLockBusy);
    // Vai trò và cờ đối tác quyết định gian hàng của người này có hiện công khai không: danh sách ảnh /img nạp lại, đánh dấu sau commit.
    this.imageResize?.invalidateRegistry();
    if (revoked > 0) {
      this.logger.warn(`Admin ${adminId} đổi role user ${updated.id} (${maskPhone(normalized)}) → thu hồi ${revoked} grant xếp hạng cao hơn ${role}.`);
    }
    this.logger.warn(
      `Admin ${adminId} đổi role user ${updated.id} (${maskPhone(normalized)}): ${previousRole} → ${role}` +
        (dealerTierId ? ` (bậc ${dealerTierId})` : ''),
    );
    return { ok: true, ...updated, previousRole, ...(dealerTierId ? { dealerTierId } : {}) };
  }

  /**
   * KPI tổng quan (ADMINOPS-14). "Doanh thu" là tiền ĐÃ THU: đơn đã thanh toán, hoặc COD đã giao (bưu tá thu hộ),
   * trừ đơn huỷ/trả/đã hoàn và phần đã hoàn của các lần trả một phần. Trước đây cộng mọi đơn CONFIRMED→DELIVERED nên
   * đơn COD chưa giao (có thể bị huỷ/boom) và đơn chưa lên kho cũng thành doanh thu. Giá trị đơn đặt (GMV) và COD chưa
   * thu tách ô riêng; đơn trả hàng có ô riêng.
   */
  /**
   * Gán nhóm việc cho nhân viên (ADMINOPS-10). Chỉ cho tài khoản STAFF: ADMIN đã có mọi quyền, khách thì phải cấp vai
   * trò nhân viên trước. Có hiệu lực ở request kế tiếp (JwtStrategy đọc DB, cache vài giây).
   */
  async setStaffPermissions(adminId: string, userId: string, raw: string[], reason?: string) {
    const unknown = raw.filter((p) => !isStaffPermission(p));
    if (unknown.length) throw new BadRequestException(`Nhóm việc không hợp lệ: ${unknown.join(', ')}.`);
    const perms = STAFF_PERMISSIONS.filter((p) => raw.includes(p));
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true, staffPermissions: true } });
    if (!user) throw new NotFoundException('Không tìm thấy người dùng.');
    if (user.role !== 'STAFF') {
      throw new BadRequestException('Chỉ gán nhóm việc cho tài khoản Nhân viên (STAFF) — cấp vai trò nhân viên trước.');
    }
    // So và ghi sổ theo tập đã sắp xếp: thứ tự lưu là thứ tự STAFF_PERMISSIONS, không trùng thứ tự chữ cái.
    const before = [...user.staffPermissions].sort().join(',');
    const after = [...perms].sort().join(',');
    if (before === after) return { id: userId, staffPermissions: perms, changed: false };
    await this.prisma.$transaction(async (tx) => {
      // Điều kiện role nằm ở lệnh ghi: admin khác hạ tài khoản này chen sau bản đọc ở trên thì nhóm không được ghi lên tài khoản
      // không còn STAFF (cấp lại STAFF sau đó sẽ làm nhóm sống lại).
      const res = await tx.user.updateMany({ where: { id: userId, role: 'STAFF' }, data: { staffPermissions: perms } });
      if (res.count === 0) {
        throw new BadRequestException('Tài khoản vừa đổi vai trò, không còn là Nhân viên — tải lại trang.');
      }
      await recordUserAdminEvent(tx, { userId, kind: 'STAFF_PERMISSIONS', from: before, to: after, reason, actorId: adminId });
    });
    this.logger.warn(`Admin ${adminId} đổi nhóm việc nhân viên ${userId}: [${before}] → [${after}]`);
    return { id: userId, staffPermissions: perms, changed: true };
  }

  /**
   * Huỷ hoa hồng APPROVED chưa chuyển Ví của người đã bị thu hồi quyền CTV: cron chuyển Ví và nút rút đều từ chối người có dấu nên khoản này
   * treo vô thời hạn. Thứ tự khoá hoa hồng rồi dòng người dùng giống `requestPayout`, nên hai đường không deadlock; dấu đọc lại sau khoá
   * nên admin cấp lại CTV chen vào thì lần huỷ này nhận 409 thay vì huỷ tiền của người đã được mở lại quyền rút.
   */
  async forfeitRevokedCommissions(adminId: string, userId: string, rawReason: string): Promise<{ cancelled: number; amount: number }> {
    const reason = rawReason.trim();
    if (reason.length < 3) throw new BadRequestException('Cần ghi lý do huỷ hoa hồng (ít nhất 3 ký tự).');
    const out = await this.prisma
      .$transaction(
        async (tx) => {
          const rows = await tx.$queryRaw<
            { id: string; orderId: string; amount: number; commissionableTotal: number; approvedAt: Date | null; affiliateLinkCode: string | null }[]
          >`
            SELECT "id", "orderId", "amount", "commissionableTotal", "approvedAt",
                   (SELECT o."affiliateLinkCode" FROM "orders" o WHERE o."id" = "commissions"."orderId") AS "affiliateLinkCode"
              FROM "commissions"
            WHERE "affiliateUserId" = ${userId} AND "status" = 'APPROVED' AND "payoutBatchId" IS NULL
            ORDER BY "id" FOR NO KEY UPDATE`;
          const [user] = await tx.$queryRaw<{ affiliateRevokedAt: Date | null }[]>`
            SELECT "affiliateRevokedAt" FROM "users" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
          if (!user) throw new NotFoundException('Không tìm thấy người dùng.');
          if (!user.affiliateRevokedAt) {
            throw new ConflictException('Người này chưa bị thu hồi quyền CTV (hoặc vừa được cấp lại) nên không huỷ được hoa hồng. Tải lại trang.');
          }
          if (rows.length === 0) throw new ConflictException('Không còn hoa hồng chờ rút để huỷ (có thể đã được xử lý). Tải lại trang.');
          const ids = rows.map((r) => r.id);
          const { count } = await tx.commission.updateMany({
            where: { id: { in: ids }, status: 'APPROVED', payoutBatchId: null },
            data: { status: 'REJECTED' },
          });
          if (count !== ids.length) throw new ConflictException('Hoa hồng vừa đổi trạng thái, chưa huỷ gì cả. Tải lại trang rồi thử lại.');
          // Mọi dòng đã khoá vừa đổi REJECTED: số đơn/doanh số của link đi theo dòng hoa hồng sống (affiliate-link-stats.ts).
          for (const r of rows) await debitLinkForRejectedCommission(tx, { ...r, affiliateUserId: userId });
          const amount = rows.reduce((sum, r) => sum + r.amount, 0);
          // Như mọi đường đưa hoa hồng đã chốt về REJECTED (huỷ đơn, trả hàng, lệnh chuyển hỏng): hoa hồng rời doanh số tháng thì mốc thưởng
          // tháng đã nhận mà doanh số nay dưới ngưỡng phải bị thu hồi, kẻo CTV giữ điểm mốc của doanh số không còn. Mỗi tháng một lần.
          const months = new Map(rows.filter((r) => r.approvedAt).map((r) => [vnMonthBounds(r.approvedAt!).key, r.approvedAt!]));
          for (const approvedAt of months.values()) await revokeLostCtvMilestones(tx, userId, approvedAt);
          await recordUserAdminEvent(tx, {
            userId,
            kind: 'COMMISSION_FORFEIT',
            from: String(amount),
            to: '0',
            reason: `Huỷ ${count} khoản hoa hồng chờ rút: ${reason}`,
            actorId: adminId,
          });
          return { cancelled: count, amount };
        },
        { maxWait: 15_000, timeout: 60_000 },
      )
      .catch(throwIfLockBusy);
    this.logger.warn(`Admin ${adminId} huỷ ${out.cancelled} khoản hoa hồng chờ rút (${out.amount}đ) của người dùng ${userId} đã bị thu hồi quyền CTV: ${reason}`);
    return out;
  }

  /**
   * Chi tiết một người dùng cho admin/CSKH (ADMINOPS-11): hồ sơ + số dư, đơn gần nhất, sổ ví, Điểm Xanh, lịch sử vai trò
   * (sổ user_admin_events + quyền cấp theo SĐT) và lịch sử khoá. Mỗi phần tối đa DETAIL_TAKE dòng mới nhất.
   */
  /**
   * viewerId: admin đang xem, để tắt cờ sessionsRevocable với chính mình (cắt phiên mình thì dùng Đăng xuất mọi thiết bị).
   * fullPhones: người xem được thấy đủ số trên đơn (seesFullOrderPhones); không truyền thì `guestPhone` chỉ còn 3 số cuối.
   */
  async getUserDetail(userId: string, viewerId?: string, opts: { withExports?: boolean; fullPhones?: boolean } = {}) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        phone: true,
        email: true,
        role: true,
        staffPermissions: true,
        referralCode: true,
        pointsBalance: true,
        pointsConvertedBalance: true,
        pointsMarketplaceBalance: true,
        walletBalance: true,
        isBlocked: true,
        blockedAt: true,
        blockedReason: true,
        affiliateRevokedAt: true,
        createdAt: true,
        zaloId: true,
        mergedIntoId: true,
        tier: { select: { name: true } },
      },
    });
    if (!user) throw new NotFoundException('Không tìm thấy người dùng.');
    const { zaloId, mergedIntoId, ...userFields } = user;
    // Ẩn nút với khách tạm (guest_...) là chọn lựa sản phẩm, không phải vì họ không có phiên; dòng khách đã gộp không còn phiên nào;
    // chính admin thì dùng nút Đăng xuất mọi thiết bị của khách.
    const sessionsRevocable = userId !== viewerId && !mergedIntoId && !(zaloId?.startsWith('guest_') ?? false);
    const take = AdminService.DETAIL_TAKE;
    const [orders, orderTotal, wallet, points, events, partnerEvents, sessionEvents, grants, guestOrder] = await Promise.all([
      this.prisma.order.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take,
        select: { id: true, code: true, status: true, paymentMethod: true, paymentStatus: true, total: true, createdAt: true, fulfiller: true },
      }),
      this.prisma.order.count({ where: { userId } }),
      this.prisma.walletTransaction.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take,
        select: { id: true, delta: true, balanceAfter: true, type: true, refType: true, refId: true, reason: true, createdAt: true },
      }),
      this.prisma.pointsTransaction.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take,
        select: { id: true, delta: true, reason: true, refType: true, refId: true, lot: true, expiresAt: true, createdAt: true },
      }),
      // STOREFRONT_PARTNER và SESSIONS_REVOKED lấy riêng: khách tự bấm "Đăng xuất mọi thiết bị" được nhiều lần, không để nó đẩy
      // dòng vai trò/khoá/huỷ hoa hồng ra khỏi 100 dòng.
      this.prisma.userAdminEvent.findMany({
        where: {
          userId,
          kind: { in: ['ROLE', 'STAFF_PERMISSIONS', 'BLOCK', 'UNBLOCK', 'WALLET_FORFEIT', 'COMMISSION_FORFEIT', 'AFFILIATE_REVOKE', 'ZALO_LINKED', 'ZALO_LINK_CONFLICT', 'ACCOUNT_MERGED', 'PHONE_LINKED', 'PHONE_LINK_CONFLICT', 'PHONE_UNLINKED'] },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      this.prisma.userAdminEvent.findMany({
        where: { userId, kind: 'STOREFRONT_PARTNER' },
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      this.prisma.userAdminEvent.findMany({
        where: { userId, kind: 'SESSIONS_REVOKED' },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      user.phone
        ? this.prisma.roleGrant.findMany({
            where: { phone: user.phone },
            orderBy: { createdAt: 'desc' },
            select: { id: true, role: true, grantedBy: true, note: true, revokedAt: true, expiresAt: true, createdAt: true },
          })
        : Promise.resolve([]),
      // Khách vãng lai: số nằm trên đơn, chưa qua OTP nên không được ghi vào hồ sơ; trả ở trường riêng để web nói rõ nguồn.
      user.phone
        ? Promise.resolve(null)
        : this.prisma.order.findFirst({ where: { userId, guestPhone: { not: null } }, orderBy: { createdAt: 'desc' }, select: { guestPhone: true } }),
    ]);
    const orderPhone = guestOrder?.guestPhone ?? null;
    const guestPhone = orderPhone && !opts.fullPhones ? maskPhoneKeepLast3(orderPhone) : orderPhone;
    // Chỉ người có dấu thu hồi mới có khoản huỷ được (cùng điều kiện với forfeitRevokedCommissions): web dựa vào đây để hiện nút.
    const pending = user.affiliateRevokedAt
      ? await this.prisma.commission.aggregate({
          where: { affiliateUserId: userId, status: 'APPROVED', payoutBatchId: null },
          _count: { _all: true },
          _sum: { amount: true },
        })
      : null;
    // Chỉ ADMIN xem được: lịch sử xuất file của người này (CSKH mở hồ sơ để trả lời khách, không cần thấy).
    const recentExports = opts.withExports
      ? await this.prisma.adminExportLog.findMany({
          where: { actorId: userId },
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { id: true, route: true, filters: true, rowCount: true, createdAt: true },
        })
      : null;
    const actorIds = [...new Set([...events.map((e) => e.actorId), ...partnerEvents.map((e) => e.actorId), ...sessionEvents.map((e) => e.actorId), ...grants.map((g) => g.grantedBy)].filter(Boolean) as string[])];
    const actors = actorIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true, phone: true } })
      : [];
    const actorName = new Map(actors.map((a) => [a.id, a.fullName ?? a.phone ?? a.id]));
    const withActor = <T extends { actorId: string | null }>(e: T) => ({ ...e, actorName: e.actorId ? (actorName.get(e.actorId) ?? null) : null });
    return {
      user: { ...userFields, guestPhone, sessionsRevocable },
      recentExports,
      forfeitableCommission: pending && pending._count._all > 0 ? { count: pending._count._all, amount: pending._sum.amount ?? 0 } : null,
      orders: { items: orders, total: orderTotal },
      wallet,
      points,
      roleHistory: events.filter((e) => e.kind === 'ROLE' || e.kind === 'STAFF_PERMISSIONS' || e.kind === 'AFFILIATE_REVOKE' || e.kind === 'COMMISSION_FORFEIT').map(withActor),
      blockHistory: [
        ...events.filter((e) => ['BLOCK', 'UNBLOCK', 'WALLET_FORFEIT', 'ZALO_LINKED', 'ZALO_LINK_CONFLICT', 'ACCOUNT_MERGED', 'PHONE_LINKED', 'PHONE_LINK_CONFLICT', 'PHONE_UNLINKED'].includes(e.kind)),
        ...sessionEvents,
      ]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map(withActor),
      partnerHistory: partnerEvents.map(withActor),
      grants: grants.map((g) => ({ ...g, grantedByName: actorName.get(g.grantedBy) ?? null })),
    };
  }

  /**
   * Ghi nhật ký một lần xuất CSV. Gọi sau khi file đã gửi đi nên lỗi chỉ được log, không ném ra: không có ai để báo
   * và không được làm hỏng luồng đã mở.
   */
  async recordExport(actorId: string, route: string, filters: object, rowCount: number): Promise<void> {
    const clean = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    try {
      await this.prisma.adminExportLog.create({ data: { actorId, route, filters: clean as Prisma.InputJsonObject, rowCount } });
    } catch (err) {
      this.logger.error(`Không ghi được nhật ký xuất ${route} của ${actorId}: ${safeErrorText(err)}`);
    }
  }

  static readonly DETAIL_TAKE = 30;

  async getDashboardStats() {
    // Một lượt quét orders cho mọi số đếm theo trạng thái và ba tổng tiền. "Doanh thu" và GMV
    // dùng đúng mảnh SQL chung với báo cáo theo ngày × kênh (admin-revenue.ts) để hai nơi không bao giờ lệch nhau.
    const [
      orderKpiRows,
      pendingReturns,
      refundRows,
      dealerDebtRows,
      totalUsers,
      guestUsers,
      totalAffiliates,
      totalProducts,
      plantedTreesCount,
      recentOrders,
    ] = await Promise.all([
      this.prisma.$queryRaw<
        {
          total_orders: number;
          pending_orders: number;
          shipping_orders: number;
          delivered_orders: number;
          cancelled_orders: number;
          returned_orders: number;
          collected: bigint | null;
          gmv: bigint | null;
          cod_pending: bigint | null;
        }[]
      >`
        SELECT COUNT(*)::int AS total_orders,
               (COUNT(*) FILTER (WHERE o.status IN ('PENDING_PAYMENT', 'CONFIRMED')))::int AS pending_orders,
               (COUNT(*) FILTER (WHERE o.status IN ('PACKED', 'SHIPPING')))::int AS shipping_orders,
               (COUNT(*) FILTER (WHERE o.status = 'DELIVERED'))::int AS delivered_orders,
               (COUNT(*) FILTER (WHERE o.status = 'CANCELLED'))::int AS cancelled_orders,
               (COUNT(*) FILTER (WHERE o.status = 'RETURNED'))::int AS returned_orders,
               SUM(o.total) FILTER (WHERE ${REVENUE_ORDER_SQL}) AS collected,
               SUM(o.total) FILTER (WHERE ${GMV_ORDER_SQL}) AS gmv,
               SUM(o.total) FILTER (WHERE o."paymentMethod" = 'COD' AND o."paymentStatus" = 'UNPAID' AND o.status IN ('CONFIRMED', 'PACKED', 'SHIPPING') AND o.fulfiller <> 'MERCHANT') AS cod_pending
        FROM orders o
        WHERE o."deletedAt" IS NULL`,
      this.prisma.returnRequest.count({ where: { status: 'REQUESTED' } }),
      this.prisma.$queryRaw<{ all_refunds: bigint | null; on_collected: bigint | null }[]>`
        SELECT
          SUM(r."refundAmount" + r."shippingRefund") AS all_refunds,
          SUM(r."refundAmount" + r."shippingRefund") FILTER (WHERE ${REVENUE_ORDER_SQL}) AS on_collected
        FROM return_requests r
        JOIN orders o ON o.id = r."orderId"
        WHERE r.status = 'APPROVED'`,
      this.prisma.$queryRaw<{ outstanding: bigint | null }[]>`
        SELECT SUM(balance) AS outstanding
        FROM (SELECT SUM(delta) AS balance FROM dealer_credit_ledgers GROUP BY "userId") b
        WHERE balance > 0`,
      this.userCounts.get('dash:nonguest', () => this.prisma.user.count({ where: NON_GUEST_USER_WHERE })),
      this.userCounts.get('dash:guest', () => this.countGuestUsers()),
      this.userCounts.get('dash:affiliate', () => this.prisma.user.count({ where: { role: 'AFFILIATE' } })),
      this.prisma.product.count(),
      this.prisma.plantedTree.count(),
      this.prisma.order.findMany({
        orderBy: { createdAt: 'desc' },
        take: 6,
        select: {
          id: true,
          code: true,
          total: true,
          status: true,
          paymentMethod: true,
          createdAt: true,
          user: { select: { fullName: true, phone: true } },
        },
      }),
    ]);
    const kpi = orderKpiRows[0];
    const refunds = refundRows[0];
    const partialRefunds = Number(refunds?.on_collected ?? 0);

    return {
      totalRevenue: Number(kpi?.collected ?? 0) - partialRefunds,
      gmv: Number(kpi?.gmv ?? 0),
      codPendingValue: Number(kpi?.cod_pending ?? 0),
      totalOrders: kpi?.total_orders ?? 0,
      pendingOrders: kpi?.pending_orders ?? 0,
      shippingOrders: kpi?.shipping_orders ?? 0,
      deliveredOrders: kpi?.delivered_orders ?? 0,
      cancelledOrders: kpi?.cancelled_orders ?? 0,
      returnedOrders: kpi?.returned_orders ?? 0,
      pendingReturns,
      returnRefundTotal: Number(refunds?.all_refunds ?? 0),
      dealerDebtOutstanding: Number(dealerDebtRows[0]?.outstanding ?? 0),
      totalUsers,
      guestUsers,
      totalAffiliates,
      totalProducts,
      plantedTreesCount,
      recentOrders,
    };
  }

  /**
   * Số của trang "Hôm nay": cùng định nghĩa với trang Báo cáo doanh thu cho cùng khoảng ngày giờ VN (đếm mọi đơn, doanh thu =
   * đơn đã thu trừ hoàn một phần đã duyệt, giá trị đơn đặt (gmv) theo GMV_ORDER_SQL, khách mới theo NEW_CUSTOMER_SQL). Hôm nay,
   * hôm qua và 7 ngày gần nhất (gồm hôm nay). Đơn COD vừa đặt chưa giao thì có trong gmv mà chưa có trong doanh thu.
   */
  async getTodaySummary(now = new Date()) {
    const dayStart = startOfVnDay(now);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    const yesterdayStart = new Date(dayStart.getTime() - 86_400_000);
    const weekStart = new Date(dayStart.getTime() - 6 * 86_400_000);
    const [rows, users] = await Promise.all([
      this.prisma.$queryRaw<
        {
          orders_today: number;
          orders_yesterday: number;
          orders_week: number;
          rev_today: bigint | null;
          rev_yesterday: bigint | null;
          rev_week: bigint | null;
          gmv_today: bigint | null;
          gmv_yesterday: bigint | null;
          gmv_week: bigint | null;
        }[]
      >`
        SELECT (COUNT(*) FILTER (WHERE o."createdAt" >= ${dayStart}))::int AS orders_today,
               (COUNT(*) FILTER (WHERE o."createdAt" >= ${yesterdayStart} AND o."createdAt" < ${dayStart}))::int AS orders_yesterday,
               COUNT(*)::int AS orders_week,
               COALESCE(SUM(o.total - COALESCE(pr.refund, 0)) FILTER (WHERE ${REVENUE_ORDER_SQL} AND o."createdAt" >= ${dayStart}), 0) AS rev_today,
               COALESCE(SUM(o.total - COALESCE(pr.refund, 0)) FILTER (WHERE ${REVENUE_ORDER_SQL} AND o."createdAt" >= ${yesterdayStart} AND o."createdAt" < ${dayStart}), 0) AS rev_yesterday,
               COALESCE(SUM(o.total - COALESCE(pr.refund, 0)) FILTER (WHERE ${REVENUE_ORDER_SQL}), 0) AS rev_week,
               COALESCE(SUM(o.total) FILTER (WHERE ${GMV_ORDER_SQL} AND o."createdAt" >= ${dayStart}), 0) AS gmv_today,
               COALESCE(SUM(o.total) FILTER (WHERE ${GMV_ORDER_SQL} AND o."createdAt" >= ${yesterdayStart} AND o."createdAt" < ${dayStart}), 0) AS gmv_yesterday,
               COALESCE(SUM(o.total) FILTER (WHERE ${GMV_ORDER_SQL}), 0) AS gmv_week
          FROM orders o
          LEFT JOIN LATERAL (
            SELECT SUM(r."refundAmount" + r."shippingRefund") AS refund
              FROM return_requests r
             WHERE r."orderId" = o.id AND r.status = 'APPROVED'
          ) pr ON true
         WHERE o."createdAt" >= ${weekStart} AND o."createdAt" < ${dayEnd} AND o."deletedAt" IS NULL`,
      this.prisma.$queryRaw<{ today: number; yesterday: number; week: number }[]>`
        SELECT (COUNT(*) FILTER (WHERE u."createdAt" >= ${dayStart}))::int AS today,
               (COUNT(*) FILTER (WHERE u."createdAt" >= ${yesterdayStart} AND u."createdAt" < ${dayStart}))::int AS yesterday,
               COUNT(*)::int AS week
          FROM users u
         WHERE u."createdAt" >= ${weekStart} AND u."createdAt" < ${dayEnd} AND ${NEW_CUSTOMER_SQL}`,
    ]);
    const r = rows[0];
    const u = users[0];
    return {
      orders: { today: r?.orders_today ?? 0, yesterday: r?.orders_yesterday ?? 0, week: r?.orders_week ?? 0 },
      revenue: { today: Number(r?.rev_today ?? 0), yesterday: Number(r?.rev_yesterday ?? 0), week: Number(r?.rev_week ?? 0) },
      gmv: { today: Number(r?.gmv_today ?? 0), yesterday: Number(r?.gmv_yesterday ?? 0), week: Number(r?.gmv_week ?? 0) },
      newUsers: { today: u?.today ?? 0, yesterday: u?.yesterday ?? 0, week: u?.week ?? 0 },
    };
  }

  /** Thẻ điều phối ở trang "Hôm nay": tiền của đơn hôm nay theo cách trả, hàng kho sắp hết, hoa hồng CTV chưa chi (command-center.ts). */
  getCommandCenter(now = new Date()) {
    return loadCommandCenter(this.prisma, this.config, now);
  }

  /** Thẻ "Vận hành 12.12" (chỉ đọc): đơn theo giờ hôm nay, tồn món của combo còn hạn, mã giảm giá sắp hết lượt (campaign-ops.ts). */
  getCampaignOps(now = new Date()) {
    return loadCampaignOps(this.prisma, now);
  }

  /** Trang "Theo dõi 12.12" (chỉ đọc, cờ `admin.campaign_watch_enabled` mặc định tắt): xem campaign-watch.ts. */
  getCampaignWatch(now = new Date()) {
    return loadCampaignWatch(this.prisma, this.config, now);
  }

  /** Đơn có SĐT người nhận khớp đúng số (index orders_shippingAddress_phone_idx trên đúng biểu thức này). */
  private async findSearchOrderIds(search?: string): Promise<string[] | undefined> {
    const s = normalizeAdminOrderSearch(search);
    const phone = s ? searchPhone(s) : null;
    const variants = phone ? recipientPhoneVariants(phone) : [];
    if (variants.length === 0) return undefined;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM orders WHERE ("shippingAddress" ->> 'phone') = ANY(${variants}::text[]) LIMIT ${ADMIN_SEARCH_USER_CAP}`;
    return rows.map((r) => r.id);
  }

  /** File CSV mọi đơn khớp bộ lọc (admin-export.ts đọc theo lô). */
  async orderCsv(f: AdminOrderFilterInput, opts: { maskPhones?: boolean } = {}): Promise<AsyncGenerator<string>> {
    return orderCsvChunks(this.prisma, await this.adminOrderWhere(f, { exactPhoneOnly: opts.maskPhones }), opts);
  }

  userCsv(search?: string, includeGuests = false): AsyncGenerator<string> {
    return userCsvChunks(this.prisma, adminUserListWhere(search, includeGuests));
  }

  private async flashFilterEnabled(): Promise<boolean> {
    return (await this.config.get<boolean>(ORDERS_FLASH_FILTER_KEY, false)) === true;
  }

  /** Điều kiện lọc đơn admin dùng chung cho danh sách và file xuất CSV — cùng một tập đơn. */
  async adminOrderWhere(
    f: AdminOrderFilterInput,
    opts: { exactPhoneOnly?: boolean; meta?: { overdueCapped?: boolean }; now?: Date } = {},
  ): Promise<Prisma.OrderWhereInput> {
    const { storefront, flash, ...filter } = f;
    const exactPhoneOnly = opts.exactPhoneOnly === true;
    // Cờ tắt (mặc định): `flash` bị bỏ qua, danh sách giữ nguyên như chưa có bộ lọc này.
    const flashOn = flash === 'only' && (await this.flashFilterEnabled());
    const [searchUserIds, searchOrderIds, storefrontId, overdue, stuckIds] = await Promise.all([
      findSearchUserIds(this.prisma, f.search, exactPhoneOnly),
      this.findSearchOrderIds(f.search),
      this.findStorefrontId(storefront),
      f.queue === 'bank_transfer_overdue_cancelled' ? findOverdueCancelledIds(this.prisma, f.from, f.to) : undefined,
      f.queue === 'stuck' ? readStuckOrderDays(this.config).then((days) => findStuckOrderIds(this.prisma, days, opts.now ?? new Date())) : undefined,
    ]);
    const overdueCancelledIds = overdue?.ids;
    if (overdue?.capped) {
      if (opts.meta) opts.meta.overdueCapped = true;
      if (Date.now() - this.overdueCapWarnedAt > 3_600_000) {
        this.overdueCapWarnedAt = Date.now();
        this.logger.warn(
          `Hàng đợi "Tự huỷ quá hạn CK" chạm trần ${OVERDUE_CANCELLED_ID_CAP} đơn (khoảng ${f.from ?? 'đầu'}..${f.to ?? 'nay'}): danh sách và số đếm chỉ gồm ${OVERDUE_CANCELLED_ID_CAP} đơn mới nhất, thu hẹp khoảng ngày để xem đơn cũ hơn.`,
        );
      }
    }
    return buildAdminOrderWhere({
      ...filter,
      ...(flashOn ? { flash } : {}),
      searchUserIds,
      searchOrderIds,
      exactPhoneOnly,
      ...(storefrontId ? { storefrontId } : {}),
      ...(overdueCancelledIds ? { overdueCancelledIds } : {}),
      ...(stuckIds ? { stuckIds } : {}),
    });
  }

  /**
   * Số KPI đầu tab Đơn hàng. Mỗi ô là số dòng danh sách hiện ra khi bấm ô đó với bộ lọc đang chọn: bỏ `status` và `queue` (ô tự đặt), ô
   * "vãng lai" bỏ cả bộ lọc vãng lai. `bankTransferOverdue` là phần của `bankTransferPending` mà cron tự huỷ sẽ huỷ ở lượt tới: đã qua hạn
   * thanh toán ghi cho khách, không thôi tự huỷ (đã bàn giao), không còn trong thời gian giữ vì khoản chưa gắn được (cùng điều kiện với cron).
   */
  async orderOpsCounts(
    f: AdminOrderFilterInput,
    viewer: OrderActor = { role: 'ADMIN' },
    now: Date = new Date(),
  ): Promise<{
    guestWeb: number;
    guestWebUnmerged: number;
    bankTransferPending: number;
    bankTransferOverdue: number;
    overdueCancelled: number;
    /** Tập id tự huỷ quá hạn bị cắt ở OVERDUE_CANCELLED_ID_CAP: số thật lớn hơn `overdueCancelled`. */
    overdueCancelledCapped: boolean;
    /** Đơn đã xác nhận hoặc đóng gói đứng yên quá `stuckDays` ngày (orders/stuck-orders.ts). */
    stuckOrders: number;
    stuckDays: number;
    ttlHours: number;
    /** Số đơn Giờ vàng theo MỌI bộ lọc đang chọn kể cả trạng thái và hàng đợi (trừ chính bộ lọc Giờ vàng); null khi cờ `admin.orders_flash_filter_enabled` tắt. */
    flashOrders: number | null;
    /** Lựa chọn của ô lọc "Nguồn khách" kèm số đơn theo mọi bộ lọc đang chọn (trừ chính nó), nhiều đơn nhất trước. */
    entrySources: { value: string; label: string; count: number }[];
  }> {
    const { queue, guest: _guest, status, flash: _flash, ...rest } = f;
    const exactPhoneOnly = !seesFullOrderPhones(viewer);
    // Bấm ô vãng lai giữ trạng thái và hàng đợi đang chọn, nên số của ô đếm theo chúng; hai ô CK tự đặt trạng thái riêng nên bỏ qua.
    const overdueMeta: { overdueCapped?: boolean } = {};
    const flashOn = await this.flashFilterEnabled();
    const { entrySource: _entrySource, ...anySource } = f;
    const [noGuest, withGuest, overdueWhere, ttlHours, sourceWhere, stuckWhere, stuckDays] = await Promise.all([
      this.adminOrderWhere({ ...rest, ...(status ? { status } : {}), ...(queue ? { queue } : {}), guest: 'web' }, { exactPhoneOnly }),
      this.adminOrderWhere(f.guest ? { ...rest, guest: f.guest } : rest, { exactPhoneOnly }),
      this.adminOrderWhere({ ...rest, ...(f.guest ? { guest: f.guest } : {}), queue: 'bank_transfer_overdue_cancelled' }, { exactPhoneOnly, meta: overdueMeta }),
      readPendingPaymentTtlHours(this.config),
      this.adminOrderWhere(anySource, { exactPhoneOnly }),
      this.adminOrderWhere({ ...rest, ...(f.guest ? { guest: f.guest } : {}), queue: 'stuck' }, { exactPhoneOnly, now }),
      readStuckOrderDays(this.config),
    ]);
    // Số của lựa chọn "Chỉ đơn Giờ vàng" = số dòng danh sách sẽ hiện khi chọn nó: giữ cả trạng thái, hàng đợi và ô vãng lai đang chọn
    // (withGuest bỏ trạng thái và hàng đợi nên số lệch với danh sách khi đang chọn chip trạng thái).
    const flashBase = flashOn
      ? await this.adminOrderWhere({ ...rest, ...(status ? { status } : {}), ...(queue ? { queue } : {}), ...(f.guest ? { guest: f.guest } : {}) }, { exactPhoneOnly })
      : null;
    const cutoff = new Date(now.getTime() - ttlHours * 3_600_000);
    const [guestWeb, guestWebUnmerged, bankTransferPending, bankTransferOverdue, overdueCancelled, stuckOrders, flashOrders, sources] = await Promise.all([
      this.prisma.order.count({ where: noGuest }),
      this.prisma.order.count({ where: { AND: [noGuest, { user: { phone: null, zaloId: { startsWith: 'guest_' } } }] } }),
      this.prisma.order.count({ where: { AND: [withGuest, BANK_TRANSFER_TO_CONFIRM_WHERE] } }),
      // Đơn đã thôi tự huỷ (autoCancelBlockedAt) không có hạn CK trên dòng đơn (pendingPaymentDeadline trả null): không tính là quá hạn. Đơn đang
      // giữ vì Pancake báo một khoản chưa gắn được (Kế toán đối chiếu) cũng chưa quá hạn: cron chưa huỷ, nhân viên thấy "quá hạn" dễ huỷ tay đơn đã trả.
      // Đơn được giữ qua đêm tới 12:00 cũng vậy.
      this.prisma.order.count({
        where: {
          AND: [
            withGuest,
            BANK_TRANSFER_TO_CONFIRM_WHERE,
            { createdAt: { lt: cutoff }, autoCancelBlockedAt: null, ...ttlNotHeldWhere(now, ttlHours) },
            paymentUnlinkedHoldOverWhere(now),
            ...holdUntilNotHeldWhere(now),
          ],
        },
      }),
      this.prisma.order.count({ where: overdueWhere }),
      this.prisma.order.count({ where: stuckWhere }),
      flashBase ? this.prisma.order.count({ where: { AND: [flashBase, FLASH_ORDER_WHERE] } }) : Promise.resolve(null),
      this.prisma.order.groupBy({ by: ['firstTouchSource'], where: sourceWhere, _count: { id: true }, orderBy: { _count: { id: 'desc' } }, take: ENTRY_SOURCE_OPTIONS_MAX }),
    ]);
    const entrySources = sources.map((r) => ({
      value: r.firstTouchSource ?? NO_ENTRY_SOURCE,
      label: r.firstTouchSource ? sourceLabel(r.firstTouchSource) : 'Không rõ nguồn',
      count: r._count.id,
    }));
    return { guestWeb, guestWebUnmerged, bankTransferPending, bankTransferOverdue, overdueCancelled, overdueCancelledCapped: overdueMeta.overdueCapped === true, stuckOrders, stuckDays, ttlHours, flashOrders, entrySources };
  }

  /** Số đơn theo trạng thái với cùng điều kiện lọc của danh sách (bỏ `status`): chip "Tất cả" là tổng các trạng thái. */
  async orderStatusCounts(f: Omit<AdminOrderFilterInput, 'status'>, viewer: OrderActor = { role: 'ADMIN' }): Promise<{ all: number; byStatus: Record<string, number> }> {
    const where = await this.adminOrderWhere(f, { exactPhoneOnly: !seesFullOrderPhones(viewer) });
    const rows = await this.prisma.order.groupBy({ by: ['status'], where, _count: { _all: true } });
    const byStatus: Record<string, number> = {};
    let all = 0;
    for (const r of rows) {
      byStatus[r.status] = r._count._all;
      all += r._count._all;
    }
    return { all, byStatus };
  }

  /**
   * Slug hoặc subdomain gian hàng → id; không khớp thì tìm theo tên (title chứa chuỗi gõ, không phân biệt hoa thường) vì ô lọc
   * cho gõ "tên hoặc mã ngắn". Không khớp gì thì trả id không thể trùng ai (danh sách rỗng): bỏ lọc sẽ hiện mọi đơn như thể đã
   * lọc xong.
   */
  private async findStorefrontId(raw?: string): Promise<string | { in: string[] } | undefined> {
    const s = raw?.trim().toLowerCase();
    if (!s) return undefined;
    // `equals`/`contains` + insensitive là ILIKE: "%" hay "_" admin gõ phải khớp đúng nghĩa đen, không thành ký tự đại diện.
    const lit = escapePrismaLike(s);
    const eq = { equals: lit, mode: 'insensitive' } as const;
    const row =
      (await this.prisma.storefront.findFirst({ where: { slug: eq }, select: { id: true } })) ??
      (await this.prisma.storefront.findFirst({ where: { subdomain: eq }, select: { id: true } }));
    if (row) return row.id;
    const byTitle = await this.prisma.storefront.findMany({
      where: { title: { contains: lit, mode: 'insensitive' } },
      select: { id: true },
      take: 50,
    });
    return byTitle.length ? { in: byTitle.map((r) => r.id) } : NO_SUCH_STOREFRONT_ID;
  }

  /**
   * Danh sách đơn cho admin. `include` (không `select`) nên trả ĐỦ cột vô hướng của Order — gồm
   * hasRecyclingPickup/recyclingNote/gomdonStatus/gomdonPartnerCode/gomdonCancelStatus/deliveredAt mà
   * web admin cần để hiện thu gom. `recycling='attention'` = hàng đợi "Cần xử lý thu gom"
   * (xem admin-order-filter.ts).
   */
  async listOrders(
    page: number,
    limit: number,
    status?: string,
    search?: string,
    recycling?: RecyclingFilter,
    invoice?: InvoiceFilter,
    pancake?: PancakeFilter,
    from?: string,
    to?: string,
    viewer: OrderActor = { role: 'ADMIN' },
    { order = 'desc', ...extra }: OrderListExtra = {},
  ) {
    const where = await this.adminOrderWhere({ status, search, recycling, invoice, pancake, from, to, ...extra }, { exactPhoneOnly: !seesFullOrderPhones(viewer) });
    // Trang đơn và tổng đếm chạy song song trên hai kết nối. Gói `$transaction([...])` không cho chung ảnh chụp (READ COMMITTED chụp
    // lại mỗi câu) mà chỉ thêm BEGIN/COMMIT và bắt hai câu xếp hàng trên một kết nối: thêm ba vòng chờ DB cho mỗi lần mở danh sách.
    const [items, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        // Đơn hoa: hạn tính theo khung giao, đơn đặt sau vẫn có thể hết hạn trước nên xếp theo hạn.
        orderBy: extra.queue === 'partner_transfer_to_confirm' ? [{ paymentHoldUntil: order }, { id: order }] : [{ createdAt: order }, { id: order }],
        ...skipTake(page, limit),
        include: {
          items: true,
          user: { select: { id: true, phone: true, fullName: true, zaloId: true } },
          fulfillerStorefront: { select: { title: true } },
          customerRefunds: ORDER_LIST_REFUNDS,
          gomdonAlerts: {
            where: { resolvedAt: null },
            orderBy: { createdAt: 'desc' },
            take: 10,
            select: { id: true, message: true, createdAt: true },
          },
          staffNote: { select: { note: true, updatedAt: true, updatedById: true } },
        },
      }),
      this.prisma.order.count({ where }),
    ]);
    // Đơn đại lý: gắn cờ "Ghi công nợ" (có dòng DealerCreditLedger refType=ORDER — đúng điều kiện
    // DealerService.confirmDealerOrderPayment dùng để từ chối). Đơn công nợ cũng BANK_TRANSFER + UNPAID
    // nên màn admin không tự phân biệt được với đơn trả trước đang chờ chuyển khoản; không có cờ này thì
    // nút "Xác nhận đã nhận chuyển khoản" hiện cả trên đơn công nợ rồi bấm vào mới bị từ chối.
    const dealerIds = items.filter((o) => o.type === 'DEALER').map((o) => o.id);
    const debits = dealerIds.length
      ? await this.prisma.dealerCreditLedger.findMany({
          where: { refType: 'ORDER', refId: { in: dealerIds } },
          select: { refId: true },
        })
      : [];
    const onCredit = new Set(debits.map((d) => d.refId));
    const codUnpaid = items.filter((o) => o.type !== 'DEALER' && o.paymentMethod === 'COD' && o.paymentStatus === 'UNPAID' && beforeHandover(o)).map((o) => o.id);
    const codSwitched = new Set(
      codUnpaid.length
        ? (await this.prisma.orderStatusHistory.findMany({ where: { orderId: { in: codUnpaid }, note: COD_SWITCH_HISTORY_NOTE }, select: { orderId: true } })).map((r) => r.orderId)
        : [],
    );
    const lateCandidates = items.filter((o) => canAdminRecordLatePayment(o, codSwitched.has(o.id))).map((o) => o.id);
    const lateRecorded = new Set(
      lateCandidates.length
        ? (
            await this.prisma.orderCustomerRefund.findMany({
              where: { orderId: { in: lateCandidates }, kind: 'LATE_PAYMENT' },
              select: { orderId: true },
            })
          ).map((r) => r.orderId)
        : [],
    );
    // Hạn chuyển khoản ghi cho khách (đúng mốc cron tự huỷ) và lần huỷ mới nhất (lý do + lúc nhả kho) cho màn vận hành.
    const [deadlines, cancellations, staffNotes, stuckDays] = await Promise.all([
      // Đọc cấu hình lỗi: danh sách vẫn hiện, chỉ để trống hạn (không đoán hạn theo mặc định, có thể lệch mốc cron tự huỷ).
      pendingPaymentDeadlines(items, this.config).catch((e: unknown) => {
        this.logger.warn(`Danh sách đơn: chưa đọc được hạn chuyển khoản: ${safeErrorText(e)}`);
        return new Map<string, string | null>();
      }),
      latestCancellations(
        this.prisma,
        items.filter((o) => o.status === 'CANCELLED').map((o) => o.id),
      ),
      staffNoteViews(this.prisma, new Map(items.flatMap((o) => (o.staffNote ? [[o.id, o.staffNote] as const] : [])))),
      readStuckOrderDays(this.config).then((days) => stuckDaysByOrder(this.prisma, items, days, new Date())),
    ]);
    const partnerWaiting = (o: Parameters<typeof partnerAutoCancelAt>[0]) => isPartnerPrepaid(o) && o.status === 'PENDING_PAYMENT' && o.paymentStatus === 'UNPAID';
    const partnerTtl = items.some(partnerWaiting) ? await readPendingPaymentTtlHours(this.config) : 0;
    // Nút Xoá: chỉ ADMIN và khi cờ bật; vắng trường `deleteBlock` thì web không vẽ nút.
    const deleteBlocks =
      viewer.role === 'ADMIN' && (await this.config.get<boolean>(ORDER_DELETE_FLAG, false).catch(() => false)) === true
        ? await orderDeleteBlocks(this.prisma, items.map((o) => o.id))
        : null;
    const recentTransfers = deleteBlocks ? await recentTransferCancels(this.prisma, items.map((o) => o.id)) : null;
    // allowedTransitions/canConfirmPayment: web admin chỉ hiện nút API sẽ nhận (C-024) — cùng luật với
    // OrderStatusService.setStatus và confirmOrderPayment, không để UI tự đoán theo điều kiện cứng.
    const data = items.map(({ guestTokenHash: _token, guestIpHash: _ip, placedIpHash: _placedIp, user, ...o }) => {
      const dealerOnCredit = o.type === 'DEALER' ? onCredit.has(o.id) : undefined;
      const retry = o.pancakeOrderId ? null : pushRetryGateDecision(o);
      return {
        ...o,
        user: user ? { id: user.id, phone: user.phone, fullName: user.fullName } : user,
        // Nguồn khách: đơn vãng lai (web không đăng nhập hay phiên `guest_`) và đơn vãng lai đã gộp vào tài khoản Zalo.
        guestSource: orderGuestSource({ guestPhone: o.guestPhone, user }),
        entrySourceLabel: o.firstTouchSource ? sourceLabel(o.firstTouchSource) : null,
        paymentDeadline: deadlines.get(o.id) ?? null,
        ...(partnerWaiting(o) ? { autoCancelAt: partnerAutoCancelAt(o, partnerTtl)?.toISOString() ?? null } : {}),
        cancellation: cancellations.get(o.id) ?? null,
        // Số ngày đứng yên ở "đã xác nhận" hoặc "đã đóng gói"; null khi chưa quá mốc `orders.stuck_days`.
        stuckDays: stuckDays.get(o.id) ?? null,
        // Ghi chú nội bộ CSKH cho kho (bảng order_staff_notes): tên người lưu kèm theo, chữ của người mua vẫn ở `note`.
        staffNote: staffNotes.get(o.id) ?? null,
        ...(deleteBlocks ? { deleteBlock: deleteBlocks.get(o.id) ?? null } : {}),
        ...(recentTransfers?.has(o.id) ? { recentTransfer: true } : {}),
        ...(o.type === 'DEALER' ? { dealerOnCredit } : {}),
        allowedTransitions: actorAllowedTransitions(viewer, o, allowedNextStatuses({ ...o, onCredit: dealerOnCredit === true })),
        canConfirmPayment: canAdminConfirmRetailPayment(o, codSwitched.has(o.id)),
        canRecordLatePayment: canAdminRecordLatePayment(o, codSwitched.has(o.id)) && !lateRecorded.has(o.id),
        // Lần cron tự đẩy lại kế tiếp (null = không còn): màn "Kho Pancake" nói cho admin biết có cần chờ hay phải tự bấm.
        pancakeNextRetryAt: nextPushRetryAt(o)?.toISOString() ?? null,
        // "Đẩy lại Pancake" có nhận đơn không (NOW/WAIT/NEVER) và đơn đang chờ gì: cùng vị từ với retryPushByAdmin, web không tự suy lại từ cột.
        pancakeRetry: retry?.kind ?? null,
        pancakeRetryWaitingFor: retry?.kind === 'WAIT' ? retry.waitingFor : null,
      };
    });
    if (!seesFullOrderPhones(viewer)) {
      return paginated(
        data.map((o) => maskOrderPhones(o)),
        page,
        limit,
        total,
      );
    }
    return paginated(data, page, limit, total);
  }

  /**
   * Đổi trạng thái đơn qua OrderStatusService — nguồn ghi status DUY NHẤT dùng chung với
   * merchant/pancake (order-status.service.ts). Trước đây hàm này tự ghi status không qua
   * bảng chuyển trạng thái nào → DELIVERED có thể bị admin lùi về CONFIRMED rồi user tự
   * "hủy" lại, hoàn ví/restock lần 2 trên đơn đã giao (P0-1, docs/2026-09-08-review-progress.md).
   * Cũng bỏ luôn việc tự ý force paymentStatus:'PAID' khi DELIVERED (P2-3) — OrderStatusService/
   * OrderReversalService chỉ đổi paymentStatus qua guard PAID→REFUNDED, không bao giờ ghi đè
   * REFUNDED trở lại PAID.
   */
  async updateOrderStatus(actor: OrderActor & { id: string }, id: string, status: OrderStatus, note?: string, cancelReasonCode?: StaffCancelReasonCode) {
    return (await this.changeOrderStatus(actor, id, status, note, cancelReasonCode)).order;
  }

  /**
   * Như updateOrderStatus, kèm `changed`: true chỉ khi câu đổi trạng thái có điều kiện của CHÍNH lần gọi này đổi dòng đơn. Đơn đã ở đích từ
   * trước, hay một admin khác vừa đổi trước (lần gọi này thua cuộc đua, setStatus bỏ qua êm, không hoàn tiền/tồn hay báo khách lần hai), thì
   * vẫn trả đơn như lần bấm lặp nhưng `changed` là false: người gọi hàng loạt ghi đơn đó là bỏ qua, không phải đã đổi.
   * `cancelReasonCode` bắt buộc ở DTO của hai cổng nhân viên, không bắt buộc ở đây: hợp đồng lệnh từ MSS chưa có trường này.
   */
  async changeOrderStatus(actor: OrderActor & { id: string }, id: string, status: OrderStatus, note?: string, cancelReasonCode?: StaffCancelReasonCode) {
    const adminId = actor.id;
    const before = await this.prisma.order.findFirst({ where: { OR: [{ id }, { code: id }] } });
    if (!before) throw new NotFoundException('Không tìm thấy đơn hàng.');
    const block = actorTransitionBlock(actor, before, status);
    if (block?.kind === 'FORBIDDEN') throw new ForbiddenException(block.message);
    if (block) throw new BadRequestException(block.message);

    let updated;
    const outcome = manualOutcome();
    try {
      updated = await this.orderStatus.setStatus(before.id, status, {
        note: note ? `${ADMIN_ORDER_NOTE_PREFIX}${note}` : undefined,
        customerReason: note,
        cancelReasonCode,
        actorType: 'ADMIN',
        actorId: adminId,
        outcome,
      });
    } catch (err) {
      toHttpBadRequest(err);
    }
    await assertManualStatusChange(this.prisma, before, status, outcome);

    const changed = outcome.changed === true;
    this.logger.warn(`Admin ${adminId} cập nhật đơn ${before.code}: ${before.status} → ${status}${changed ? '' : ' (đơn đã ở trạng thái này, không đổi)'}`);
    const order = await this.prisma.order.findUniqueOrThrow({
      where: { id: updated.id },
      include: { items: true, user: { select: { id: true, phone: true, fullName: true } } },
    });
    return { order, changed };
  }

  /**
   * Nút "Đã nhận tiền" cho đơn chuyển khoản lẻ (khách tự đặt hoặc CTV lên đơn hộ). Hệ quả PAID đi qua
   * OrderStatusService.markPaid — cùng guard atomic và cùng hệ quả với đối soát thanh toán — nên bấm lặp
   * hay hai admin bấm cùng lúc chỉ lật một lần; ai bấm, lúc nào, mã giao dịch nằm ở order_status_history.
   * Đơn đại lý đi đường riêng (DealerService.confirmDealerOrderPayment) vì phải loại đơn ghi công nợ.
   */
  async confirmOrderPayment(
    adminId: string,
    idOrCode: string,
    dto: { bankRef?: string; note?: string; amount?: number } = {},
    opts: { byStaff?: boolean } = {},
  ) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: idOrCode }, { code: idOrCode }] },
      select: { id: true, code: true, userId: true, endCustomerKey: true, shippingAddress: true, type: true, paymentMethod: true, total: true, status: true, shippedAt: true },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
    // Nhân viên tự đặt hàng rồi tự bấm "Đã nhận tiền" là lấy hàng không trả tiền: đơn của chính mình nhờ quản trị viên.
    if (opts.byStaff && (await isStaffOwnOrder(this.prisma, adminId, order))) {
      throw new ForbiddenException('Không xác nhận đã nhận tiền cho đơn của chính mình (kể cả đơn đặt hộ bằng SĐT của bạn) — nhờ quản trị viên.');
    }
    // Tiền về muộn của đơn đã huỷ/trả sinh khoản hoàn LATE_PAYMENT (khách chọn Ví là nhận tiền ngay) nên cần ADMIN, không tự ghi tự chi.
    if (opts.byStaff && (order.status === 'CANCELLED' || order.status === 'RETURNED')) {
      throw new ForbiddenException(`Đơn ${order.code} đã huỷ/trả — ghi nhận tiền về muộn cần quản trị viên.`);
    }
    if (order.type === 'DEALER') {
      throw new BadRequestException(
        `Đơn ${order.code} là đơn đại lý — xác nhận thanh toán ở mục đơn đại lý (có kiểm tra đơn ghi công nợ).`,
      );
    }
    if (order.paymentMethod !== 'BANK_TRANSFER' && !(beforeHandover(order) && (await switchedFromTransfer(this.prisma, order)))) {
      throw new BadRequestException(`Đơn ${order.code} thanh toán ${order.paymentMethod}, không phải chuyển khoản.`);
    }

    // Số tiền thực nhận trên sao kê (R3-MONEY-3): khoản hoàn tiền về muộn là đúng số đó, không phải tổng đơn. Đơn còn sống
    // chỉ xác nhận được khi nhận đủ — chuyển thiếu thì chờ khách chuyển thêm hoặc huỷ đơn.
    const received = dto.amount ?? order.total;
    if (!Number.isInteger(received) || received <= 0 || received > order.total) {
      throw new BadRequestException(
        `Số tiền thực nhận phải từ 1đ đến tổng đơn ${formatVnd(order.total)}. Khách chuyển dư thì ghi đúng tổng đơn rồi hoàn tay phần dư.`,
      );
    }
    if (received < order.total && order.status !== 'CANCELLED' && order.status !== 'RETURNED') {
      throw new BadRequestException(
        `Khách mới chuyển ${formatVnd(received)}/${formatVnd(order.total)} — chưa xác nhận thanh toán được. Liên hệ khách chuyển thêm, hoặc huỷ đơn rồi ghi nhận tiền về muộn để hoàn số đã nhận.`,
      );
    }
    const bankRef = dto.bankRef?.trim();
    const adminNote = dto.note?.trim();
    const { outcome, order: current } = await this.orderStatus.markPaid(order.id, {
      actorType: opts.byStaff ? 'STAFF' : 'ADMIN',
      actorId: adminId,
      note: [opts.byStaff ? 'Kế toán xác nhận' : 'Admin xác nhận', bankRef ? `Mã GD ${bankRef}` : null, adminNote || null].filter(Boolean).join(' · '),
      ...(bankRef ? { bankRef } : {}),
    });
    if (outcome === 'CLOSED') {
      // Đơn bị huỷ/trả giữa chừng: nhân viên không tạo khoản hoàn.
      if (opts.byStaff) throw new ForbiddenException(`Đơn ${order.code} vừa bị huỷ/trả — ghi nhận tiền về muộn cần quản trị viên.`);
      // D2: tiền về sau khi đơn đã huỷ/trả → không "hồi sinh" đơn, ghi khoản hoàn vào hàng đợi Hoàn tiền khách (cùng
      // đường webhook Pancake/ZaloPay); khách chọn Ví hay ngân hàng. Đơn đã có khoản tiền về muộn (webhook hay admin
      // khác ghi, mã GD gõ khác) thì không tạo khoản thứ hai.
      const created = await recordLatePaymentRefund(
        { prisma: this.prisma, notifications: this.notifications, logger: this.logger },
        current,
        {
          amount: received,
          source: 'ADMIN',
          refKey: ADMIN_LATE_PAYMENT_REF,
          ...(bankRef ? { bankRef } : {}),
          note: [`${opts.byStaff ? 'Kế toán' : 'Admin'} ghi nhận tiền về muộn`, bankRef ? `Mã GD ${bankRef}` : null, adminNote || null].filter(Boolean).join(' · '),
        },
      );
      this.logger.warn(`Admin ${adminId} ghi nhận tiền về muộn ${received}đ cho đơn đã đóng ${order.code}` + (bankRef ? ` (mã GD ${bankRef})` : ''));
      return {
        ok: true,
        alreadyPaid: false,
        latePayment: true,
        message: created
          ? `Đơn ${order.code} đã huỷ/trả — đã ghi khoản hoàn ${formatVnd(received)} tiền về muộn, xem mục Hoàn tiền khách (${
              current.placedForCustomer
                ? 'đơn CTV lên hộ: Tubu chuyển khoản tay cho khách cuối theo SĐT'
                : 'khách chọn nhận về Ví hay tài khoản ngân hàng'
            }).`
          : `Khoản tiền về muộn của đơn ${order.code} đã được ghi trước đó (tự động từ Pancake hoặc admin khác) — không tạo thêm khoản hoàn, xem mục Hoàn tiền khách.`,
        order: await this.prisma.order.findUniqueOrThrow({
          where: { id: order.id },
          include: { items: true, user: { select: { id: true, phone: true, fullName: true } } },
        }),
      };
    }
    if (outcome === 'NOT_PAYABLE') {
      throw new BadRequestException(`Đơn ${order.code} đã hoàn tiền hoặc thanh toán lỗi — không thể xác nhận.`);
    }
    if (outcome === 'PAID') {
      this.logger.warn(
        `Admin ${adminId} xác nhận đã nhận chuyển khoản đơn ${order.code} (${order.total}đ)` + (bankRef ? `, mã GD ${bankRef}` : ''),
      );
    }
    const alreadyPaid = outcome === 'ALREADY_PAID';
    const fresh = await this.prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true, user: { select: { id: true, phone: true, fullName: true } } },
    });
    return {
      ok: true,
      alreadyPaid,
      latePayment: false,
      message: alreadyPaid
        ? `Đơn ${order.code} đã được ghi nhận thanh toán trước đó.`
        : `Đã xác nhận nhận tiền đơn ${order.code}.`,
      // Kế toán không có đường lấy SĐT đầy đủ qua đây (nhánh ALREADY_PAID trả 200 cho mọi đơn đã PAID).
      order: opts.byStaff ? maskOrderPhones(fresh) : fresh,
    };
  }

  // ── Hoá đơn VAT (thao tác admin) ──

  /**
   * "Đã xuất hoá đơn": admin phát hành hoá đơn ở hệ thống hoá đơn điện tử rồi ghi nhận ở đây (kèm link nếu có).
   * Hệ quả y hệt webhook Pancake `invoice.issued` (pancake.processor.ts onInvoiceIssued): invoiceStatus → ISSUED,
   * giữ invoiceUrl cũ nếu không có link mới, báo khách INVOICE_ISSUED. Dành cho đơn mà Pancake không tự xuất
   * (chưa cấu hình, webhook rớt). Guard atomic trên invoiceStatus nên hai admin bấm cùng lúc chỉ một người ghi và
   * báo khách; đơn đã huỷ/trả không xuất hoá đơn.
   */
  async issueOrderInvoice(adminId: string, idOrCode: string, dto: { invoiceUrl?: string } = {}) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: idOrCode }, { code: idOrCode }] },
      select: { id: true, code: true, userId: true, status: true, paymentStatus: true, invoiceRequest: true, invoiceStatus: true, invoiceUrl: true },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
    if (!order.invoiceRequest) throw new BadRequestException(`Đơn ${order.code} chưa có yêu cầu xuất hoá đơn VAT.`);
    if (order.invoiceStatus === 'ISSUED') throw new BadRequestException(`Hoá đơn của đơn ${order.code} đã được phát hành.`);
    const closedMessage = `Đơn ${order.code} đã huỷ/trả — không xuất hoá đơn VAT.`;
    if (order.status === 'CANCELLED' || order.status === 'RETURNED') throw new BadRequestException(closedMessage);
    const refundedMessage = `Đơn ${order.code} đã hoàn tiền — không xuất hoá đơn VAT.`;
    if (order.paymentStatus === 'REFUNDED') throw new BadRequestException(refundedMessage);
    const invoiceUrl = dto.invoiceUrl?.trim() || undefined;
    // Khách thấy link này thành nút "Tải PDF": chỉ nhận tên miền nhà cung cấp hoá đơn, kể cả khi người nhập là ADMIN.
    if (invoiceUrl) {
      const urlError = vatInvoiceUrlError(invoiceUrl);
      if (urlError) throw new BadRequestException(urlError);
    }
    // Đơn huỷ/trả hay hoàn tiền xong giữa lúc đọc và lúc ghi (vd hoàn tiền tự động) cũng không được thành ISSUED.
    const res = await this.prisma.order.updateMany({
      where: {
        id: order.id,
        status: { notIn: ['CANCELLED', 'RETURNED'] },
        paymentStatus: { not: 'REFUNDED' },
        OR: [{ invoiceStatus: null }, { invoiceStatus: { not: 'ISSUED' } }],
      },
      data: { invoiceStatus: 'ISSUED', ...(invoiceUrl ? { invoiceUrl } : {}) },
    });
    if (res.count === 0) {
      const now = await this.prisma.order.findUnique({ where: { id: order.id }, select: { status: true, paymentStatus: true } });
      if (now?.status === 'CANCELLED' || now?.status === 'RETURNED') throw new BadRequestException(closedMessage);
      if (now?.paymentStatus === 'REFUNDED') throw new BadRequestException(refundedMessage);
      throw new BadRequestException(`Hoá đơn của đơn ${order.code} vừa được phát hành bởi người khác — bạn tải lại nhé.`);
    }
    this.logger.warn(`Admin ${adminId} ghi nhận đã xuất hoá đơn VAT đơn ${order.code}${invoiceUrl ? ` (${invoiceUrl})` : ''}.`);
    // Nút này không bấm lại được sau ISSUED: lỗi gửi thì xếp hàng thử lại (cùng khoá với webhook Pancake, khách nhận đúng một tin).
    await this.notifications
      .notifyWithRetry(order.userId, 'INVOICE_ISSUED', { order_code: order.code }, { dedupeKey: invoiceIssuedDedupeKey(order.id) }, `order=${order.code}`)
      .catch((e) => this.logger.error(`notify INVOICE_ISSUED lỗi (${order.userId}): ${safeErrorText(e)}`));
    return {
      ok: true,
      message: `Đã ghi nhận xuất hoá đơn VAT cho đơn ${order.code}.`,
      order: { id: order.id, code: order.code, invoiceStatus: 'ISSUED' as const, invoiceUrl: invoiceUrl ?? order.invoiceUrl },
    };
  }

  // ── Vận đơn thu gom Gomdon (thao tác admin) ──
  //
  // KHÔNG tự viết lại logic: GomdonOrderService.retryPush/cancelWaybill đã có claim nguyên tử + luật
  // "không tạo vận đơn thứ hai khi vận đơn cũ còn sống". Ở đây chỉ tìm đơn theo id HOẶC mã (như
  // updateOrderStatus), ghi vết ai bấm, và để nguyên lỗi của service (message tiếng Việt, đúng mã HTTP)
  // đi thẳng ra web — admin cần đọc đúng lý do bị từ chối.

  private async resolveOrderRef(idOrCode: string) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: idOrCode }, { code: idOrCode }] },
      select: { id: true, code: true, status: true, reversalEffectsAt: true, gomdonStatus: true, gomdonPartnerCode: true },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
    return order;
  }

  /**
   * Vết "Đã xử lý" trong lịch sử đơn (cùng trạng thái, khách không thấy: dòng giờ hành trình bỏ dòng cùng trạng thái). Việc đã đóng
   * xong, nên ghi vết lỗi chỉ cảnh báo chứ không làm hỏng thao tác. Đơn huỷ/trả chưa xong phần đảo cũng được ghi: cron chạy lại
   * (resyncReversalEffects) chỉ coi dòng có fromStatus khác toStatus là dòng đóng đơn nên dòng ghi chú này không làm nó nhầm.
   */
  private async logHandledInHistory(
    adminId: string,
    order: { id: string; code: string; status: OrderStatus; reversalEffectsAt?: Date | null },
    what: string,
    note?: string,
  ) {
    try {
      await this.prisma.orderStatusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: order.status,
          toStatus: order.status,
          actorType: 'ADMIN',
          actorId: adminId,
          note: `${what}${note ? ` — ${note}` : ''}`.slice(0, 1000),
        },
      });
    } catch (err) {
      this.logger.warn(`Không ghi được lịch sử "đã xử lý" của đơn ${order.code}: ${safeErrorText(err)}`);
    }
  }

  async retryGomdonPush(adminId: string, idOrCode: string, confirmedNoWaybill?: boolean) {
    const order = await this.resolveOrderRef(idOrCode);
    try {
      const res = await this.gomdonOrder.retryPush(order.id, { confirmedNoWaybill: confirmedNoWaybill === true });
      this.logger.warn(
        `Admin ${adminId} tạo lại vận đơn Gomdon đơn ${order.code} (trạng thái trước: ${order.gomdonStatus ?? 'null'}` +
          `${confirmedNoWaybill ? ', đã xác nhận KHÔNG có vận đơn trên Gomdon' : ''}).`,
      );
      return res;
    } catch (err) {
      this.logger.warn(
        `Admin ${adminId} tạo lại vận đơn Gomdon đơn ${order.code} bị từ chối: ${safeErrorText(err)}`,
      );
      throw err;
    }
  }

  async cancelGomdonWaybill(adminId: string, idOrCode: string) {
    const order = await this.resolveOrderRef(idOrCode);
    try {
      const res = await this.gomdonOrder.cancelWaybill(order.id);
      this.logger.warn(
        `Admin ${adminId} huỷ vận đơn Gomdon ${order.gomdonPartnerCode ?? '(chưa có mã)'} đơn ${order.code}: ${res.result}.`,
      );
      return res;
    } catch (err) {
      this.logger.warn(
        `Admin ${adminId} huỷ vận đơn Gomdon đơn ${order.code} bị từ chối: ${safeErrorText(err)}`,
      );
      throw err;
    }
  }

  /** Chạy lại việc sau giao cho một đơn (nút/endpoint admin) — không giới hạn cửa sổ ngày như cron. */
  async resyncDeliveredEffects(adminId: string, idOrCode: string) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: idOrCode }, { code: idOrCode }] },
      select: { id: true, code: true, status: true },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
    if (order.status !== 'DELIVERED') {
      throw new BadRequestException(`Đơn ${order.code} đang ${order.status}, không phải đơn đã giao — không có việc sau giao để chạy lại.`);
    }
    const result = await this.orderStatus.resyncDeliveredEffects(order.id);
    const detail =
      result.outcome === 'DONE' || result.outcome === 'INCOMPLETE'
        ? ` (cộng điểm: ${result.pointsCredited ? 'có' : 'không'}, khoá hoa hồng: ${result.commissionsLocked})`
        : '';
    await this.prisma.orderStatusHistory.create({
      data: {
        orderId: order.id,
        fromStatus: order.status,
        toStatus: order.status,
        actorType: 'ADMIN',
        actorId: adminId,
        note: `Admin chạy lại việc sau giao: ${result.outcome}${detail}`,
      },
    });
    this.logger.warn(`Admin ${adminId} chạy lại việc sau giao cho đơn ${order.code}: ${JSON.stringify(result)}.`);
    return { orderId: order.id, code: order.code, ...result };
  }

  /**
   * "Đã xử lý tay": admin đã xử lý vận đơn thu gom ngoài hệ thống → gomdonStatus MANUAL_HANDLED (guard
   * nguyên tử ở GomdonOrderService.markHandled), đơn rời hàng đợi "Cần xử lý thu gom". Ghi chú của admin
   * chỉ vào log vết (không ghi vào lịch sử vận chuyển khách nhìn thấy).
   */
  /**
   * "Đã xử lý" cho hàng đợi "Cần xử lý Pancake": người đã xem và xử lý xong việc Pancake báo (đang hoàn, hoàn một
   * phần, đơn bị xoá, trạng thái mâu thuẫn, hoàn tiền tay...) → đơn rời hàng đợi. Lý do cũ ghi vào log kèm admin.
   */
  async resolvePancakeAttention(adminId: string, idOrCode: string, note?: string) {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: idOrCode }, { code: idOrCode }] },
      select: { id: true, code: true, status: true, reversalEffectsAt: true, pancakeAttention: true },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
    // Việc hoàn tiền COD trả hàng (và đơn trả trước bị giữ sau Pancake 15) do Kế toán quyết ở mục "Hoàn tiền khách" (để lại vết trong lịch sử đơn); nhân viên kho bấm
    // "Đã xử lý" ở đây sẽ đóng việc mà không ai quyết hoàn hay không. Tra thẳng khoản chờ đối soát, không dựa vào chữ trong ô:
    // các chỗ ghi cả ô (hoàn tiền tay, ACK) có thể đã đè mất dòng COD.
    const open = await this.prisma.orderCustomerRefund.findFirst({
      where: { orderId: order.id, kind: 'RETURN', refKey: { in: [COD_RETURN_UNVERIFIED_REF, HELD_RETURN_UNVERIFIED_REF] }, status: 'UNVERIFIED' },
      select: { id: true },
    });
    if (open) {
      throw new BadRequestException(`Đơn ${order.code} còn khoản hoàn trả hàng chờ Kế toán quyết ở mục "Hoàn tiền khách" — xử lý ở đó trước.`);
    }
    const r = await this.prisma.order.updateMany({
      where: { id: order.id, pancakeAttentionAt: { not: null }, pancakeAttention: order.pancakeAttention },
      data: { pancakeAttention: null, pancakeAttentionAt: null },
    });
    if (r.count === 0) {
      const now = await this.prisma.order.findFirst({ where: { id: order.id }, select: { pancakeAttentionAt: true } });
      if (now?.pancakeAttentionAt) throw new BadRequestException(`Việc của đơn ${order.code} vừa thay đổi — tải lại rồi xử lý lại.`);
      throw new BadRequestException(`Đơn ${order.code} không còn trong hàng đợi cần xử lý Pancake.`);
    }
    const cleanNote = note?.trim().replace(/\s+/g, ' ').slice(0, 500);
    this.logger.warn(
      `Admin ${adminId} đánh dấu đã xử lý việc Pancake của đơn ${order.code}: "${order.pancakeAttention ?? ''}"` +
        `${cleanNote ? ` — ghi chú: ${cleanNote}` : ''}.`,
    );
    await this.logHandledInHistory(adminId, order, `Đã xử lý việc Pancake: ${order.pancakeAttention ?? ''}`.trimEnd(), cleanNote);
    return { ok: true, message: `Đơn ${order.code} đã rời hàng đợi cần xử lý Pancake.` };
  }

  /**
   * "Đã đối chiếu" khoản Pancake báo đã thanh toán mà đơn chưa gắn đúng đơn Pancake (cờ paymentUnlinkedAt). Gỡ bằng CAS theo mốc cờ người bấm
   * đã thấy: hai ADMIN bấm cùng lúc thì đúng một bên thắng, bên kia nhận 400; khoản Pancake mới tới giữa chừng (mốc đổi, cờ còn) thì 409. Không động vào paymentStatus hay tiền: việc ghi tiền về muộn/hoàn làm ở đường riêng
   * trước đó; đây chỉ đóng việc chờ đối chiếu và để lại ai/lúc nào/vì sao.
   */
  async resolvePaymentUnlinked(adminId: string, idOrCode: string, note: string, seenAt: string) {
    const order = await this.resolveOrderRef(idOrCode);
    const seen = new Date(seenAt);
    if (Number.isNaN(seen.getTime())) throw new BadRequestException('Mốc đã xem (seenAt) không hợp lệ.');
    // CAS theo ĐÚNG mốc người bấm đã thấy: khoản Pancake mới đẩy mốc lên nên bấm trên mốc cũ không đóng luôn khoản chưa ai xem.
    const r = await this.prisma.order.updateMany({
      where: { id: order.id, paymentUnlinkedAt: seen },
      data: { paymentUnlinkedAt: null, paymentUnlinkedFirstAt: null },
    });
    if (r.count === 0) {
      const now = await this.prisma.order.findUnique({ where: { id: order.id }, select: { paymentUnlinkedAt: true } });
      if (now?.paymentUnlinkedAt) {
        throw new ConflictException(`Có khoản Pancake mới báo đã thanh toán cho đơn ${order.code} — tải lại để xem trước khi đóng.`);
      }
      throw new BadRequestException(`Đơn ${order.code} không còn khoản Pancake báo đã thanh toán chờ đối chiếu.`);
    }
    const cleanNote = note.trim().replace(/\s+/g, ' ').slice(0, 500);
    this.logger.warn(`Admin ${adminId} đánh dấu đã đối chiếu khoản Pancake báo đã thanh toán của đơn ${order.code} (${order.status}) — ghi chú: ${cleanNote}.`);
    await this.logHandledInHistory(adminId, order, 'Đã đối chiếu khoản Pancake báo đã thanh toán', cleanNote);
    return { ok: true, message: `Đã đối chiếu khoản Pancake báo đã thanh toán của đơn ${order.code}.` };
  }

  async markGomdonHandled(adminId: string, idOrCode: string, note?: string) {
    const order = await this.resolveOrderRef(idOrCode);
    const cleanNote = note?.trim().replace(/\s+/g, ' ').slice(0, 500);
    try {
      const res = await this.gomdonOrder.markHandled(order.id, adminId);
      this.logger.warn(
        `Admin ${adminId} đánh dấu "Đã xử lý tay" vận đơn thu gom đơn ${order.code} (trạng thái trước: ${res.previousStatus})` +
          `${cleanNote ? ` — ghi chú: ${cleanNote}` : ''}.`,
      );
      await this.logHandledInHistory(adminId, order, `Đã xử lý việc thu gom: ${res.previousStatus}`, cleanNote);
      return res;
    } catch (err) {
      this.logger.warn(
        `Admin ${adminId} đánh dấu "Đã xử lý tay" đơn ${order.code} bị từ chối: ${safeErrorText(err)}`,
      );
      throw err;
    }
  }

  /**
   * Tình trạng tích hợp Gomdon cho màn cấu hình — CHỈ boolean, không bao giờ trả tài khoản/mật khẩu.
   * Để admin thấy vì sao bật công tắc mà khách vẫn không thấy lựa chọn thu gom (thiếu env).
   */
  async gomdonStatus() {
    const [cfg, toggle, enabled, connection] = await Promise.all([
      this.gomdonClient.getConfig(),
      this.config.get<unknown>(GOMDON_RECYCLING_TOGGLE_KEY, false),
      this.gomdonOrder.isRecyclingEnabled(),
      this.gomdonClient.getHealth(),
    ]);
    const pickupVisible = await computeWastePublicFlags(this.config, async () => enabled).then((f) => f.pickup, () => false);
    return {
      baseUrlSet: Boolean(cfg.baseUrl),
      credentialsSet: Boolean(cfg.phone && cfg.password),
      configured: Boolean(cfg.baseUrl && cfg.phone && cfg.password),
      webhookSecretSet: Boolean(process.env.GOMDON_WEBHOOK_SECRET?.trim()),
      recyclingToggle: toggle === true,
      recyclingEnabled: enabled,
      // Cổng thật của khách: chương trình, đường Thu kèm đơn và Gomdon cùng bật (recyclingEnabled chỉ là công tắc kỹ thuật).
      pickupVisible,
      // Lần gọi Gomdon gần nhất (chung mọi replica): đăng nhập bị từ chối thì checkout tự ẩn lựa chọn thu gom.
      connection,
    };
  }

  /** Nút "Kiểm tra kết nối": đăng nhập Gomdon thật (không tạo đơn nào). */
  async checkGomdonConnection(adminId: string) {
    const res = await this.gomdonClient.checkConnection();
    this.logger.warn(`Admin ${adminId} kiểm tra kết nối Gomdon: ${res.ok ? 'OK' : `lỗi — ${res.message}`}.`);
    return res;
  }

  /** Đánh dấu một báo động Gomdon đã xử lý — đơn rời hàng đợi "Cần xử lý thu gom" nếu không còn việc khác. */
  async resolveGomdonAlert(adminId: string, alertId: string) {
    const ok = await this.gomdonOrder.resolveAlert(alertId, adminId);
    if (!ok) throw new NotFoundException('Cảnh báo không tồn tại hoặc đã được xử lý.');
    this.logger.warn(`Admin ${adminId} đánh dấu đã xử lý cảnh báo Gomdon ${alertId}.`);
    return { ok: true as const };
  }

  // ── SystemConfig ──
  /**
   * Đọc config cho admin — MỌI khoá/field khớp /password|secret|token/i bị che (đệ quy trong JSON),
   * xem config-redaction.ts. Trước đây trả nguyên văn, kể cả mật khẩu Gomdon bản WIP lưu trong
   * shipping.gomdon.config.
   */
  async getConfig(category?: string) {
    if (category) return redactConfigRows(await this.config.getByCategory(category));
    const rows = redactConfigRows(await this.prisma.systemConfig.findMany({ orderBy: { category: 'asc' } }));
    // Khoá không còn code nào đọc (dead-config-keys.ts): UI hiện nhãn "Không dùng" thay vì để admin sửa vô ích.
    return rows.map((r) => ({ ...r, deprecated: isDeadConfigKey(r.key) }));
  }

  /**
   * Ghi config. GET đã che bí mật nên form JSON thô gửi lại chuỗi che khi admin bấm Lưu — khôi phục giá
   * trị thật ở đúng chỗ đó (restoreRedactedSecrets) thay vì ghi đè mật khẩu bằng "••••". Khoá có form
   * riêng (Gomdon, tích điểm) được kiểm luật trước khi ghi (admin-config-rules.ts).
   */
  async setConfig(adminId: string, key: string, value: object | string | number | boolean) {
    const existing = await this.prisma.systemConfig.findUnique({ where: { key }, select: { value: true } });
    // Không upsert khoá lạ: khoá gõ sai được tạo mới, không ai đọc, admin tưởng đã đổi cấu hình (ADMINOPS-3).
    if (!existing && !hasAdminConfigRule(key) && !SystemConfigService.hasWriteRule(key)) {
      throw new BadRequestException(`Không có khoá cấu hình "${key}". Kiểm tra lại tên khoá.`);
    }
    const restored = restoreRedactedSecrets(key, value, existing?.value) as object | string | number | boolean;
    const partners: Record<string, unknown> = {};
    for (const partnerKey of configPartnerKeys(key)) {
      const row = await this.prisma.systemConfig.findUnique({ where: { key: partnerKey }, select: { value: true } });
      partners[partnerKey] = row?.value;
    }
    validateAdminConfigValue(key, restored, partners);
    if (key === ZALO_LINK_TESTER_IDS_KEY) await this.assertZaloTestersExist(restored as string[]);
    await this.config.set(key, restored, adminId);
    this.logger.warn(`Admin ${adminId} cập nhật cấu hình ${key}.`);
    return { ok: true, key, value: redactValueForKey(key, restored) };
  }

  /**
   * Danh sách tester so với users.id. Admin dễ dán nhầm mã Zalo (cũng là chuỗi chữ số, qua được luật dạng mã), hoặc giữ mã tài khoản đã
   * gộp/đã khoá (JwtStrategy từ chối, không bao giờ gọi /me): lưu thì "đã lưu" mà không ai thấy nút. Chặn lúc lưu và nêu đúng mã.
   */
  private async assertZaloTestersExist(ids: string[]) {
    if (ids.length === 0) return;
    const found = await this.prisma.user.findMany({ where: { id: { in: ids }, mergedIntoId: null, isBlocked: false }, select: { id: true } });
    const known = new Set(found.map((u) => u.id));
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length) {
      throw new BadRequestException(
        `"${ZALO_LINK_TESTER_IDS_KEY}": mã ${missing.join(', ')} không phải tài khoản đang dùng (không có, đã gộp hoặc đã khoá). Bỏ các mã này hoặc dán đúng mã tài khoản (users.id).`,
      );
    }
  }

  // ── Coupons ──
  async createCoupon(data: {
    code: string;
    type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
    value: number;
    minOrder?: number;
    maxDiscount?: number;
    startAt: string;
    endAt: string;
    usageLimit?: number;
    perUserLimit?: number;
    scope: 'PUBLIC' | 'TIER' | 'USER_GROUP' | 'BIRTHDAY' | 'INVITE' | 'CLAIM';
    // DTO (RequiredScopeMeta) đã bắt buộc đúng field khi scope=TIER/USER_GROUP trước khi tới đây.
    scopeMeta?: { tierId?: string; userId?: string };
    newCustomerOnly?: boolean;
    listed?: boolean;
    title?: string;
  }, actor: CouponActor = SYSTEM_ACTOR) {
    const startAt = parseCouponInstant(data.startAt, 'start');
    const endAt = parseCouponInstant(data.endAt, 'end');
    assertCouponInput({ ...data, startAt, endAt });
    // Mã tạo ở đây chưa thuộc lô nào (lô sinh qua AdminCouponBatchService, không nhận `listed`).
    assertListable({ scope: data.scope, batch: null }, data.listed);
    const staffCaps = actor.staff ? await loadStaffCouponCaps(this.config) : null;
    if (staffCaps) assertStaffCouponCaps(data, staffCaps);
    // isCouponEligible so đúng id: mã trỏ tới hạng / người dùng không có thật thì không ai dùng được.
    const tierId = data.scope === 'TIER' ? data.scopeMeta?.tierId : undefined;
    if (tierId && !(await this.prisma.membershipTier.findUnique({ where: { id: tierId }, select: { id: true } }))) {
      throw new BadRequestException(`Hạng thành viên "${tierId}" không tồn tại — mã tạo ra sẽ không ai dùng được.`);
    }
    const ownerId = data.scope === 'USER_GROUP' ? data.scopeMeta?.userId : undefined;
    assertNotOwnCoupon(actor, ownerId);
    if (ownerId && !(await this.prisma.user.findUnique({ where: { id: ownerId }, select: { id: true } }))) {
      throw new BadRequestException(`Không tìm thấy người dùng "${ownerId}" — mã cá nhân tạo ra sẽ không ai dùng được.`);
    }
    const code = normalizeCouponCode(data.code);
    try {
      const write = (db: Prisma.TransactionClient | PrismaService) => db.coupon.create({
        data: {
          code,
          type: data.type,
          value: data.value,
          minOrder: data.minOrder,
          maxDiscount: data.maxDiscount,
          startAt,
          endAt,
          usageLimit: data.usageLimit,
          perUserLimit: data.perUserLimit ?? 1,
          scope: data.scope,
          // Trước đây KHÔNG ghi scopeMeta → coupon scope TIER/USER_GROUP tạo ra fail-closed ở MỌI
          // user trong isCouponEligible (coupon-scope.ts) — KHÔNG AI DÙNG ĐƯỢC, không lỗi khi tạo.
          scopeMeta: data.scopeMeta ? (data.scopeMeta as object) : undefined,
          newCustomerOnly: data.newCustomerOnly ?? false,
          listed: data.listed ?? false,
          title: cleanCouponTitle(data.title),
          createdById: actorUserId(actor),
          updatedById: actorUserId(actor),
        },
      });
      const created = staffCaps
        ? await this.prisma.$transaction(async (tx) => {
            await assertStaffDailyBudget(tx, actor.id, new Date(), staffCouponExposure(data, staffCaps), staffCaps);
            return write(tx);
          })
        : await write(this.prisma);
      this.logger.warn(`${actorLabel(actor)} tạo mã giảm giá ${code}: ${JSON.stringify(data)}`);
      return created;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException(`Mã ${code} đã tồn tại.`);
      }
      throw err;
    }
  }

  /**
   * Danh sách mã cho tab Voucher (ADMINOPS-8). Mặc định ẩn voucher cá nhân sinh tự động (USER_GROUP:
   * chào mừng/sinh nhật/mua chung/vòng quay — hàng nghìn dòng) trừ khi lọc đúng scope đó, và mã thuộc lô thẻ hộp hàng
   * (xem theo lô ở AdminCouponBatchService) trừ khi tìm theo mã.
   */
  async listCoupons(q: { page: number; limit: number; q?: string; scope?: string; status?: CouponListStatus }, actor: CouponActor = SYSTEM_ACTOR) {
    const now = new Date();
    const keyword = q.q ? normalizeCouponCode(q.q) : '';
    const where: Prisma.CouponWhereInput = {
      ...(keyword ? { code: { contains: escapePrismaLike(keyword) } } : {}),
      ...(q.scope ? { scope: q.scope as Prisma.CouponWhereInput['scope'] } : keyword ? {} : { scope: { not: 'USER_GROUP' } }),
      ...(keyword ? {} : { batch: null }),
      // Tìm theo mã bỏ lọc lô; nhân viên chỉ được thấy mã lô do chính mình tạo, không thì dò `q=-` là lộ cả mã thẻ của lô khác để đem nhận.
      ...(actor.staff ? { OR: [{ batch: null }, { createdById: actor.id }] } : {}),
      ...(q.status === 'active' ? { isActive: true, startAt: { lte: now }, endAt: { gte: now } } : {}),
      ...(q.status === 'upcoming' ? { isActive: true, startAt: { gt: now } } : {}),
      ...(q.status === 'inactive' ? { isActive: false } : {}),
      ...(q.status === 'expired' ? { isActive: true, endAt: { lt: now } } : {}),
    };
    const { skip, take } = skipTake(q.page, q.limit);
    let rows: Awaited<ReturnType<typeof this.prisma.coupon.findMany>>;
    let total: number;
    if (!keyword && !q.scope && !actor.staff) {
      ({ rows, total } = await this.listDefaultCoupons(q.status, now, skip, take));
    } else {
      [rows, total] = await Promise.all([
        this.prisma.coupon.findMany({ where, orderBy: { startAt: 'desc' }, skip, take }),
        this.prisma.coupon.count({ where }),
      ]);
    }
    const ids = rows.map((r) => r.id);
    // Hiệu quả tiền (số đơn, GMV, tiền giảm, giá trị đơn trung bình) đọc cùng lượt với số lượt dùng: một truy vấn gom cho cả trang, xem coupon-roi.ts.
    const [grouped, roi] = await Promise.all([
      ids.length ? this.prisma.couponRedemption.groupBy({ by: ['couponId'], where: { couponId: { in: ids } }, _count: { _all: true } }) : [],
      couponRoiBatch(this.prisma, ids),
    ]);
    const used = new Map(grouped.map((g) => [g.couponId, g._count._all]));
    const claimIds = rows.filter((r) => r.scope === 'CLAIM').map((r) => r.id);
    const claimed = new Map(
      claimIds.length
        ? (
            await this.prisma.couponClaim.groupBy({ by: ['couponId'], where: { couponId: { in: claimIds } }, _count: { _all: true } })
          ).map((g) => [g.couponId, g._count._all])
        : [],
    );
    return paginated(
      rows.map((r) => ({
        ...r,
        redeemedCount: used.get(r.id) ?? 0,
        claimedCount: r.scope === 'CLAIM' ? claimed.get(r.id) ?? 0 : null,
        ...(roi.get(r.id) ?? ZERO_COUPON_ROI),
      })),
      q.page,
      q.limit,
      total,
    );
  }

  /**
   * Trang mặc định của tab Voucher (không tìm theo mã, không lọc scope, không phải nhân viên) bằng SQL thô: Prisma gửi enum dưới
   * dạng CAST($1::text AS ...) nên Postgres không chứng minh được vị từ `scope <> 'USER_GROUP'` khớp partial index
   * coupons_admin_list_idx và quét tuần tự cả bảng (hàng nghìn voucher cá nhân); chữ nghĩa thì chứng minh được. Một truy vấn
   * lấy cả trang lẫn tổng (COUNT OVER) thay cho findMany + count.
   */
  private async listDefaultCoupons(status: CouponListStatus | undefined, now: Date, skip: number, take: number) {
    const byStatus =
      status === 'active'
        ? Prisma.sql`AND "isActive" AND "startAt" <= ${now} AND "endAt" >= ${now}`
        : status === 'upcoming'
          ? Prisma.sql`AND "isActive" AND "startAt" > ${now}`
          : status === 'inactive'
            ? Prisma.sql`AND NOT "isActive"`
            : status === 'expired'
              ? Prisma.sql`AND "isActive" AND "endAt" < ${now}`
              : Prisma.empty;
    const filter = Prisma.sql`"scope" <> 'USER_GROUP' AND "batch" IS NULL ${byStatus}`;
    const page = await this.prisma.$queryRaw<{ id: string; total: number }[]>(Prisma.sql`
      SELECT "id", COUNT(*) OVER ()::int AS total FROM "coupons" WHERE ${filter} ORDER BY "startAt" DESC LIMIT ${take} OFFSET ${skip}`);
    // Trang vượt quá cuối danh sách: không có dòng để mang tổng, đếm riêng (hiếm).
    const total =
      page[0]?.total ??
      (skip > 0 ? ((await this.prisma.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT COUNT(*)::int AS n FROM "coupons" WHERE ${filter}`))[0]?.n ?? 0) : 0);
    if (page.length === 0) return { rows: [], total };
    const found = await this.prisma.coupon.findMany({ where: { id: { in: page.map((r) => r.id) } } });
    const byId = new Map(found.map((c) => [c.id, c]));
    return { rows: page.flatMap((r) => byId.get(r.id) ?? []), total };
  }

  /** Sửa nhanh mã đang chạy: tắt/bật, gia hạn/rút ngắn, đổi tổng lượt. Không sửa giá trị (tạo mã mới). */
  async updateCoupon(
    id: string,
    data: { isActive?: boolean; endAt?: string; usageLimit?: number | null; listed?: boolean; title?: string | null },
    actor: CouponActor = SYSTEM_ACTOR,
  ) {
    const coupon = await this.prisma.coupon.findUnique({ where: { id } });
    if (!coupon) throw new NotFoundException('Không tìm thấy mã giảm giá.');
    if (coupon.scope === 'USER_GROUP') assertNotOwnCoupon(actor, (coupon.scopeMeta as { userId?: string } | null)?.userId);
    let raise = 0;
    let staffCaps: StaffCouponCaps | null = null;
    if (actor.staff) {
      await assertStaffCreatedCoupons(this.prisma, [coupon.createdById]);
      // Mã đang tắt mà người sửa cuối là ADMIN: nhân viên không sửa gì cả. Chỉ chặn việc bật lại thì nhân viên sửa tên/tắt-lại để ghi đè updatedById rồi tự bật.
      if (!coupon.isActive) await assertNotDisabledByAdmin(this.prisma, [coupon.updatedById], 'mã');
      const turningOffOnly = data.isActive === false && data.endAt === undefined && data.usageLimit === undefined;
      if (!turningOffOnly) {
        staffCaps = await loadStaffCouponCaps(this.config);
        const usageLimit = data.usageLimit !== undefined ? data.usageLimit : coupon.usageLimit;
        assertStaffCouponCaps({ ...coupon, usageLimit }, staffCaps);
        raise = staffCouponExposure({ ...coupon, usageLimit }, staffCaps) - staffCouponExposure(coupon, staffCaps);
      }
    }
    assertListable(coupon, data.listed);
    const patch: Prisma.CouponUpdateInput = {};
    if (data.isActive !== undefined) patch.isActive = data.isActive;
    if (data.listed !== undefined) patch.listed = data.listed;
    if (data.title !== undefined) patch.title = cleanCouponTitle(data.title);
    if (data.endAt !== undefined) {
      const endAt = parseCouponInstant(data.endAt, 'end');
      if (endAt <= coupon.startAt) throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu.');
      if (endAt <= new Date()) {
        throw new BadRequestException('Ngày kết thúc đã qua. Muốn dừng mã ngay thì tắt mã thay vì đặt hạn trong quá khứ.');
      }
      patch.endAt = endAt;
    }
    if (data.usageLimit !== undefined) {
      assertClaimUsageLimit(coupon, data.usageLimit);
      patch.usageLimit = data.usageLimit;
    }
    const by = actorUserId(actor);
    if (by) patch.updatedById = by;
    const limitChanged = data.usageLimit !== undefined && data.usageLimit !== null;
    // Nhân viên ghi có điều kiện theo đúng trạng thái đã đọc (isActive + người sửa cuối): quản trị viên vừa tắt mã giữa lúc đọc và ghi thì lệnh này 409, không bật lại đè lên.
    const writeCoupon = async (db: Prisma.TransactionClient | PrismaService) => {
      if (!actor.staff) return db.coupon.update({ where: { id }, data: patch });
      try {
        return await db.coupon.update({ where: { id, isActive: coupon.isActive, updatedById: coupon.updatedById }, data: patch });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025') throw new ConflictException('Mã vừa được người khác sửa, tải lại rồi thử lại.');
        throw err;
      }
    };
    const updated =
      (staffCaps && raise > 0) || limitChanged
        ? await this.prisma.$transaction(async (tx) => {
            if (staffCaps && raise > 0) await assertStaffDailyBudget(tx, coupon.createdById!, coupon.createdAt, raise, staffCaps);
            if (limitChanged) {
              // redeemInTx chỉ tăng usedCount khi mã có trần, nên mã đang không giới hạn có usedCount = 0 dù đã có lượt dùng.
              // Khoá dòng mã (cùng dòng redeem tăng usedCount) rồi đếm lại redemption đang có và ghi usedCount = số đếm,
              // để chốt `usedCount < usageLimit` ở checkout đúng ngay từ lượt đầu sau khi đặt trần.
              // Khe còn lại (chấp nhận, chỉ lệch vài lượt, tự đúng ở lần đổi trần kế tiếp): (1) đặt đơn đã đọc mã lúc chưa có
              // trần và đang bay thì không tăng usedCount, nên có thể vượt trần; (2) release đã đọc mã lúc chưa có trần thì
              // không trừ usedCount, nó xoá redemption sau khi admin đếm nên usedCount cao hơn thực tế một lượt; (3) hạ trần
              // mã đang có trần chỉ so với số redemption đếm được, đơn đang bay chưa kịp ghi redemption vẫn lọt qua.
              await tx.$queryRaw`SELECT "id" FROM "coupons" WHERE "id" = ${id} FOR UPDATE`;
              const redeemed = await tx.couponRedemption.count({ where: { couponId: id } });
              if (data.usageLimit! < redeemed) {
                throw new BadRequestException(`Mã đã được dùng ${redeemed} lượt, tổng lượt không được nhỏ hơn số này.`);
              }
              patch.usedCount = redeemed;
            }
            return writeCoupon(tx);
          }, { maxWait: 15_000, timeout: 60_000 }).catch(throwIfLockBusy)
        : await writeCoupon(this.prisma);
    this.logger.warn(`${actorLabel(actor)} cập nhật mã giảm giá ${coupon.code}: ${JSON.stringify(data)}`);
    return updated;
  }

  // ── Import bảng giá đại lý theo bậc (§ back-office "admin Excel giá") ──
  /** Xem trước một lần nhập giá sỉ (CSV "sku,giá" hoặc rows JSON) cho một bậc: không ghi gì. */
  async previewDealerPrices(tierId: string, input: { csv?: string; rows?: { sku?: unknown; price?: unknown }[] }) {
    await this.assertDealerTier(tierId);
    const maxDiscount = await this.config.get<unknown>(DEALER_MAX_DISCOUNT_KEY, DEFAULT_DEALER_MAX_DISCOUNT);
    return publicPreview(await classifyDealerPrices(this.prisma, tierId, this.dealerPriceRows(input), { maxDiscount }));
  }

  /**
   * Nhập/đè giá đại lý cho 1 BẬC: ghi Variation.dealerPrices[tierId] (MERGE, không mất bậc khác) + DealerPriceHistory (old→new,
   * ai đổi). Một transaction, khoá các biến thể theo id, phân loại lại lúc ghi: còn dòng sai định dạng / dưới sàn chiết khấu
   * đại lý (dealerPriceFloor) hay trên giá lẻ / SKU lặp → 400, không ghi dòng nào. SKU không khớp bỏ qua và trả lại;
   * `skipped` = dòng không đổi + không khớp.
   */
  async importDealerPrices(adminId: string, tierId: string, input: { csv?: string; rows?: { sku?: unknown; price?: unknown }[] }) {
    await this.assertDealerTier(tierId);
    const parsed = this.dealerPriceRows(input);
    const maxDiscount = await this.config.get<unknown>(DEALER_MAX_DISCOUNT_KEY, DEFAULT_DEALER_MAX_DISCOUNT);
    return this.prisma.$transaction(
      async (tx) => {
        const preview = await classifyDealerPrices(tx, tierId, parsed, { lock: true, maxDiscount });
        if (!preview.canApply) {
          throw new BadRequestException(
            preview.blocking > 0
              ? `Có ${preview.blocking} dòng lỗi (giá không đọc được, thấp hơn sàn chiết khấu đại lý hoặc cao hơn giá lẻ, SKU lặp) — sửa file rồi xem trước lại. Chưa ghi dòng nào.`
              : 'Không có giá nào cần đổi.',
          );
        }
        const changes = preview.rows.filter((r) => r.status === 'OK');
        for (const r of changes) {
          await tx.variation.update({ where: { id: r.variationId! }, data: { dealerPrices: { ...r.dealerPrices, [tierId]: r.price! } } });
        }
        await tx.dealerPriceHistory.createMany({
          data: changes.map((r) => ({
            variationId: r.variationId!,
            sku: r.sku,
            tierId,
            oldPrice: r.currentPrice,
            newPrice: r.price!,
            changedBy: adminId,
          })),
        });
        this.logger.log(`Admin ${adminId} nhập giá sỉ bậc ${tierId}: đổi ${changes.length}, không đổi ${preview.counts.UNCHANGED}, không khớp ${preview.counts.NOT_FOUND}.`);
        const notFound = preview.rows.filter((r) => r.status === 'NOT_FOUND').map((r) => r.sku);
        return {
          tierId,
          updated: changes.length,
          unchanged: preview.counts.UNCHANGED,
          notFound,
          skipped: preview.counts.UNCHANGED + notFound.length,
        };
      },
      { timeout: 60_000 },
    );
  }

  private async assertDealerTier(tierId: string) {
    const tier = await this.prisma.dealerTier.findUnique({ where: { id: tierId } });
    if (!tier) throw new BadRequestException('Bậc đại lý không tồn tại.');
  }

  private dealerPriceRows(input: { csv?: string; rows?: { sku?: unknown; price?: unknown }[] }) {
    const rows = input.csv ? parseDealerPriceCsv(input.csv) : dealerPriceRowsFromJson(input.rows ?? []);
    if (rows.length === 0) throw new BadRequestException('Không có dòng giá nào — dán 2 cột "sku,giá".');
    if (rows.length > DEALER_PRICE_CSV_MAX_ROWS) {
      throw new BadRequestException(`Tối đa ${DEALER_PRICE_CSV_MAX_ROWS} dòng mỗi lần nhập (file có ${rows.length} dòng) — chia nhỏ file.`);
    }
    return rows;
  }

  /** Lịch sử đổi giá đại lý (mới nhất trước), lọc theo biến thể hoặc SKU, kèm tên sản phẩm, bậc và người đổi. */
  async getDealerPriceHistory(filter: { variationId?: string; sku?: string }, page: number, limit: number) {
    const sku = filter.sku?.trim();
    const where: Prisma.DealerPriceHistoryWhereInput = {
      ...(filter.variationId ? { variationId: filter.variationId } : {}),
      ...(sku ? { sku: { contains: escapePrismaLike(sku), mode: 'insensitive' } } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.dealerPriceHistory.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: { variation: { select: { name: true, product: { select: { name: true } } } } },
        ...skipTake(page, limit),
      }),
      this.prisma.dealerPriceHistory.count({ where }),
    ]);
    const tierIds = [...new Set(items.map((h) => h.tierId))];
    const adminIds = [...new Set(items.map((h) => h.changedBy))];
    const [tiers, admins] = await Promise.all([
      tierIds.length ? this.prisma.dealerTier.findMany({ where: { id: { in: tierIds } }, select: { id: true, name: true } }) : [],
      adminIds.length ? this.prisma.user.findMany({ where: { id: { in: adminIds } }, select: { id: true, fullName: true } }) : [],
    ]);
    const tierName = new Map(tiers.map((t) => [t.id, t.name]));
    const adminName = new Map(admins.map((a) => [a.id, a.fullName]));
    const data = items.map(({ variation, ...h }) => ({
      ...h,
      productName: variation?.product.name ?? null,
      variationName: variation?.name ?? null,
      tierName: tierName.get(h.tierId) ?? null,
      changedByName: adminName.get(h.changedBy) ?? null,
    }));
    return paginated(data, page, limit, total);
  }

  // ── Kiểm duyệt sản phẩm của đối tác ──
  /**
   * Hàng chờ duyệt: sản phẩm mới/bị sửa khi chưa bán, và sản phẩm ĐANG BÁN có bản sửa nội dung chờ duyệt (R3-MERCHANT-4).
   * Dòng có bản sửa mang nội dung MỚI ở các trường thường (cái admin sẽ duyệt) và nội dung đang bán ở `live` để đối chiếu.
   */
  async listPendingMerchantProducts(page: number, requestedLimit: number) {
    const limit = Math.min(requestedLimit, 50);
    const where = PENDING_MERCHANT_PRODUCT_WHERE;
    const [items, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        // Không chọn `images`/`thumbnail`: ảnh tải thẳng lên là base64 tới ~1,5 MB/ảnh, cả bản sống lẫn bản nháp (xem pendingImageRefs).
        select: {
          id: true,
          slug: true,
          name: true,
          brand: true,
          brandId: true,
          categoryIds: true,
          tags: true,
          description: true,
          shortDesc: true,
          ingredients: true,
          certifications: true,
          basePrice: true,
          salePrice: true,
          isActive: true,
          approvalStatus: true,
          rejectReason: true,
          fulfilment: true,
          pancakeLinkCode: true,
          storefrontId: true,
          createdAt: true,
          updatedAt: true,
          storefront: { select: { id: true, title: true, subdomain: true, ownerUserId: true } },
          variations: { orderBy: VARIATION_ORDER_BY, select: { id: true, name: true, sku: true, retailPrice: true, salePrice: true, stock: true, isActive: true } },
          editDraft: { select: { name: true, description: true, shortDesc: true, updatedAt: true } },
        },
        // Bản sửa mới của sản phẩm cũ phải nổi lên đầu như sản phẩm mới đăng.
        orderBy: { updatedAt: 'desc' },
        ...skipTake(page, limit),
      }),
      this.prisma.product.count({ where }),
    ]);
    // Màn duyệt phải thấy sản phẩm nào (thương hiệu, tồn, lượt bán) sẽ bị chuyển khi bấm Duyệt (R2-MERCHANT-1).
    const [imageRefs, links] = await Promise.all([this.pendingImageRefs(items.map((p) => p.id)), describePancakeLinks(this.prisma, items)]);
    const data = items.map(({ editDraft, ...p }) => {
      const img = imageRefs.get(p.id);
      const source = editDraft ? 'draft' : 'product';
      const shown = editDraft
        ? { name: editDraft.name, description: editDraft.description, shortDesc: editDraft.shortDesc, thumbnail: img?.draftThumb ?? null, images: img?.draftImages ?? [] }
        : { thumbnail: img?.thumb ?? null, images: img?.images ?? [] };
      return {
        ...p,
        ...shown,
        thumbnail: adminProductImageRef(p.id, source, 'thumb', shown.thumbnail),
        images: shown.images.map((tag, i) => adminProductImageRef(p.id, source, i, tag) as string),
        isEdit: !!editDraft,
        editVersion: editDraft ? editDraft.updatedAt.toISOString() : null,
        live: editDraft ? { name: p.name, description: p.description, shortDesc: p.shortDesc, thumbnail: adminProductImageRef(p.id, 'product', 'thumb', img?.thumb ?? null) } : null,
        pancakeLink: links.get(p.id) ?? null,
      };
    });
    return paginated(data, page, limit, total);
  }

  /**
   * Ảnh của cả trang hàng chờ duyệt bằng MỘT truy vấn, tính mã băm ngay trong Postgres: Node chỉ nhận `data:<10 ký tự md5>` cho ảnh
   * base64 (hoặc nguyên URL/đường dẫn) chứ không nhận chính ảnh, nên một trang 50 dòng không còn có thể đẩy heap 512 MB tới OOM.
   */
  private async pendingImageRefs(ids: string[]) {
    const out = new Map<string, { thumb: string | null; images: string[]; draftThumb: string | null; draftImages: string[] | null }>();
    if (ids.length === 0) return out;
    const rows = await this.prisma.$queryRaw<{ id: string; thumb: string | null; images: string[]; draftThumb: string | null; draftImages: string[] | null }[]>`
      SELECT p."id" AS "id",
        CASE WHEN p."thumbnail" LIKE 'data:%' THEN 'data:' || left(md5(p."thumbnail"), 10) ELSE p."thumbnail" END AS "thumb",
        ARRAY(SELECT CASE WHEN e LIKE 'data:%' THEN 'data:' || left(md5(e), 10) ELSE e END FROM unnest(p."images") WITH ORDINALITY AS t(e, n) ORDER BY n) AS "images",
        CASE WHEN d."thumbnail" LIKE 'data:%' THEN 'data:' || left(md5(d."thumbnail"), 10) ELSE d."thumbnail" END AS "draftThumb",
        CASE WHEN d."id" IS NULL THEN NULL
          ELSE ARRAY(SELECT CASE WHEN e LIKE 'data:%' THEN 'data:' || left(md5(e), 10) ELSE e END FROM unnest(d."images") WITH ORDINALITY AS t(e, n) ORDER BY n) END AS "draftImages"
      FROM "products" p LEFT JOIN "product_edit_drafts" d ON d."productId" = p."id"
      WHERE p."id" IN (${Prisma.join(ids)})`;
    for (const r of rows) out.set(r.id, r);
    return out;
  }

  /** Ảnh base64 của sản phẩm chờ duyệt (bản đang có hoặc bản sửa chờ duyệt) cho màn duyệt; chỉ đọc đúng một ảnh, không kéo cả mảng. */
  async merchantProductImage(productId: string, source: 'product' | 'draft', slot: 'thumb' | number): Promise<{ mime: string; data: Buffer }> {
    if (slot !== 'thumb' && !(Number.isInteger(slot) && slot >= 0 && slot < 1000)) throw new NotFoundException('Không tìm thấy ảnh.');
    // `?v=` của đường dẫn chỉ để đổi cache, cố ý không đối chiếu: luôn phát ảnh hiện tại; lúc duyệt đã kiểm editVersion/updatedAt (lệch thì 409).
    const table = Prisma.raw(source === 'draft' ? '"product_edit_drafts"' : '"products"');
    const key = Prisma.raw(source === 'draft' ? '"productId"' : '"id"');
    const column = slot === 'thumb' ? Prisma.raw('"thumbnail"') : Prisma.sql`"images"[${slot + 1}::int]`;
    const rows = await this.prisma.$queryRaw<{ image: string | null }[]>(Prisma.sql`SELECT ${column} AS "image" FROM ${table} WHERE ${key} = ${productId} LIMIT 1`);
    const decoded = decodeServedImage(rows[0]?.image);
    if (!decoded) throw new NotFoundException('Không tìm thấy ảnh.');
    return decoded;
  }

  /**
   * Sản phẩm đối tác đang giữ biến thể Pancake ("Tubu giao hộ" đã duyệt) — nơi admin gỡ liên kết và xác nhận hàng ký gửi.
   * `consignment: 'PENDING'` chỉ lấy liên kết nhận lại còn chờ xác nhận, khớp số "Việc cần xử lý".
   */
  async listLinkedMerchantProducts(page: number, limit: number, consignment?: 'PENDING') {
    const where: Prisma.MerchantPancakeLinkWhereInput = consignment === 'PENDING' ? CONSIGNMENT_PENDING_LINK_WHERE : { unlinkedAt: null };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.merchantPancakeLink.findMany({
        where,
        orderBy: { linkedAt: 'desc' },
        ...skipTake(page, limit),
        select: {
          id: true,
          linkedAt: true,
          takeover: true,
          stockAtLink: true,
          consignmentConfirmedAt: true,
          originProductId: true,
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              thumbnail: true,
              isActive: true,
              approvalStatus: true,
              storefront: { select: { id: true, title: true, subdomain: true } },
            },
          },
          variation: { select: { pancakeId: true, name: true, stock: true } },
          originProduct: { select: { id: true, name: true, slug: true, brand: true, isActive: true } },
        },
      }),
      this.prisma.merchantPancakeLink.count({ where }),
    ]);
    return paginated(items, page, limit, total);
  }

  /**
   * "Gỡ liên kết": trả biến thể Pancake về sản phẩm gốc (bật lại nếu lần liên kết đã tắt nó), tắt bán sản phẩm đối tác và báo
   * đối tác. Đối tác mở bán lại thì sản phẩm về chờ duyệt.
   */
  async unlinkMerchantProduct(adminId: string, productId: string, reason: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, name: true, storefront: { select: { ownerUserId: true } } },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');
    const why = reason.trim() || 'Tubu gỡ liên kết';
    const link = await this.prisma.$transaction((tx) =>
      unlinkTubuFulfilledVariation(tx, productId, { actorId: adminId, reason: why, deactivate: true, legacy: 'throw' }),
    );
    if (!link) throw new BadRequestException('Sản phẩm này không còn liên kết mã Pancake nào.');
    markCardPricesChanged();
    this.logger.warn(`Admin ${adminId} gỡ liên kết Pancake của sản phẩm đối tác ${productId}: ${why}`);
    const ownerId = product.storefront?.ownerUserId;
    if (ownerId) {
      await this.notifications
        .notify(ownerId, 'MERCHANT_PRODUCT_UNLINKED', { product_name: product.name, reason: why })
        .catch((e: unknown) => this.logger.warn(`Báo đối tác gỡ liên kết ${productId} lỗi: ${safeErrorText(e)}`));
    }
    return { ok: true, originProductId: link.originProductId };
  }

  /**
   * Duyệt món lần đầu (giá có thể vừa đổi sang biến thể Pancake) chạy lại luật giá cho các suất Giờ vàng đang hoặc sắp mở của món:
   * suất đã lệch khung thì không duyệt, rollback cả lần duyệt, để admin sửa hoặc gỡ suất trước (W418b).
   */
  private async assertFlashRulesOnApproval(tx: Pick<Prisma.TransactionClient, 'flashSaleItem'>, productId: string): Promise<void> {
    const items = await tx.flashSaleItem.findMany({
      where: { variation: { productId }, flashSale: { isActive: true, endAt: { gt: new Date() } } },
      select: { id: true, flashPrice: true, variation: { select: { retailPrice: true, salePrice: true } }, flashSale: { select: { title: true } } },
    });
    if (items.length === 0) return;
    const bounds = await readFlashBounds(this.config);
    const bad = items.find((it) => flashHiddenReason(it, bounds) !== null);
    if (bad) {
      throw new BadRequestException(
        `Món có suất trong Giờ vàng "${bad.flashSale.title}" nhưng giá hiện tại không còn khớp mức giảm: ${flashHiddenReason(bad, bounds)} Sửa hoặc gỡ suất đó rồi duyệt lại.`,
      );
    }
  }

  /**
   * Duyệt/từ chối một dòng ở màn "Duyệt SP đối tác". Dòng "Bản sửa chờ duyệt" mang `editVersion` (lần sửa gần nhất admin đã xem)
   * và chỉ xử lý được đúng bản đó: bản đã bị admin khác xử lý, đối tác sửa tiếp hoặc sửa lại về nội dung đang bán đều trả 400 chứ
   * không bao giờ rơi sang duyệt cả sản phẩm — sản phẩm đang bán không thể bị từ chối/gỡ Pancake bởi một cú bấm trên dòng đã cũ.
   * Dòng sản phẩm chờ duyệt lần đầu (không có `editVersion`) chỉ đổi được sản phẩm còn PENDING_REVIEW.
   */
  async reviewMerchantProduct(
    adminId: string,
    productId: string,
    approve: boolean,
    rejectReason?: string,
    confirmTakeover = false,
    editVersion?: string,
    seen: MerchantReviewSeen = {},
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { storefront: { select: { ownerUserId: true } }, editDraft: true },
    });
    if (!product) throw new NotFoundException('Không tìm thấy sản phẩm.');
    const reason = approve ? null : (rejectReason?.trim() || 'Không đạt tiêu chuẩn xanh của Tubu Tree');
    if (editVersion !== undefined) {
      const seenAt = new Date(editVersion).getTime();
      if (product.approvalStatus !== 'APPROVED' || !product.editDraft || product.editDraft.updatedAt.getTime() !== seenAt) {
        throw staleEditReview();
      }
      return this.reviewProductEdit(adminId, product, product.editDraft, approve, reason);
    }

    // Admin đã gửi mã thấy trên màn duyệt thì chỉ duyệt đúng mã đó: đối tác đổi mã sau khi admin mở danh sách có thể là mã của một
    // sản phẩm Tubu đang bán khác mà admin chưa hề xem. Không gửi (client khác màn duyệt) thì duyệt theo mã đang có, ghi cảnh báo.
    // Cùng quy ước cho phiên bản nội dung (`updatedAt` của dòng lúc tải danh sách): đối tác sửa tên, mô tả, ảnh, giá sau đó thì
    // nội dung lên sàn là nội dung admin chưa từng xem, nên gửi mà lệch là 409 (R5-PARTNER-1).
    const sentCode = seen.pancakeCode ?? undefined;
    const codeSent = sentCode !== undefined;
    const seenCode = sentCode?.trim() || null;
    const readCode = product.pancakeLinkCode ?? null;
    const seenVersion = seenVersionTime(seen.updatedAt);
    const seenTakeover = seenValue(seen.takeoverProductId);
    if (product.approvalStatus === 'PENDING_REVIEW') {
      if (codeSent && seenCode !== readCode) throw pancakeCodeChanged(readCode);
      if (seenVersion !== undefined && product.updatedAt.getTime() !== seenVersion) throw productContentChanged();
    }

    // CAS cố định theo PENDING_REVIEW (không theo trạng thái vừa đọc): hai admin cùng mở danh sách chờ duyệt, A bấm Duyệt còn
    // B bấm Từ chối hai giây sau thì trước đây B ghi đè kết quả của A mà A không hề biết. Nay người thứ hai nhận 409 rõ ràng
    // thay vì lặng lẽ lật ngược quyết định, kể cả khi sản phẩm đã APPROVED và đang bán.
    // "Tubu giao hộ" (D4): chuyển biến thể Pancake sang sản phẩm (hoặc trả về sản phẩm gốc khi từ chối) trong CÙNG
    // transaction — mã vừa bị sản phẩm khác lấy thì rollback cả lần duyệt. Hạn tx rộng: liên kết chờ khoá dòng gian hàng của lần
    // tắt cờ đối tác đang kiểm vướng mắc (tx đó tới 60 giây); hạn mặc định 5 giây sẽ thành 503 "thử lại" (P2028) thay vì 409 rõ ràng.
    const linked = await this.prisma.$transaction(async (tx) => {
      // Cả mã Pancake đang xin liên kết và phiên bản nội dung: đối tác đổi mã hay sửa giữa lúc admin xem và bấm thì không duyệt
      // nhầm mã hay nội dung admin chưa xem.
      const moved = await tx.product.updateMany({
        where: {
          id: productId,
          approvalStatus: 'PENDING_REVIEW',
          pancakeLinkCode: product.pancakeLinkCode,
          ...(seenVersion !== undefined ? { updatedAt: new Date(seenVersion) } : {}),
        },
        data: { approvalStatus: approve ? 'APPROVED' : 'REJECTED', rejectReason: reason, approvedAt: approve ? new Date() : null },
      });
      if (moved.count === 0) {
        const now = await tx.product.findUnique({
          where: { id: productId },
          select: { approvalStatus: true, pancakeLinkCode: true, updatedAt: true },
        });
        if (!now || now.approvalStatus !== 'PENDING_REVIEW') throw productAlreadyReviewed(now?.approvalStatus);
        if ((now.pancakeLinkCode ?? null) !== readCode) throw pancakeCodeChanged(now.pancakeLinkCode);
        if (seenVersion !== undefined && now.updatedAt?.getTime() !== seenVersion) throw productContentChanged();
        throw productAlreadyReviewed(now.approvalStatus);
      }
      if (approve) {
        // Từ lúc này endpoint ảnh phát ảnh của sản phẩm: đổi thumbnail data URL trùng ảnh đầu sang đường dẫn trong cùng giao dịch
        // (đọc lại dưới khoá dòng vừa ghi, không dùng bản đọc trước giao dịch có thể đã cũ).
        const live = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { thumbnail: true, images: true } });
        const thumbnail = storedThumbnailOf(productId, live.thumbnail, live.images[0], true);
        if (thumbnail !== live.thumbnail) await tx.product.update({ where: { id: productId }, data: { thumbnail } });
        const linkedResult = await linkTubuFulfilledVariation(tx, product, { adminId, confirmTakeover, takeoverProductId: seenTakeover });
        await this.assertFlashRulesOnApproval(tx, productId);
        return linkedResult;
      }
      // Từ chối đặt approvedAt về null: sản phẩm hết công khai, endpoint ảnh trả 404 cho đường dẫn thumbnail đã ghi lúc còn công khai,
      // màn duyệt sẽ vỡ ảnh nếu đối tác sửa tiếp mà không đổi nội dung (thumbnail không được ghi lại). Trả thumbnail về data URL ảnh đầu.
      const live = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { thumbnail: true, images: true } });
      const thumbnail = storedThumbnailOf(productId, live.thumbnail, live.images[0], false);
      if (thumbnail !== live.thumbnail) await tx.product.update({ where: { id: productId }, data: { thumbnail } });
      // Sản phẩm chờ duyệt đang giữ biến thể Pancake mà bị từ chối: trả biến thể về sản phẩm gốc để SKU vẫn bán được.
      await unlinkTubuFulfilledVariation(tx, productId, { actorId: adminId, reason: reason ?? '', deactivate: false });
      return undefined;
    }, { maxWait: 15_000, timeout: 60_000 });
    // Duyệt (lên sàn, nhận biến thể Pancake) hay từ chối (trả biến thể về sản phẩm gốc) đổi giá thẻ: bộ lọc "Đang ưu đãi" đọc lại ngay.
    markCardPricesChanged();
    const updated = await this.prisma.product.findUniqueOrThrow({ where: { id: productId } });

    if (approve && readCode) {
      const notSent = [
        codeSent ? null : 'mã Pancake đã xem',
        linked?.takeover && seenTakeover === undefined ? `sản phẩm đang bán bị chuyển (${linked.originProductId})` : null,
      ].filter((x): x is string => !!x);
      if (notSent.length > 0) {
        this.logger.warn(
          `Admin ${adminId} duyệt mã Pancake ${readCode} (liên kết ${linked?.linkId ?? 'không tạo mới'}, sản phẩm đối tác ${productId}) mà không gửi ${notSent.join(' và ')}.`,
        );
      }
    }
    if (approve && seenVersion === undefined) {
      this.logger.warn(
        `Admin ${adminId} duyệt sản phẩm đối tác ${productId} (${product.name}) mà request thiếu expectedUpdatedAt nên không biết admin đã xem nội dung nào.`,
      );
    }

    this.logger.warn(
      `Admin ${adminId} đã ${approve ? 'DUYỆT' : 'TỪ CHỐI'} sản phẩm đối tác ${productId} (${product.name})`,
    );
    const ownerId = product.storefront?.ownerUserId;
    if (ownerId) {
      await this.notifications
        .notify(ownerId, approve ? 'MERCHANT_PRODUCT_APPROVED' : 'MERCHANT_PRODUCT_REJECTED', {
          product_name: product.name,
          reason: reason ?? '',
        })
        .catch((e: unknown) => this.logger.warn(`Báo đối tác kết quả duyệt ${productId} lỗi: ${safeErrorText(e)}`));
    }

    return updated;
  }

  /**
   * Duyệt/từ chối bản sửa nội dung của sản phẩm ĐANG BÁN (R3-MERCHANT-4). Sản phẩm vẫn APPROVED và giữ liên kết Pancake suốt
   * thời gian chờ; duyệt thì nội dung mới ghi đè, từ chối thì nội dung đang bán giữ nguyên. Xoá bản chờ có điều kiện theo lần
   * sửa gần nhất admin đã xem: hai admin cùng bấm, hoặc đối tác sửa tiếp giữa lúc admin đọc và bấm, chỉ một bên thắng.
   */
  private async reviewProductEdit(
    adminId: string,
    product: { id: string; name: string; storefront: { ownerUserId: string | null } | null },
    draft: { id: string; name: string; description: string; shortDesc: string | null; images: string[]; thumbnail: string | null; updatedAt: Date },
    approve: boolean,
    reason: string | null,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const taken = await tx.productEditDraft.deleteMany({ where: { id: draft.id, updatedAt: draft.updatedAt } });
      if (taken.count === 0) throw staleEditReview();
      await tx.product.update({
        where: { id: product.id },
        data: approve
          ? {
              name: draft.name,
              description: draft.description,
              shortDesc: draft.shortDesc,
              images: draft.images,
              thumbnail: storedThumbnailOf(product.id, draft.thumbnail, draft.images[0], true),
              rejectReason: null,
            }
          : { rejectReason: reason },
      });
    });
    if (approve) this.imageResize?.invalidateRegistry();
    const updated = await this.prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    this.logger.warn(
      `Admin ${adminId} đã ${approve ? 'DUYỆT' : 'TỪ CHỐI'} bản sửa của sản phẩm đối tác ${product.id} (${product.name})`,
    );
    const ownerId = product.storefront?.ownerUserId;
    if (ownerId) {
      await this.notifications
        .notify(ownerId, approve ? 'MERCHANT_PRODUCT_EDIT_APPROVED' : 'MERCHANT_PRODUCT_EDIT_REJECTED', {
          product_name: approve ? draft.name : product.name,
          reason: reason ?? '',
        })
        .catch((e: unknown) => this.logger.warn(`Báo đối tác kết quả duyệt bản sửa ${product.id} lỗi: ${safeErrorText(e)}`));
    }
    return updated;
  }
}
