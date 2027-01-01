'use client';

import type { QueryClient } from '@tanstack/react-query';
import { apiBlob, apiDownload, apiFetch } from './client-api';
import { sendWithCancelReason } from './cancel-reason-labels';
import { vnDateKey } from './week';
import type { GomdonAlertView } from './recycling';
import type { SubscriptionPauseReason } from '@tubutree/app-core/subscription-pause-copy';
import type { SubscriptionMrrReport } from '@tubutree/app-core/api/subscriptions';
import type {
  AdminGiftRedemptionRowDTO, AdminWasteGiftDTO, AdminWasteItemDTO, AdminWastePointDTO, AdminWastePointQuery,
  AdminWasteRequestQuery, AdminWasteRequestRowDTO, GiftRedemptionDTO, GiftRedemptionsQuery,
  WasteCloseLostRequest, WasteConfirmRequest, WasteConfirmResultDTO, WasteCostRequest, WasteGiftCancelRequest,
  WasteGiftUpsertRequest, WasteItemUpsertRequest, WastePerkReviewRequest, WastePointMonthlyReportDTO, WastePointStaffAddRequest,
  WastePointUpsertRequest, WasteOverviewDTO, WasteReceiveRequest, WasteReceiveResultDTO, WasteRejectRequest,
  WasteRejectResultDTO, WasteReopenRequest, WasteRequestAdminDetailDTO, WasteReverseRequest, WasteReverseResultDTO,
  WasteUnmatchedCreateRequest, WasteUnmatchedDTO, WasteUnmatchedResolveRequest, WasteUnmatchedStatus,
  WasteUserFlagsDTO, WasteUserFlagsUpdateRequest,
  AdminExternalAttemptListResponse,
  AdminExternalPhotoClaimListResponse,
  AdminExternalPhotoClaimPhotosResponse,
  ApproveExternalPhotoClaimBody,
  ApproveExternalPhotoClaimResponse,
  ExternalPhotoClaimState,
  ExternalPhotoVoidCode,
  AdminExternalClaimListResponse,
  AdminAttachAttemptResponse,
  AdminExternalClaimAttentionFilter,
  AdminExternalClaimDetail,
  AdminReverseClaimResponse,
  AdminTransferClaimResponse,
  ExternalClaimDailyFunnel,
  ExternalClaimFunnel,
  ExternalClaimFunnelPeriod,
  ExternalClaimState,
  ExternalPointsReadiness,
  GoodwillCreditList,
  GoodwillCreditResult,
  GoodwillKind,
  ZaloBridgeState,
  LaunchWatchDTO,
  NoelMetricsDTO,
  NoelWindowDays,
  PromoRoiDTO,
  ReminderPreviewCounts,
  ReminderPreviewItem,
  ReminderPreviewKey,
  RepurchaseCallList,
  RepurchaseCallPhone,
  WeeklyGrowthDTO } from '@tubutree/shared-types';

export interface DealerApp {
  id: string;
  businessName: string;
  ownerName: string;
  phone: string;
  address: string;
  taxCode: string | null;
  hasCccdFront: boolean;
  hasCccdBack: boolean;
  hasStoreFront: boolean;
  /** Người nộp từng bị thu hồi quyền CTV; duyệt hồ sơ không mở lại quyền rút hoa hồng. */
  applicantAffiliateRevoked: boolean;
  status: string;
  createdAt: string;
}
/** Ảnh trong danh sách của admin (đường dẫn `/admin/...` do API trả thay cho base64): cần token nên tải bằng apiBlob. */
export const getAdminImage = (ref: string) => apiBlob(ref);
export type DealerAppImageField = 'cccdFront' | 'cccdBack' | 'storeFront';
/** Ảnh hồ sơ đại lý: API trả byte ảnh (base64 đã giải mã) hoặc JSON `{ url }` cho ảnh trên host upload. */
export const getDealerAppImage = (id: string, field: DealerAppImageField) =>
  apiBlob(`/admin/dealer-applications/${encodeURIComponent(id)}/images/${field}`);
export interface AdminUser {
  id: string;
  fullName: string | null;
  phone: string | null;
  role: string;
  /** Điểm Xanh lô thường (có hạn). Tổng khách thấy = pointsBalance + pointsConvertedBalance. */
  pointsBalance: number;
  /** Lô quy đổi từ xu cũ (không hết hạn). API cũ chưa trả → coi như 0. */
  pointsConvertedBalance?: number;
  createdAt: string;
  isBlocked?: boolean;
  blockedAt?: string | null;
  blockedReason?: string | null;
}
/** Khớp model OrderItem của API (snapshot tên SP/biến thể + đơn giá lúc mua). */
export interface AdminOrderItem {
  id: string;
  // Tên field khớp đúng OrderItem thật (Prisma) — trước đây field đặt tên sai
  // (productTitle/variationTitle/sku/price không tồn tại trên OrderItem) khiến panel chi tiết
  // đơn ở admin luôn hiện "undefined" cho tên SP/biến thể/giá, chỉ số lượng+tổng còn đúng vì
  // trùng tên field tình cờ.
  productName: string;
  variationName?: string | null;
  unitPrice: number;
  quantity: number;
  total: number;
  /** Số lượng đang đặt trước (đơn đại lý vượt tồn) — 0 với đơn khác. */
  backorderedQty?: number;
}
/** Ảnh chụp địa chỉ giao lúc đặt (Order.shippingAddress). Mọi trường có thể thiếu với đơn cũ / đơn tạo tay. */
export interface AdminShippingAddress {
  recipient?: string;
  phone?: string;
  street?: string;
  ward?: string;
  district?: string;
  province?: string;
}
/** Yêu cầu xuất hoá đơn VAT khách gửi lúc thanh toán (Order.invoiceRequest). */
export interface AdminInvoiceRequest {
  taxCode?: string;
  companyName?: string;
  address?: string;
  email?: string;
}
export type AdminInvoiceStatus = 'NOT_REQUESTED' | 'REQUESTED' | 'ISSUED' | 'FAILED';
export interface AdminOrderStaffNote {
  note: string;
  updatedAt: string;
  updatedById: string;
  updatedByName: string | null;
}

/**
 * `PUT /admin/orders/:id/staff-note` (ADMIN + CSKH, đơn còn mở). `baseUpdatedAt` = mốc của ghi chú đang thấy (null khi chưa có):
 * người khác vừa lưu chen giữa thì 409. Chữ rỗng là xoá.
 */
export const saveOrderStaffNote = (orderId: string, note: string, baseUpdatedAt: string | null) =>
  apiFetch<{ orderId: string; code: string; changed: boolean; staffNote: AdminOrderStaffNote | null }>(`/admin/orders/${encodeURIComponent(orderId)}/staff-note`, {
    method: 'PUT',
    body: { note, baseUpdatedAt },
  });

export interface AdminOrder {
  id: string;
  code: string;
  status: string;
  /** RETAIL | DEALER (cột Order.type — listOrders trả nguyên dòng). */
  type?: string;
  /**
   * Chỉ có trên đơn DEALER: true = "Ghi công nợ" (có dòng ghi nợ trong sổ công nợ đại lý), false = trả
   * trước (chờ chuyển khoản). Xem AdminService.listOrders.
   */
  dealerOnCredit?: boolean;
  total: number;
  paymentMethod: string;
  paymentStatus?: string;
  shippingFee?: number;
  discountTotal?: number;
  /** Tiền hàng theo đơn giá gốc (cột Order.subtotal), chưa trừ chiết khấu. */
  subtotal?: number;
  /** Tổng các khoản giảm (Order.discount) và các phần của nó; đơn cũ chỉ có tổng, các phần bằng 0. */
  discount?: number;
  couponCode?: string | null;
  couponDiscount?: number;
  comboDiscount?: number;
  tierDiscount?: number;
  pointsDiscount?: number;
  /** Nơi tạo đơn; `subscription` = đơn đặt định kỳ, tổng giảm là ưu đãi đặt định kỳ. */
  source?: string | null;
  /** Điểm Xanh khách đã dùng cho đơn — trả lại khi huỷ. */
  pointsUsed?: number;
  /** true = CTV lên đơn hộ khách cuối: tiền huỷ/trả hoàn cho khách cuối, không hoàn cho CTV (OrderReversalService.refundEndCustomer). */
  placedForCustomer?: boolean;
  /** CTV được ghi công / gian hàng giới thiệu — có thì chi tiết đơn tải khối "Giới thiệu & hoa hồng". */
  referrerUserId?: string | null;
  storefrontId?: string | null;
  note?: string | null;
  /** Ghi chú nội bộ CSKH/Admin cho kho (không phải lời khách, không tới khách). null = chưa có. */
  staffNote?: AdminOrderStaffNote | null;
  createdAt: string;
  updatedAt?: string;
  shippingAddress?: AdminShippingAddress | null;
  invoiceRequest?: AdminInvoiceRequest | null;
  invoiceStatus?: AdminInvoiceStatus | null;
  invoiceUrl?: string | null;
  shippingPartner?: string | null;
  shippingCode?: string | null;
  shippingStatus?: string | null;
  /** Thu gom vật liệu tái chế (vận đơn đổi hàng Gomdon/BestExpress) — xem lib/recycling.ts. */
  hasRecyclingPickup?: boolean;
  recyclingNote?: string | null;
  gomdonOrderId?: string | null;
  /** Mã vận đơn BestExpress. */
  gomdonPartnerCode?: string | null;
  /** Mã Gomdon "1".."12" hoặc trạng thái nội bộ (AWAITING_PAYMENT/CREATING/NEEDS_MANUAL_CHECK/FAILED/NOT_CONFIGURED). */
  gomdonStatus?: string | null;
  gomdonStatusAt?: string | null;
  /** CANCELLED | FAILED | TOO_LATE | NOT_NEEDED | MANUAL_HANDLED — kết quả huỷ vận đơn khi đơn bị huỷ. */
  gomdonCancelStatus?: string | null;
  /** Lý do đơn nằm trong hàng đợi "Cần xử lý Pancake" (webhook mâu thuẫn / bị chặn); null = không cần xử lý. */
  pancakeAttention?: string | null;
  pancakeAttentionAt?: string | null;
  /** Lúc Pancake báo đã thanh toán mà đơn chưa gắn đúng đơn Pancake (chờ đối chiếu sao kê); chỉ có nghĩa khi đơn còn UNPAID. */
  paymentUnlinkedAt?: string | null;
  /** Mốc khoản chưa gắn đầu tiên của đợt hiện tại (paymentUnlinkedAt bị đẩy lên mỗi khoản mới). */
  paymentUnlinkedFirstAt?: string | null;
  /** Mã đơn bên kho Pancake; null = chưa lên kho. */
  pancakeOrderId?: string | null;
  /** WAITING_PAYMENT | WAITING_STOCK | PENDING | PUSHING | SYNCED | FAILED | NOT_CONFIGURED | SKIPPED | STALE (PancakeOrderService). */
  pancakePushStatus?: string | null;
  /** Lỗi gần nhất khi đẩy / cập nhật / huỷ đơn bên Pancake. */
  pancakeSyncError?: string | null;
  /** Loại lỗi đẩy gần nhất: DATA | CONFIG | REJECTED | TRANSIENT; null/thiếu = chưa phân loại (API cũ). */
  pancakeErrorKind?: string | null;
  /** Lần cron tự đẩy lại kế tiếp (ISO); null = không còn lần nào, người phải bấm "Đẩy lại Pancake". API cũ chưa trả. */
  pancakeNextRetryAt?: string | null;
  /** "Đẩy lại Pancake" có nhận đơn không, do API quyết (cùng vị từ với retryPushByAdmin): NOW nhận, WAIT đơn đang chờ việc khác, NEVER không bao giờ; null = đã lên Pancake; thiếu = API cũ. */
  pancakeRetry?: 'NOW' | 'WAIT' | 'NEVER' | null;
  /** Việc đơn đang chờ khi pancakeRetry = WAIT (khách thanh toán, đủ hàng đặt trước, vận đơn Gomdon...). */
  pancakeRetryWaitingFor?: string | null;
  pancakePushAttempts?: number;
  pancakeLastAttemptAt?: string | null;
  /** PENDING | CANCELLED | NOT_FOUND | TOO_LATE | FAILED — kết quả huỷ bên Pancake khi đơn bị huỷ. */
  pancakeCancelStatus?: string | null;
  /** Báo động Gomdon chưa xử lý (mới nhất trước, tối đa 10). */
  gomdonAlerts?: GomdonAlertView[];
  deliveredAt?: string | null;
  /** Mốc việc sau giao (cộng Điểm Xanh, khoá hoa hồng CTV, thưởng giới thiệu) đã xong; null trên đơn DELIVERED = chưa xong. */
  deliveredEffectsAt?: string | null;
  user?: {
    id: string;
    phone: string | null;
    fullName: string | null;
  } | null;
  items?: AdminOrderItem[];
  /** Trạng thái API sẽ nhận ngay lúc này (AdminService.listOrders, cùng luật OrderStatusService.setStatus). */
  allowedTransitions?: string[];
  /** true = đơn lẻ chuyển khoản còn UNPAID, chưa huỷ/trả → nút "Đã nhận tiền". */
  canConfirmPayment?: boolean;
  /** true = đơn lẻ chuyển khoản đã huỷ/trả, chưa ghi nhận tiền → nút "Ghi nhận tiền về muộn" (khoản hoàn vào hàng đợi, D2). */
  canRecordLatePayment?: boolean;
  /** TUBU = kho Tubu (qua Pancake); MERCHANT = gian hàng đối tác tự giao, không bao giờ lên Pancake. */
  fulfiller?: 'TUBU' | 'MERCHANT' | string;
  fulfillerStorefront?: { title: string } | null;
  /** Khoản hoàn của đơn, cũ nhất trước (trừ khoản đã bỏ qua) — "Đang hoàn tiền" khi khoản chuyển khoản còn Chờ/Đang chuyển. */
  customerRefunds?: AdminOrderRefund[];
  /** SĐT khách vãng lai gõ khi đặt trên web không đăng nhập (đã che với người xem bị che SĐT); null = không phải đơn vãng lai web. */
  guestPhone?: string | null;
  /** guest = đơn vãng lai (web không đăng nhập, hay phiên `guest_` Mini App); merged = đơn vãng lai web đã gộp vào tài khoản Zalo. */
  guestSource?: 'guest' | 'merged' | null;
  /** Tên nguồn khách chụp trên đơn lúc đặt (Shopee, Thẻ hộp hàng 2612…); null = không rõ nguồn. */
  entrySourceLabel?: string | null;
  firstTouchCampaign?: string | null;
  /** Hạn chuyển khoản ghi cho khách (ISO), đúng mốc cron tự huỷ; null = đơn không chờ tiền hay hệ thống đã thôi tự huỷ. */
  paymentDeadline?: string | null;
  /** Hạn khách trả của đơn giữ chỗ ngắn (Giờ vàng, đơn hoa chuyển khoản trước). */
  paymentHoldUntil?: string | null;
  /** Chỉ có ở đơn hoa chuyển khoản trước đang chờ tiền: lúc hệ thống tự huỷ (ISO); null = không tự huỷ, người trực phải xem. API cũ không trả. */
  autoCancelAt?: string | null;
  /** Lần huỷ mới nhất của đơn đã huỷ: lý do, ai huỷ, lúc huỷ (cũng là lúc nhả giữ kho). */
  cancellation?: AdminOrderCancellation | null;
  /** Số ngày đứng yên ở "đã xác nhận" hoặc "đã đóng gói"; null = chưa quá mốc `orders.stuck_days`. */
  stuckDays?: number | null;
  /** Nút Xoá (chỉ ADMIN, cờ `orders.admin_delete_enabled`): vắng = không có nút, chuỗi = lý do không xoá được, null = xoá được. */
  deleteBlock?: string | null;
  /** Đơn chuyển khoản huỷ chưa đủ 7 ngày: hộp xác nhận xoá nhắc tiền có thể về trễ. */
  recentTransfer?: boolean;
  /** Số tin MSS đã nhắc khách chuyển khoản (webhook payment_rescue, hợp đồng W4-02); null/vắng = MSS chưa báo. */
  paymentRemindersSent?: number | null;
  /** Lúc MSS nhắc chuyển khoản gần nhất (ISO); null/vắng = MSS chưa báo. */
  paymentLastRemindedAt?: string | null;
}

export interface AdminOrderCancellation {
  at: string;
  note: string | null;
  /** ADMIN | CUSTOMER | MERCHANT | PANCAKE | SYSTEM */
  actorType: string;
  /** Hệ thống tự huỷ vì quá hạn thanh toán (cron hay MSS báo quá hạn chuyển khoản). */
  overdue: boolean;
  /** Mã lý do huỷ; null ở đơn cũ. */
  reasonCode?: string | null;
}

/** Khoản hoàn ở danh sách đơn admin (AdminService ORDER_LIST_REFUNDS): không kèm tài khoản ngân hàng của khách. */
export interface AdminOrderRefund {
  id: string;
  kind: AdminCustomerRefundKind;
  method: AdminCustomerRefundMethod;
  status: AdminCustomerRefundStatus;
  amount: number;
  createdAt: string;
  completedAt: string | null;
}
export interface DashboardStats {
  /** Tiền đã thu: đơn đã thanh toán hoặc COD đã giao (không gồm đơn đại lý ghi công nợ), trừ đơn huỷ/trả và phần đã hoàn khi trả một phần. */
  totalRevenue: number;
  /** Giá trị đơn còn hiệu lực (gồm COD chưa thu) — API cũ chưa trả thì vắng. */
  gmv?: number;
  /** COD đang giao/chờ giao chưa thu tiền. */
  codPendingValue?: number;
  returnedOrders?: number;
  pendingReturns?: number;
  /** Tổng tiền đã hoàn cho các yêu cầu trả hàng đã duyệt. */
  returnRefundTotal?: number;
  /** Tổng dư nợ đại lý (đơn ghi công nợ chưa trả qua sổ công nợ) — không nằm trong doanh thu đã thu. */
  dealerDebtOutstanding?: number;
  totalOrders: number;
  pendingOrders: number;
  shippingOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  /** Chỉ tài khoản thật; phiên khách vãng lai đếm riêng ở `guestUsers` (API cũ chưa trả thì vắng). */
  totalUsers: number;
  guestUsers?: number;
  totalAffiliates: number;
  totalProducts: number;
  plantedTreesCount: number;
  recentOrders: {
    id: string;
    code: string;
    total: number;
    status: string;
    paymentMethod: string;
    createdAt: string;
    user?: { fullName: string | null; phone: string | null } | null;
  }[];
}
export interface ConfigRow {
  key: string;
  value: unknown;
  description: string | null;
  category: string;
  /** true = khoá không code nào đọc (GET /admin/config gắn): sửa vô tác dụng, API từ chối ghi. */
  deprecated?: boolean;
}
export interface Page<T> {
  data: T[];
  meta: { page: number; limit: number; total: number };
}

/**
 * Chuẩn hoá về `Page<T>`: API trả `{ data, meta }` (paginated()), BE cũ từng trả mảng trần. Trước đây
 * helper `unwrapList` chỉ lấy `data` và VỨT meta → tab Đổi/Trả (limit 20) và Đại lý (limit 100) cắt cụt
 * im lặng, không ai biết còn hồ sơ cũ hơn — mà với hàng chờ, hồ sơ cũ nhất lại là hồ sơ quá hạn nhất.
 */
export function asPage<T>(res: T[] | Page<T> | null | undefined, page: number, limit: number): Page<T> {
  if (Array.isArray(res)) return { data: res, meta: { page, limit, total: res.length } };
  if (res && Array.isArray(res.data)) return { data: res.data, meta: res.meta ?? { page, limit, total: res.data.length } };
  return { data: [], meta: { page, limit, total: 0 } };
}

/** getNextPageParam cho useInfiniteQuery: còn dòng chưa tải → trang kế, hết → undefined. */
export function nextPageParam(meta: Page<unknown>['meta']): number | undefined {
  return meta.page * meta.limit < meta.total ? meta.page + 1 : undefined;
}

/**
 * Gộp các trang "Tải thêm" của một hàng đợi. Bỏ trùng theo id: sau khi duyệt 1 hồ sơ, refetch các trang
 * đã tải với offset lệch 1 dòng nên 1 hồ sơ có thể nằm ở 2 trang.
 *
 * `oldestFirst` (hàng CHỜ duyệt): xếp cũ nhất lên đầu — hồ sơ chờ lâu nhất cần xử lý trước. HẠN CHẾ: API
 * (admin.service listDealerApplications/listReturnRequests) chỉ xếp `createdAt desc` và không nhận tham số
 * thứ tự (DTO có forbidNonWhitelisted → gửi `order=` là 400), nên đây chỉ là sắp xếp TRONG phần đã tải; khi
 * `hasMore` thì hồ sơ cũ nhất thật sự vẫn còn ở các trang chưa tải — UI phải nói rõ điều đó.
 */
export function mergeQueuePages<T extends { id: string; createdAt: string }>(
  pages: Page<T>[] | undefined,
  oldestFirst: boolean,
): { items: T[]; total: number; hasMore: boolean; label: string } {
  if (!pages || pages.length === 0) return { items: [], total: 0, hasMore: false, label: 'Hiển thị 0/0' };
  const seen = new Set<string>();
  const items: T[] = [];
  for (const p of pages) {
    for (const row of p.data) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      items.push(row);
    }
  }
  if (oldestFirst) items.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const last = pages[pages.length - 1]!;
  const total = Math.max(last.meta.total, items.length);
  return { items, total, hasMore: nextPageParam(last.meta) !== undefined, label: `Hiển thị ${items.length}/${total}` };
}

/** Phân trang kiểu Trang trước / Trang sau (cổng đối tác): nhãn "Hiển thị 21–40/45" + trạng thái nút. */
export function pageRange(
  meta: { page: number; limit: number },
  total: number,
  shown: number,
): { label: string; totalPages: number; hasPrev: boolean; hasNext: boolean } {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, meta.limit)));
  const from = (meta.page - 1) * meta.limit + 1;
  const label = shown > 0 ? `Hiển thị ${from}–${from + shown - 1}/${total}` : `Hiển thị 0/${total}`;
  return { label, totalPages, hasPrev: meta.page > 1, hasNext: meta.page < totalPages };
}

/** Cỡ trang hàng đợi admin = @Max(100) của PaginationQuery (apps/api/src/common/pagination.ts). */
export const ADMIN_QUEUE_PAGE_SIZE = 100;

/** `order`: 'asc' cho hàng CHỜ duyệt (chờ lâu nhất lên đầu, đúng trên MỌI trang); bỏ trống = mới nhất trước. */
export type QueueOrder = 'asc' | 'desc';
const queueQuery = (page: number, limit: number, status?: string, order?: QueueOrder, q?: string) =>
  `page=${page}&limit=${limit}${status ? `&status=${encodeURIComponent(status)}` : ''}${order ? `&order=${order}` : ''}${q?.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`;

export const listDealerApps = (status?: string, page = 1, limit = ADMIN_QUEUE_PAGE_SIZE, order?: QueueOrder) =>
  apiFetch<DealerApp[] | Page<DealerApp>>(`/admin/dealer-applications?${queueQuery(page, limit, status, order)}`).then((res) =>
    asPage(res, page, limit),
  );
export const reviewDealerApp = (id: string, approve: boolean, tierId?: string, reason?: string) =>
  apiFetch(`/admin/dealer-applications/${id}/review`, { method: 'POST', body: { approve, tierId, reason } });

// ── Đổi / Trả (§6.4) ──
export interface AdminReturnLine {
  orderItemId: string;
  quantity: number;
  /** Tiền hàng hoàn của dòng (chốt khi duyệt; 0 khi chưa duyệt). */
  refundAmount: number;
  productName: string | null;
  variationName: string | null;
  orderedQuantity: number | null;
}
export interface AdminReturnRequest {
  id: string;
  orderId: string;
  userId: string;
  reason: string;
  /** Mã lý do khách chọn (DEFECTIVE/WRONG_ITEM/...) và nhãn tiếng Việt; null ở yêu cầu cũ. */
  reasonCode?: string | null;
  reasonLabel?: string | null;
  images: string[];
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  refundMethod: string;
  bankName?: string | null;
  bankAccountNo?: string | null;
  bankAccountName?: string | null;
  shopFault?: boolean | null;
  fullReturn?: boolean;
  refundAmount?: number | null;
  shippingRefund?: number;
  pointsRefunded?: number;
  receivedAt?: string | null;
  items?: AdminReturnLine[];
  adminNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  order?: {
    id: string;
    code: string;
    total: number;
    status: string;
    paymentMethod: string;
    pancakeOrderId?: string | null;
    placedForCustomer?: boolean;
    /** MERCHANT = gian hàng đối tác tự giao: hàng trả về gian hàng, gian hàng xác nhận nhận hàng (không về kho Tubu). */
    fulfiller?: string;
    fulfillerStorefront?: { title: string } | null;
  } | null;
  user?: {
    id: string;
    fullName: string | null;
    phone: string | null;
  } | null;  /** Khoản hoàn thật của yêu cầu (khoản RETURN): khách có thể đã đổi ngân hàng → Ví, Tubu có thể chưa chuyển. */
  refund?: {
    method: 'WALLET' | 'MANUAL_TRANSFER';
    status: AdminCustomerRefundStatus;
    amount: number;
    bankName: string | null;
    bankAccountNo: string | null;
  } | null;
}
/** `q`: mã đơn chính xác, SĐT hoặc tên khách. */
export const listReturnRequests = (status?: string, page = 1, limit = ADMIN_QUEUE_PAGE_SIZE, order?: QueueOrder, q?: string) =>
  apiFetch<AdminReturnRequest[] | Page<AdminReturnRequest>>(`/admin/return-requests?${queueQuery(page, limit, status, order, q)}`).then(
    (res) => asPage(res, page, limit),
  );
/** Số tiền/điểm sẽ hoàn nếu duyệt ngay (BE tính, không ghi gì) — bước xác nhận của admin (D3). */
export interface AdminReturnPreview {
  requestId: string;
  shopFault: boolean;
  defaultShopFault: boolean;
  isFull: boolean;
  goods: number;
  shipping: number;
  refund: number;
  moneyRefundable: boolean;
  destination: {
    method: 'WALLET' | 'BANK' | 'END_CUSTOMER';
    bankName?: string | null;
    accountNumber?: string | null;
    accountName?: string | null;
  };
  pointsUsedBack: number;
  pointsEarnedBack: number;
  lines: { orderItemId: string; productName: string; variationName: string; quantity: number; orderedQuantity: number; refundAmount: number }[];
  pancakeTask: boolean;
  /** Hàng trả về kho Tubu hay về gian hàng đối tác tự giao. */
  returnTo?: { kind: 'TUBU' | 'MERCHANT'; name: string };
}
export const previewReturnRequest = (id: string, shopFault?: boolean) =>
  apiFetch<AdminReturnPreview>(
    `/admin/return-requests/${encodeURIComponent(id)}/preview${shopFault === undefined ? '' : `?shopFault=${shopFault}`}`,
  );
/** Duyệt gửi kèm số tiền admin đã thấy: BE tính lại khác số này (yêu cầu khác vừa duyệt) thì từ chối 409 để xem lại. */
export const reviewReturnRequest = (
  id: string,
  approve: boolean,
  note?: string,
  opts: { shopFault?: boolean; expectedRefund?: number } = {},
) =>
  apiFetch<AdminReturnRequest>(`/admin/return-requests/${encodeURIComponent(id)}/review`, {
    method: 'POST',
    body: { approve, note, ...opts },
  });
/** Hàng trả đã về kho: lúc này BE mới cộng lại tồn kho các dòng trả. */
export const markReturnReceived = (id: string) =>
  apiFetch<AdminReturnRequest>(`/admin/return-requests/${encodeURIComponent(id)}/received`, { method: 'POST', body: {} });

// ── Nhập giá đại lý B2B & số lượng bán ngoài ──
export type DealerPriceImportStatus = 'OK' | 'UNCHANGED' | 'NOT_FOUND' | 'INVALID' | 'OUT_OF_RANGE' | 'DUPLICATE';
export interface DealerPricePreview {
  tierId: string;
  rows: {
    line: number;
    sku: string;
    input: string;
    status: DealerPriceImportStatus;
    price: number | null;
    currentPrice: number | null;
    retailPrice: number | null;
    productName: string | null;
    variationName: string | null;
    message: string | null;
  }[];
  counts: Record<DealerPriceImportStatus, number>;
  blocking: number;
  canApply: boolean;
}
/** Xem trước bảng giá sỉ: BE đọc số tiền kiểu Việt Nam (185.000, 240,000), kiểm sàn chiết khấu đại lý và giá lẻ, không ghi gì. */
export const previewDealerPrices = (tierId: string, csv: string) =>
  apiFetch<DealerPricePreview>('/admin/dealer-prices/import/preview', { method: 'POST', body: { tierId, csv } });
/** Còn dòng lỗi thì BE trả 400 và không ghi dòng nào; `skipped` = dòng không đổi + SKU không khớp. */
export const importDealerPrices = (tierId: string, csv: string) =>
  apiFetch<{ updated: number; unchanged: number; skipped: number; notFound: string[] }>('/admin/dealer-prices/import', {
    method: 'POST',
    body: { tierId, csv },
  });
/** Một dòng nhảy vọt bị giữ lại: chưa ghi gì, admin xem rồi gửi lại với `confirmJump`. */
export interface HeldSoldChange {
  productId: string;
  name: string;
  skus: string[];
  from: number;
  to: number;
  jump: 'UP' | 'DOWN';
}
export interface ImportSoldExternalResult {
  updated: number;
  unchanged?: number;
  /** Có dòng thì KHÔNG dòng nào được ghi. Thiếu khi API cũ. */
  held?: HeldSoldChange[];
  /** SKU không khớp phân loại nào (gõ sai?): các dòng này KHÔNG được ghi. Thiếu khi API cũ. */
  unknownSkus?: string[];
  /** SKU mà gian này đã có số mới hơn ngày của lần nhập: KHÔNG được ghi. */
  staleSkus?: string[];
  /** Gian chưa từng nhập: có thì KHÔNG dòng nào được ghi. */
  newShops?: NewShop[];
}
/** Gian máy chủ chưa từng thấy, cần admin xác nhận rồi gửi lại với `confirmNewShop`. */
export interface NewShop {
  source: string;
  shopName: string;
}
/** Số của một gian: máy chủ lưu riêng theo gian rồi cộng lại. Bỏ trống thì `csv` là tổng gộp mọi sàn. */
export interface SoldShop {
  source: 'SHOPEE' | 'LAZADA' | 'TIKTOK' | 'TIKI';
  shopName: string;
  takenAt: string;
}
/** `reviewed` = các dòng nhảy vọt admin đã xem; máy chủ chỉ chấp nhận xác nhận cho đúng các dòng này. */
export const importSoldExternal = (csv: string, reviewed?: HeldSoldChange[], shop?: SoldShop, confirmNewShop?: boolean) =>
  apiFetch<ImportSoldExternalResult>('/admin/products/sold-external', {
    method: 'POST',
    body: {
      csv,
      ...(reviewed ? { confirmJump: true, expectHeld: reviewed.map((h) => ({ productId: h.productId, from: h.from, to: h.to })) } : {}),
      ...(shop ? { shop } : {}),
      ...(confirmNewShop ? { confirmNewShop } : {}),
    },
  });
/** Nguồn số "đã bán" của từng sản phẩm: đơn trong app vs nhập tay từ sàn, kèm lần sửa số sàn gần nhất. Chỉ đọc. */
export interface SoldSourceRow {
  productId: string;
  name: string;
  soldApp: number;
  soldExternal: number;
  total: number;
  lastExternalChange: { at: string; by: string | null; from: number; to: number } | null;
}
export const getSoldSources = (q: string) => apiFetch<SoldSourceRow[]>(`/admin/products/sold-sources?q=${encodeURIComponent(q.trim())}`);

/** search: SĐT (chứa), tên (không phân biệt hoa thường) hoặc đúng id. */
export const listUsers = (page = 1, search?: string, includeGuests = false) => {
  const q = new URLSearchParams({ page: String(page), limit: '20' });
  if (search?.trim()) q.set('search', search.trim());
  if (includeGuests) q.set('guests', '1');
  return apiFetch<Page<AdminUser> & { guestCount?: number }>(`/admin/users?${q.toString()}`);
};
type BlockState = { id: string; isBlocked: boolean; blockedAt: string | null; blockedReason: string | null };
/** Khoá ngay: thu hồi mọi phiên đăng nhập, access token đang có bị từ chối trong vài giây. */
export const blockUser = (id: string, reason: string) =>
  apiFetch<BlockState & { revokedSessions: number }>(`/admin/users/${encodeURIComponent(id)}/block`, {
    method: 'POST',
    body: { reason },
  });
/** Cắt mọi phiên đăng nhập mà không khoá tài khoản; khách đăng nhập lại được ngay. */
export const revokeUserSessions = (id: string, reason: string) =>
  apiFetch<{ id: string; revokedSessions: number }>(`/admin/users/${encodeURIComponent(id)}/revoke-sessions`, {
    method: 'POST',
    body: { reason },
  });
export const unblockUser = (id: string, reason: string) =>
  apiFetch<BlockState>(`/admin/users/${encodeURIComponent(id)}/unblock`, { method: 'POST', body: { reason } });
export type UserRole = 'CUSTOMER' | 'AFFILIATE' | 'DEALER' | 'STAFF' | 'ADMIN';
/** tierId bắt buộc khi role = DEALER (BE từ chối nếu thiếu/không tồn tại — C-008); role khác không gửi. */
export const setUserRole = (phone: string, role: UserRole, reason: string, tierId?: string) => {
  const tier = role === 'DEALER' ? tierId?.trim() : undefined;
  return apiFetch<{ ok: boolean; id: string; phone: string | null; fullName: string | null; role: string; previousRole: string }>(
    '/admin/users/role',
    { method: 'POST', body: { phone, role, reason, ...(tier ? { tierId: tier } : {}) } },
  );
};
/** Số của trang "Hôm nay" (chỉ ADMIN): đơn, tiền đã thu, giá trị đơn đặt, khách mới (tài khoản thật) theo ngày giờ VN. */
export interface TodaySummary {
  orders: { today: number; yesterday: number; week: number };
  revenue: { today: number; yesterday: number; week: number };
  /** Giá trị đơn đặt (đơn COD chưa giao cũng tính); thiếu khi API chưa cập nhật. */
  gmv?: { today: number; yesterday: number; week: number };
  newUsers: { today: number; yesterday: number; week: number };
}
export const getTodaySummary = () => apiFetch<TodaySummary>('/admin/dashboard/today');
/** Một nhóm đơn của thẻ điều phối: số đơn và tổng tiền đơn (VNĐ). */
export interface CommandCenterBucket {
  count: number;
  amount: number;
}
/**
 * Thẻ "Điều phối hôm nay" (chỉ ADMIN, `GET /admin/dashboard/command-center`): đơn hôm nay chia theo tiền (mỗi đơn đúng một nhóm, cùng tập với
 * "Đơn hôm nay"), phân loại kho Tubu đang bán có tồn ≤ ngưỡng, hoa hồng CTV chưa chi (trước thuế TNCN).
 */
export interface CommandCenterSummary {
  generatedAt: string;
  ordersToday: { total: number } & Record<'paid' | 'bankTransferUnpaid' | 'cod' | 'merchantCod' | 'cancelled' | 'pilot' | 'other', CommandCenterBucket>;
  lowStock: { threshold: number; count: number; outOfStock: number; items: { sku: string; productName: string; variationName: string; stock: number }[] };
  ctvPayouts: { approvedAmount: number; approvedCtvs: number; holdingAmount: number; pendingAmount: number; withdrawingAmount: number; autoWalletTransfer: boolean };
}
export const getCommandCenter = () => apiFetch<CommandCenterSummary>('/admin/dashboard/command-center');
/**
 * Thẻ "Vận hành 12.12" (chỉ ADMIN, chỉ đọc, `GET /admin/dashboard/campaign-ops`): đơn hôm nay theo giờ (24 dòng, giờ VN), tồn món của combo còn hạn
 * và mã giảm giá đã dùng từ 80% lượt trở lên.
 */
export interface CampaignOpsSummary {
  generatedAt: string;
  hourly: { hour: number; orders: number; amount: number }[];
  hourlyTotal: { orders: number; amount: number };
  peakHour: number | null;
  combos: {
    total: number;
    items: { id: string; title: string; isActive: boolean; endAt: string; sellable: number | null; lowItems: { sku: string; productName: string; variationName: string | null; stock: number }[] }[];
  };
  coupons: { monitored: number; warnings: { code: string; used: number; limit: number; remaining: number; pctUsed: number; endAt: string; level: 'warn' | 'critical' | 'out' }[] };
  /** API bản cũ chưa trả trường này: thẻ bỏ phần đơn chờ quá hạn thay vì báo "không có". */
  stuckOrders?: { thresholdMinutes: number; total: number; items: { code: string; total: number; paymentMethod: string; ageMinutes: number }[] };
  lowStockThreshold: number;
}
export const getCampaignOps = () => apiFetch<CampaignOpsSummary>('/admin/dashboard/campaign-ops');
export const getDashboardStats = () =>
  apiFetch<DashboardStats>('/admin/dashboard/stats');
/** attention = hàng đợi "Cần xử lý thu gom"; all = mọi đơn có chọn thu gom tái chế. */
export type RecyclingFilter = 'attention' | 'all';
/** pending = đơn VAT chưa xuất xong (REQUESTED/FAILED); issued = đã phát hành; all = mọi đơn có yêu cầu VAT. */
export type InvoiceFilter = 'pending' | 'issued' | 'all';
/** attention = hàng đợi "Cần xử lý Pancake"; unsynced = đơn còn trong kho mà chưa lên Pancake. */
export type PancakeFilter = 'attention' | 'unsynced';
/** retail = đơn lẻ; ctv = có mã người giới thiệu; dealer = đơn đại lý; ctv_assisted = CTV lên đơn hộ; storefront = qua gian hàng. */
export type OrderKind = 'retail' | 'ctv' | 'dealer' | 'ctv_assisted' | 'storefront';
export type OrderPaymentFilter = 'UNPAID' | 'PAID' | 'REFUNDED' | 'FAILED';
export type OrderListPlatform = 'miniapp' | 'web';
/**
 * Hàng đợi của hộp việc và ô KPI đầu tab, đúng điều kiện của số đếm: chờ chuyển khoản (lẻ / đơn hoa trả trước / đại lý), và đơn lẻ chuyển khoản
 * hệ thống tự huỷ vì quá hạn thanh toán. `to_pack` = đơn kho Tubu đóng gói được ngay (đúng những đơn Bàn đóng gói cho bấm "Đã đóng gói").
 * `stuck` = đơn đã xác nhận hoặc đóng gói đứng yên quá số ngày cấu hình (`orders.stuck_days`).
 */
export type OrderQueue = 'bank_transfer_to_confirm' | 'partner_transfer_to_confirm' | 'dealer_transfer_to_confirm' | 'bank_transfer_overdue_cancelled' | 'to_pack' | 'stuck';
export const ORDER_QUEUE_VALUES: readonly OrderQueue[] = ['bank_transfer_to_confirm', 'partner_transfer_to_confirm', 'dealer_transfer_to_confirm', 'bank_transfer_overdue_cancelled', 'to_pack', 'stuck'];
/** web = đơn khách vãng lai đặt trên web không đăng nhập (kể cả đơn đã gộp vào tài khoản Zalo). */
export type OrderGuestFilter = 'web';
/** Pancake báo đã thanh toán mà đơn chưa gắn đúng đơn Pancake: open = đơn còn mở (Kế toán đóng bằng "Đã nhận tiền"), closed = đơn đã huỷ/trả (ADMIN đóng). */
export type PaymentUnlinkedFilter = 'open' | 'closed';
/** Bộ lọc thêm của danh sách đơn (D1-17) cùng thứ tự theo ngày đặt; `storefront` là slug hoặc tên miền con. */
export interface OrderListExtra {
  kind?: OrderKind;
  payment?: OrderPaymentFilter;
  platform?: OrderListPlatform;
  queue?: OrderQueue;
  paymentUnlinked?: PaymentUnlinkedFilter;
  guest?: OrderGuestFilter;
  referrerUserId?: string;
  /** Khách đặt đơn (từ hồ sơ khách: "Xem tất cả đơn"). */
  userId?: string;
  storefront?: string;
  /** only = chỉ đơn có dòng Giờ vàng. Máy chủ bỏ qua khi cờ `admin.orders_flash_filter_enabled` tắt. */
  flash?: 'only';
  /** Mã nguồn khách của đơn, hoặc `_none` = không rõ nguồn. */
  entrySource?: string;
  order?: 'asc' | 'desc';
}
/** Bộ lọc cho file CSV: bỏ thứ tự sắp xếp (file xuất không nhận `order`, API từ chối tham số lạ). */
export const orderExtraFilters = ({ order: _order, ...filters }: OrderListExtra) => filters;
const orderExtraQuery = (extra: OrderListExtra = {}) =>
  (Object.entries(extra) as [string, string | undefined][])
    .filter(([, v]) => v)
    .map(([k, v]) => `&${k}=${encodeURIComponent(v!)}`)
    .join('');
export const listOrders = (
  page = 1,
  status?: string,
  search?: string,
  recycling?: RecyclingFilter,
  limit = 20,
  invoice?: InvoiceFilter,
  pancake?: PancakeFilter,
  from?: string,
  to?: string,
  extra?: OrderListExtra,
) =>
  apiFetch<Page<AdminOrder>>(
    `/admin/orders?page=${page}&limit=${limit}${status ? `&status=${status}` : ''}${search ? `&search=${encodeURIComponent(search)}` : ''}${
      recycling ? `&recycling=${recycling}` : ''
    }${invoice ? `&invoice=${invoice}` : ''}${pancake ? `&pancake=${pancake}` : ''}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}${orderExtraQuery(extra)}`,
  );
export interface OrderStatusCounts {
  all: number;
  byStatus: Record<string, number>;
}
/** Số đơn theo từng trạng thái, cùng bộ lọc với danh sách (không có `status`, `order`, trang). */
export const getOrderStatusCounts = (f: { search?: string; recycling?: RecyclingFilter; invoice?: InvoiceFilter; pancake?: PancakeFilter; from?: string; to?: string } & Omit<OrderListExtra, 'order'>) =>
  apiFetch<OrderStatusCounts>(
    `/admin/orders/status-counts?${(Object.entries(f) as [string, string | undefined][])
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`)
      .join('&')}`,
  );
/**
 * Số KPI đầu tab Đơn hàng, cùng bộ lọc với danh sách trừ trạng thái và hàng đợi (AdminService.orderOpsCounts): đơn vãng lai web (và phần
 * chưa gộp Zalo), chờ chuyển khoản (và phần đã quá hạn), tự huỷ quá hạn chuyển khoản; `ttlHours` là hạn thanh toán đang cấu hình.
 */
export interface OrderOpsCounts {
  guestWeb: number;
  guestWebUnmerged: number;
  bankTransferPending: number;
  bankTransferOverdue: number;
  overdueCancelled: number;
  /** Tập đơn tự huỷ quá hạn bị cắt ở trần 20.000 đơn mới nhất: số thật lớn hơn `overdueCancelled`. API cũ không trả. */
  overdueCancelledCapped?: boolean;
  /** Đơn đứng yên quá `stuckDays` ngày; vắng ở API cũ: ô đếm ẩn. */
  stuckOrders?: number;
  stuckDays?: number;
  ttlHours: number;
  /** Số đơn Giờ vàng theo bộ lọc đang chọn; null khi cờ `admin.orders_flash_filter_enabled` tắt, vắng ở API cũ: ô lọc Giờ vàng ẩn. */
  flashOrders?: number | null;
  /** Lựa chọn của ô lọc nguồn khách, nhiều đơn nhất trước; vắng ở API cũ: ô lọc ẩn. */
  entrySources?: { value: string; label: string; count: number }[];
}
export const getOrderOpsCounts = (f: { status?: string; search?: string; recycling?: RecyclingFilter; invoice?: InvoiceFilter; pancake?: PancakeFilter; from?: string; to?: string } & Omit<OrderListExtra, 'order'>) =>
  apiFetch<OrderOpsCounts>(
    `/admin/orders/ops-counts?${(Object.entries(f) as [string, string | undefined][])
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(v!)}`)
      .join('&')}`,
  );
/** Số đơn VAT chưa xuất xong (đọc meta.total, không tải danh sách). */
export const countInvoicePending = () =>
  listOrders(1, undefined, undefined, undefined, 1, 'pending').then((r) => r.meta.total);

// ── Hoá đơn VAT: ghi nhận đã xuất ──
/** Trùng @MaxLength(500) của IssueInvoiceDto. */
export const INVOICE_URL_MAX = 500;
export interface IssueInvoiceResult {
  ok: boolean;
  message: string;
  order: { id: string; code: string; invoiceStatus: AdminInvoiceStatus; invoiceUrl: string | null };
}
/** POST /admin/orders/:id/issue-invoice — link tuỳ chọn (chỉ gửi khi có), BE chỉ nhận https. Lỗi 400 hiện NGUYÊN VĂN. */
export const issueOrderInvoice = (orderId: string, invoiceUrl?: string) =>
  apiFetch<IssueInvoiceResult>(`/admin/orders/${encodeURIComponent(orderId)}/issue-invoice`, {
    method: 'POST',
    body: invoiceUrl?.trim() ? { invoiceUrl: invoiceUrl.trim() } : {},
  });

// ── Lịch sử đổi trạng thái đơn ──
export interface AdminOrderStatusHistoryRow {
  id: string;
  fromStatus: string;
  toStatus: string;
  /** ADMIN | STAFF | CUSTOMER | MERCHANT | PANCAKE | SYSTEM */
  actorType: string;
  actorId: string | null;
  note: string | null;
  createdAt: string;
  actor: { id: string; fullName: string | null; phone: string | null } | null;
}
export const getOrderStatusHistory = (orderId: string) =>
  apiFetch<{ orderCode: string; history: AdminOrderStatusHistoryRow[] }>(
    `/admin/orders/${encodeURIComponent(orderId)}/status-history`,
  );
/** Một tin Zalo báo đơn cho khách (GET /admin/orders/:id/zalo-messages); SĐT máy chủ đã che. */
export interface AdminOrderZaloMessage {
  id: string;
  eventType: string;
  recipientRole: string;
  status: string;
  reason: string | null;
  phone: string | null;
  createdAt: string;
  at: string | null;
  fallbackChannel: string | null;
  fallbackAt: string | null;
}
export const getOrderZaloMessages = (orderId: string) =>
  apiFetch<{ orderCode: string; messages: AdminOrderZaloMessage[] }>(`/admin/orders/${encodeURIComponent(orderId)}/zalo-messages`);
/** Số đơn trong hàng đợi "Cần xử lý thu gom" (đọc meta.total, không tải danh sách). */
export const countRecyclingAttention = () =>
  listOrders(1, undefined, undefined, 'attention', 1).then((r) => r.meta.total);

/** Số đơn trong hàng đợi "Cần xử lý Pancake" (đọc meta.total, không tải danh sách). */
export const countPancakeAttention = () =>
  listOrders(1, undefined, undefined, undefined, 1, undefined, 'attention').then((r) => r.meta.total);
/** Trùng @MaxLength(500) của ResolvePancakeAttentionDto. */
export const PANCAKE_RESOLVE_NOTE_MAX = 500;
/** POST /admin/orders/:id/pancake-attention/resolve — đơn rời hàng đợi "Cần xử lý Pancake". Ghi chú rỗng → body {}. */
export const resolvePancakeAttention = (orderId: string, note: string) => {
  const trimmed = note.trim().slice(0, PANCAKE_RESOLVE_NOTE_MAX);
  return apiFetch<{ ok: boolean; message: string }>(
    `/admin/orders/${encodeURIComponent(orderId)}/pancake-attention/resolve`,
    { method: 'POST', body: trimmed ? { note: trimmed } : {} },
  );
};

export const PAYMENT_UNLINKED_NOTE_MIN = 3;
/** POST /admin/orders/:id/payment-unlinked/resolve — chỉ ADMIN; seenAt = paymentUnlinkedAt đang hiển thị (khoản mới tới thì API trả 409); ghi chú bắt buộc (API chặn dưới 3 ký tự sau khi cắt khoảng trắng). */
export const resolvePaymentUnlinked = (orderId: string, note: string, seenAt: string) =>
  apiFetch<{ ok: boolean; message: string }>(`/admin/orders/${encodeURIComponent(orderId)}/payment-unlinked/resolve`, {
    method: 'POST',
    body: { note: note.trim().slice(0, PANCAKE_RESOLVE_NOTE_MAX), seenAt },
  });

/** Mỗi lần "Đẩy lại đơn tạm lỗi" nhận tối đa bấy nhiêu đơn (`BULK_RETRY_MAX` ở API, bằng số đơn kẹt màn Sức khoẻ hệ thống liệt kê). */
export const PANCAKE_BULK_RETRY_MAX = 20;
export interface PancakeBulkRetryResult {
  ok: boolean;
  queued: number;
  skipped: number;
  results: { id: string; ok: boolean; message: string }[];
  /** Câu tổng đã gồm tối đa 3 lời từ chối đầu (mỗi lời nêu mã đơn). */
  message: string;
}
/** POST /admin/pancake/orders/push-retry — "Đẩy lại đơn tạm lỗi" (ADMIN, KHO): API chỉ nhận đơn lỗi tạm qua đủ cổng đẩy, trả kết quả từng đơn. */
export const retryStuckPancakePushes = (orderIds: readonly string[]) =>
  apiFetch<PancakeBulkRetryResult>('/admin/pancake/orders/push-retry', { method: 'POST', body: { ids: orderIds.slice(0, PANCAKE_BULK_RETRY_MAX) } });

/** POST /admin/pancake/orders/:id/push — "Đẩy lại Pancake" cho đơn chưa lên kho (API tự chặn đơn huỷ/đã rời kho). */
export const retryPancakePush = (orderId: string) =>
  apiFetch<{ ok: boolean; message: string }>(`/admin/pancake/orders/${encodeURIComponent(orderId)}/push`, { method: 'POST' });

// ── Vận đơn thu gom Gomdon (thao tác admin) ──
export interface GomdonActionResult {
  message: string;
  queued?: boolean;
  result?: 'QUEUED' | 'CANCELLED';
}
export const retryGomdon = (orderId: string, confirmedNoWaybill: boolean) =>
  apiFetch<GomdonActionResult>(`/admin/orders/${encodeURIComponent(orderId)}/gomdon/retry`, {
    method: 'POST',
    // Chỉ gửi khi đã tick xác nhận — body rỗng cho FAILED/NOT_CONFIGURED.
    body: confirmedNoWaybill ? { confirmedNoWaybill: true } : {},
  });
export const cancelGomdonWaybill = (orderId: string) =>
  apiFetch<GomdonActionResult>(`/admin/orders/${encodeURIComponent(orderId)}/gomdon/cancel-waybill`, { method: 'POST' });
/** Giới hạn ghi chú "Đã xử lý tay" — trùng @MaxLength(500) của GomdonMarkHandledDto. */
export const GOMDON_HANDLED_NOTE_MAX = 500;
/** POST /admin/orders/:id/gomdon/mark-handled — "Đã xử lý tay" (gomdonStatus → MANUAL_HANDLED). Ghi chú rỗng → body {}. */
export const markGomdonHandled = (orderId: string, note: string) => {
  const trimmed = note.trim().slice(0, GOMDON_HANDLED_NOTE_MAX);
  return apiFetch<{ result: 'MANUAL_HANDLED'; message: string }>(
    `/admin/orders/${encodeURIComponent(orderId)}/gomdon/mark-handled`,
    { method: 'POST', body: trimmed ? { note: trimmed } : {} },
  );
};

// ── Đơn đại lý trả trước: xác nhận đã nhận chuyển khoản ──
/** Trùng @MaxLength của ConfirmDealerPaymentDto (bankRef 100, note 500). */
export const DEALER_BANK_REF_MAX = 100;
export const DEALER_PAYMENT_NOTE_MAX = 500;
export interface ConfirmDealerPaymentResult {
  ok: boolean;
  /** true = đơn đã PAID từ trước (webhook/admin khác) — không ghi gì thêm. */
  alreadyPaid: boolean;
  /** true = đơn lẻ đã huỷ/trả: tiền về muộn đã được ghi thành khoản hoàn trong hàng đợi Hoàn tiền khách. */
  latePayment?: boolean;
  message: string;
  order: { id: string; code: string; status: string; paymentStatus: string };
}
/**
 * POST /admin/dealer-orders/:id/confirm-payment — UNPAID → PAID (PENDING_PAYMENT → CONFIRMED). Chỉ gửi
 * trường có nội dung (DTO forbidNonWhitelisted, MaxLength). Luật (chỉ DEALER trả trước, không công nợ,
 * không huỷ/trả) nằm ở DealerService.confirmDealerOrderPayment — lỗi 400 hiện NGUYÊN VĂN.
 */
export const confirmDealerOrderPayment = (orderId: string, input: { bankRef?: string; note?: string } = {}) => {
  const bankRef = input.bankRef?.trim().slice(0, DEALER_BANK_REF_MAX);
  const note = input.note?.trim().slice(0, DEALER_PAYMENT_NOTE_MAX);
  return apiFetch<ConfirmDealerPaymentResult>(`/admin/dealer-orders/${encodeURIComponent(orderId)}/confirm-payment`, {
    method: 'POST',
    body: { ...(bankRef ? { bankRef } : {}), ...(note ? { note } : {}) },
  });
};

/**
 * POST /admin/orders/:id/confirm-payment — "Đã nhận tiền" cho đơn lẻ chuyển khoản (C-024): UNPAID → PAID
 * (PENDING_PAYMENT → CONFIRMED), idempotent; luật nằm ở AdminService.confirmOrderPayment, lỗi 400 hiện nguyên văn.
 */
export const confirmOrderPayment = (orderId: string, input: { bankRef?: string; note?: string; amount?: number } = {}) => {
  const bankRef = input.bankRef?.trim().slice(0, DEALER_BANK_REF_MAX);
  const note = input.note?.trim().slice(0, DEALER_PAYMENT_NOTE_MAX);
  return apiFetch<ConfirmDealerPaymentResult>(`/admin/orders/${encodeURIComponent(orderId)}/confirm-payment`, {
    method: 'POST',
    body: { ...(bankRef ? { bankRef } : {}), ...(note ? { note } : {}), ...(input.amount !== undefined ? { amount: input.amount } : {}) },
  });
};

export type ResyncDeliveredEffectsOutcome = 'DONE' | 'ALREADY_DONE' | 'INCOMPLETE';
export interface ResyncDeliveredEffectsResult {
  orderId: string;
  code: string;
  outcome: ResyncDeliveredEffectsOutcome;
  pointsCredited?: boolean;
  commissionsLocked?: number;
}
/** Chạy lại việc sau giao của đơn DELIVERED chưa có mốc deliveredEffectsAt (chỉ ADMIN, chạy lại an toàn). */
export const resyncDeliveredEffects = (orderId: string) =>
  apiFetch<ResyncDeliveredEffectsResult>(`/admin/orders/${encodeURIComponent(orderId)}/resync-delivered-effects`, { method: 'POST' });

/** Bật/tắt cờ đối tác của gian hàng CTV (chỉ ADMIN). Tắt bị 409 kèm câu liệt kê việc đang vướng. */
export const setStorefrontPartner = (storefrontId: string, isPartner: boolean) =>
  apiFetch<{ id: string; isPartner: boolean }>(`/admin/storefronts/${encodeURIComponent(storefrontId)}/partner`, {
    method: 'POST',
    body: { isPartner },
  });

// ── Công nợ đại lý (A5-09): "Báo đã CK" của đại lý giờ chỉ là thông báo, sổ công nợ CHỈ giảm khi
// ADMIN tự đối chiếu sao kê rồi xác nhận ở đây — xem DealerService.adminRecordCreditPayment. ──
export interface DealerCreditLedgerEntry {
  id: string;
  delta: number;
  refType: string;
  refId: string | null;
  note: string | null;
  createdAt: string;
}
export interface DealerCreditLedger {
  /** Dư nợ hiện tại = tổng delta (âm = đang nợ). */
  balance: number;
  entries: DealerCreditLedgerEntry[];
}
export const getDealerCreditLedger = (userId: string) =>
  apiFetch<DealerCreditLedger>(`/admin/dealers/${encodeURIComponent(userId)}/credit-ledger`);

export interface RecordDealerCreditPaymentResult {
  balance: number;
  /** Chiết khấu thanh toán vừa ghi (đồng, đã ghi vào Chi phí tài chính TK 635); chỉ có khi lần ghi này có chiết khấu. */
  paymentDiscount?: number;
  /** Chỉ có khi gửi kèm reportId: false là mã giao dịch đã có trong sổ từ lần ghi khác nên báo cáo này vẫn chưa đóng. */
  reportClosed?: boolean;
  /** Báo cáo đã được ghi nhận từ trước (người khác ghi trước, hoặc bấm đúp): lần gọi này không ghi gì vào sổ. */
  alreadyRecorded?: boolean;
  /** Khoá Idempotency-Key đã có trong sổ: máy chủ trả lại bản ghi cũ, lần gọi này không ghi gì. */
  replayed?: boolean;
}
/**
 * POST /admin/dealers/:userId/credit-payment — GHI GIẢM sổ công nợ, trần theo dư nợ TẠI LÚC DUYỆT
 * (Serializable). `idempotencyKey` nên là mã giao dịch ngân hàng nếu có, tránh ghi trùng khi bấm lặp.
 */
export const recordDealerCreditPayment = (
  userId: string,
  input: {
    amount: number;
    bankRef?: string;
    note?: string;
    /** Báo cáo chuyển khoản của đại lý mà khoản này xử lý; đóng báo cáo cùng lúc ghi sổ. */
    reportId?: string;
    /** Chiết khấu thanh toán (đồng): phần xoá nợ ngoài tiền thực thu `amount`, ghi vào Chi phí tài chính TK 635. Cần kèm `note` nêu lý do. */
    paymentDiscount?: number;
  },
  idempotencyKey?: string,
) => {
  const bankRef = input.bankRef?.trim().slice(0, DEALER_BANK_REF_MAX) || undefined;
  const note = input.note?.trim().slice(0, DEALER_PAYMENT_NOTE_MAX) || undefined;
  return apiFetch<RecordDealerCreditPaymentResult>(`/admin/dealers/${encodeURIComponent(userId)}/credit-payment`, {
    method: 'POST',
    body: {
      amount: input.amount,
      ...(bankRef ? { bankRef } : {}),
      ...(note ? { note } : {}),
      ...(input.reportId ? { reportId: input.reportId } : {}),
      ...(input.paymentDiscount ? { paymentDiscount: input.paymentDiscount } : {}),
    },
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
};

/** Đại lý bấm "Báo đã chuyển khoản" trả nợ; kế toán đối chiếu sao kê rồi Ghi nhận (kèm reportId) hoặc đánh dấu Không thấy tiền. */
export interface DealerCreditReport {
  id: string;
  userId: string;
  amount: number;
  note: string | null;
  status: 'REPORTED' | 'RECORDED' | 'DISMISSED';
  createdAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
  resolveNote: string | null;
  dealer: { id: string; fullName: string | null; phone: string | null };
}
export const DEALER_CREDIT_REPORTS_QUERY_KEY = ['admin-dealer-credit-reports'] as const;
/** Mặc định chỉ báo cáo chưa xử lý, cũ nhất trước. */
export const listDealerCreditReports = () => apiFetch<DealerCreditReport[]>('/admin/dealer-credit-reports');
export const dismissDealerCreditReport = (id: string, reason: string) =>
  apiFetch<{ ok: true; alreadyProcessed: boolean }>(`/admin/dealer-credit-reports/${encodeURIComponent(id)}/dismiss`, { method: 'POST', body: { reason: reason.trim() } });
export interface GomdonIntegrationStatus {
  baseUrlSet: boolean;
  credentialsSet: boolean;
  configured: boolean;
  webhookSecretSet: boolean;
  recyclingToggle: boolean;
  recyclingEnabled: boolean;
  /** Cổng thật của khách: chương trình, đường Thu kèm đơn và Gomdon cùng bật. */
  pickupVisible: boolean;
  /** Lần gọi Gomdon gần nhất của API (từ lúc khởi động). Bản API cũ không có. */
  connection?: GomdonConnectionHealth;
}
export interface GomdonConnectionHealth {
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  /** Gomdon từ chối tài khoản → API tự ẩn lựa chọn thu gom ở checkout. */
  credentialsRejected: boolean;
  credentialsRejectedAt: string | null;
}
export const getGomdonStatus = () => apiFetch<GomdonIntegrationStatus>('/admin/gomdon/status');
export interface GomdonConnectionCheck {
  ok: boolean;
  message: string;
  checkedAt: string;
}
/** Đăng nhập Gomdon thật để kiểm tra tài khoản (không tạo đơn). */
export const checkGomdonConnection = () =>
  apiFetch<GomdonConnectionCheck>('/admin/gomdon/check-connection', { method: 'POST' });
/** Đánh dấu một báo động Gomdon đã xử lý. */
export const resolveGomdonAlert = (alertId: string) =>
  apiFetch<{ ok: true }>(`/admin/gomdon/alerts/${encodeURIComponent(alertId)}/resolve`, { method: 'POST' });
export const updateOrderStatus = (id: string, status: string, note?: string, cancelReasonCode?: string) =>
  sendWithCancelReason({ status, note, cancelReasonCode }, (body) => apiFetch<AdminOrder>(`/admin/orders/${id}/status`, { method: 'PUT', body }));
/**
 * Không lọc: API trả mảng dòng. Có `category`: API trả object `{khoá: giá trị}` — đổi về cùng dạng mảng để mọi nơi
 * gọi dùng chung một kiểu (trước đây coi object là mảng nên `.find` ném TypeError và sập tab).
 */
export async function getConfig(category?: string): Promise<ConfigRow[]> {
  const data = await apiFetch<ConfigRow[] | Record<string, unknown>>(`/admin/config${category ? `?category=${encodeURIComponent(category)}` : ''}`);
  if (Array.isArray(data)) return data;
  return Object.entries(data ?? {}).map(([key, value]) => ({ key, value, description: null, category: category ?? key.split('.')[0] ?? '' }));
}
export const setConfig = (key: string, value: unknown) =>
  apiFetch<{ ok: boolean }>('/admin/config', { method: 'PUT', body: { key, value } });
export interface CreateCouponInput {
  code: string;
  type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
  value: number;
  minOrder?: number;
  maxDiscount?: number;
  startAt: string;
  endAt: string;
  usageLimit?: number;
  perUserLimit?: number;
  /** CLAIM = mã ẩn của thẻ hộp hàng: chỉ vào ví khách đã quét link `?claim=`. */
  scope: 'PUBLIC' | 'TIER' | 'USER_GROUP' | 'BIRTHDAY' | 'INVITE' | 'CLAIM';
  /** Chỉ khách chưa có đơn nào (trừ đơn huỷ) dùng được. */
  newCustomerOnly?: boolean;
}
export const createCoupon = (input: CreateCouponInput) =>
  apiFetch('/admin/coupons', { method: 'POST', body: input });

export interface AdminCoupon {
  id: string;
  code: string;
  type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
  value: number;
  minOrder: number | null;
  maxDiscount: number | null;
  startAt: string;
  endAt: string;
  usageLimit: number | null;
  perUserLimit: number;
  scope: string;
  isActive: boolean;
  /** Số lượt đã dùng (đếm theo đơn đã đặt bằng mã, đã trừ đơn huỷ/trả được hoàn mã). */
  redeemedCount: number;
  newCustomerOnly?: boolean;
  /** Mã CLAIM: số khách đã nhận vào ví; mã khác: null. */
  claimedCount?: number | null;
  /** Hiện ở mục Nhận mã của khách. Chỉ mã CLAIM không thuộc lô thẻ in bật được (API và DB cùng chặn). */
  listed?: boolean;
  /** Tên hiển thị do admin đặt (≤60 ký tự); null = dùng nhãn tự sinh từ loại mã. */
  title?: string | null;
  /** Lô thẻ in (mỗi mã một lượt cho một thẻ): có giá trị thì không hiện ở mục Nhận mã được. */
  batch?: string | null;
  /** Hiệu quả tiền trên các đơn đang chạy hoặc đã giao dùng mã (cùng định nghĩa doanh thu với báo cáo); thiếu khi máy chủ là bản cũ. */
  ordersCount?: number;
  gmv?: number;
  /** Tổng tiền giảm do mã. */
  discountCost?: number;
  avgOrderValue?: number;
}
export type CouponStatusFilter = '' | 'active' | 'upcoming' | 'inactive' | 'expired';
export async function listCoupons(params: { page: number; limit: number; q?: string; status?: CouponStatusFilter }) {
  const qs = new URLSearchParams({ page: String(params.page), limit: String(params.limit) });
  if (params.q?.trim()) qs.set('q', params.q.trim());
  if (params.status) qs.set('status', params.status);
  return asPage(await apiFetch<AdminCoupon[] | Page<AdminCoupon>>(`/admin/coupons?${qs}`), params.page, params.limit);
}
export const updateCoupon = (id: string, patch: { isActive?: boolean; endAt?: string; usageLimit?: number | null; listed?: boolean; title?: string | null }) =>
  apiFetch<AdminCoupon>(`/admin/coupons/${id}`, { method: 'PATCH', body: patch });

/** Lô mã in thẻ hộp hàng sàn (D2-03): mỗi mã một lượt nhận, một lượt dùng. */
export interface CouponBatchInput {
  prefix: string;
  quantity: number;
  type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
  value: number;
  minOrder?: number;
  maxDiscount?: number;
  startAt: string;
  endAt: string;
  newCustomerOnly?: boolean;
}
export interface CouponBatchCode {
  code: string;
  /** Link in vào QR (URL gốc Mini App + `?claim=`). */
  url: string;
  claimed: boolean;
  used: boolean;
  isActive: boolean;
}
export interface CouponBatchCodes {
  batch: string;
  /** null = chưa đặt `app.miniapp_base_url`: link trong file là đường dẫn tương đối, chưa in được. */
  claimUrlBase: string | null;
  /** Link đã lưu cùng lô; null = lô tạo trước khi lưu link, file dùng `/?claim=`. */
  link: ClaimLinkOptions | null;
  codes: CouponBatchCode[];
}
export interface CouponBatchSummary {
  batch: string;
  /** false = lô do người khác tạo: nhân viên không xem/tải được mã (API trả 403). */
  mine: boolean;
  total: number;
  claimed: number;
  used: number;
  active: number;
  type: 'PERCENT' | 'AMOUNT' | 'FREESHIP';
  value: number;
  minOrder: number | null;
  maxDiscount: number | null;
  newCustomerOnly: boolean;
  startAt: string;
  endAt: string;
  link: ClaimLinkOptions | null;
}
/** Trang đích và nhãn nguồn của link trong file CSV (cùng khuôn với ClaimLinkDto ở API). */
export interface ClaimLinkOptions {
  page?: 'home' | 'scan';
  src?: string;
  card?: string;
}
export const createCouponBatch = (input: CouponBatchInput & { link?: ClaimLinkOptions }) =>
  apiFetch<CouponBatchCodes & { created: number }>('/admin/coupon-batches', { method: 'POST', body: input });
export const listCouponBatches = () => apiFetch<CouponBatchSummary[]>('/admin/coupon-batches');
/** Link gốc để in QR mã chung: Mini App (app.miniapp_base_url) khi đã Live, còn không thì web; `miniappLive` false = link thẻ đang trỏ về web. null = chưa đặt. */
export const getCouponClaimUrlBase = () => apiFetch<{ claimUrlBase: string | null; miniappLive?: boolean }>('/admin/coupon-batches/claim-url-base');
export const getCouponBatchCodes = (batch: string) => apiFetch<CouponBatchCodes>(`/admin/coupon-batches/${encodeURIComponent(batch)}/codes`);
export const setCouponBatchActive = (batch: string, isActive: boolean) =>
  apiFetch<{ batch: string; updated: number }>(`/admin/coupon-batches/${encodeURIComponent(batch)}`, { method: 'PATCH', body: { isActive } });

// ── Nhãn hàng (storefront Lớp 3) ──
export interface BrandCert {
  code: string;
  label: string;
  verified?: boolean;
  proofUrl?: string;
}
export interface AdminBrand {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  logoUrl: string | null;
  coverUrl: string | null;
  story: string | null;
  origin: string | null;
  certifications: BrandCert[] | null;
  isVerified: boolean;
  isPublished: boolean;
  followerCount: number;
}
export interface AdminBrandProduct {
  id: string;
  name: string;
  slug: string;
  thumbnail: string | null;
  brand: string;
  isActive: boolean;
}
export interface AdminPromotion {
  id: string;
  title: string;
  subtitle: string | null;
  startAt: string;
  endAt: string;
  isActive: boolean;
}
export interface AdminDealerReward {
  id: string;
  brandId: string | null;
  type: 'TOUR' | 'GIFT' | 'OTHER';
  title: string;
  description: string | null;
  threshold: number;
  period: string;
  isActive: boolean;
}

export const listBrands = () => apiFetch<AdminBrand[]>('/admin/brands');
export const createBrand = (body: { name: string; tagline?: string; isPublished?: boolean }) =>
  apiFetch<AdminBrand>('/admin/brands', { method: 'POST', body });
export const updateBrand = (
  id: string,
  body: Partial<{
    name: string;
    tagline: string;
    logoUrl: string;
    coverUrl: string;
    story: string;
    origin: string;
    certifications: BrandCert[];
    isPublished: boolean;
    ownerUserId: string;
  }>,
) => apiFetch<AdminBrand>(`/admin/brands/${id}`, { method: 'PATCH', body });
export const verifyBrand = (id: string, isVerified: boolean) =>
  apiFetch<AdminBrand>(`/admin/brands/${id}/verify`, { method: 'PATCH', body: { isVerified } });
export const listBrandProducts = (id: string) =>
  apiFetch<AdminBrandProduct[]>(`/admin/brands/${id}/products`);
export const linkBrandByName = (id: string) =>
  apiFetch<{ linked: number }>(`/admin/brands/${id}/link-by-name`, { method: 'POST' });
export const detachBrandProducts = (id: string, productIds: string[]) =>
  apiFetch<{ detached: number }>(`/admin/brands/${id}/products`, { method: 'DELETE', body: { productIds } });
export const listPromotions = (id: string) =>
  apiFetch<AdminPromotion[]>(`/admin/brands/${id}/promotions`);
export const createPromotion = (id: string, body: { title: string; subtitle?: string; startAt: string; endAt: string }) =>
  apiFetch<AdminPromotion>(`/admin/brands/${id}/promotions`, { method: 'POST', body });
export const deletePromotion = (id: string) =>
  apiFetch(`/admin/promotions/${id}`, { method: 'DELETE' });
export const listDealerRewards = () => apiFetch<AdminDealerReward[]>('/admin/dealer-rewards');
export const createDealerReward = (body: { brandId?: string; type: 'TOUR' | 'GIFT' | 'OTHER'; title: string; description?: string; threshold: number; period?: string }) =>
  apiFetch<AdminDealerReward>('/admin/dealer-rewards', { method: 'POST', body });
export const deleteDealerReward = (id: string) =>
  apiFetch(`/admin/dealer-rewards/${id}`, { method: 'DELETE' });

// ── Flash Sale ──
export interface AdminFlashSaleItem {
  id: string;
  variationId: string;
  flashPrice: number;
  quota: number;
  soldCount: number;
  perUserLimit: number;
  /** Số nhỏ lên trước trong khung; mặc định 0. */
  sortOrder?: number;
  /** Lý do khách chưa thấy suất này theo giá đang bán hiện tại (không còn rẻ hơn, hoặc mức giảm ngoài khung); null = đang hiện. */
  customerHiddenReason?: string | null;
}
export interface AdminFlashSale {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  isActive: boolean;
  items: AdminFlashSaleItem[];
}
/** Đợt trong danh sách phân trang: không kèm item, chỉ có số item; item tải khi mở đợt (`getFlashSale`). */
export interface AdminFlashSaleSummary {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  isActive: boolean;
  itemCount: number;
}
export interface AdminFlashSalePage {
  items: AdminFlashSaleSummary[];
  nextCursor: string | null;
}
export const listFlashSalesPage = (p: { status: 'open' | 'ended' | 'all'; cursor?: string; take?: number }) => {
  const qs = new URLSearchParams({ status: p.status, take: String(p.take ?? 20) });
  if (p.cursor) qs.set('cursor', p.cursor);
  return apiFetch<AdminFlashSalePage>(`/admin/flash-sales?${qs.toString()}`);
};
export const getFlashSale = (id: string) => apiFetch<AdminFlashSale>(`/admin/flash-sales/${encodeURIComponent(id)}`);
export const createFlashSale = (body: { title: string; startAt: string; endAt: string }) =>
  apiFetch<AdminFlashSale>('/admin/flash-sales', { method: 'POST', body });
export const updateFlashSale = (id: string, body: Partial<{ title: string; startAt: string; endAt: string; isActive: boolean }>) =>
  apiFetch(`/admin/flash-sales/${id}`, { method: 'PATCH', body });
export const deleteFlashSale = (id: string) => apiFetch(`/admin/flash-sales/${id}`, { method: 'DELETE' });
export const addFlashSaleItem = (saleId: string, body: { variationId: string; flashPrice: number; quota: number; perUserLimit?: number }) =>
  apiFetch(`/admin/flash-sales/${saleId}/items`, { method: 'POST', body });
export const deleteFlashSaleItem = (itemId: string) =>
  apiFetch(`/admin/flash-sales/items/${itemId}`, { method: 'DELETE' });
export const updateFlashItemOrder = (itemId: string, sortOrder: number) =>
  apiFetch(`/admin/flash-sales/items/${itemId}`, { method: 'PATCH', body: { sortOrder } });
export const generateFlashSlots = (days: number) =>
  apiFetch<{ created: number; skipped: number }>('/admin/flash-sales/generate-slots', { method: 'POST', body: { days } });

// ── FAQ / câu trả lời nhanh (CSKH + nạp vào ngữ cảnh AI tư vấn) ──
export interface AdminFaq {
  id: string;
  category: string | null;
  question: string;
  answer: string;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}
// ── Content Kit (bộ nội dung bán hàng cho CTV) ──
export interface ContentKitFaq {
  q: string;
  a: string;
}
export interface AdminContentKit {
  id: string;
  productId: string;
  captions: string[];
  usps: string[];
  faqs: ContentKitFaq[] | null;
  videoUrls: string[];
  updatedAt: string;
}
export const getContentKit = (productId: string) =>
  apiFetch<AdminContentKit | null>(`/admin/content-kits/${productId}`);
export const saveContentKit = (
  productId: string,
  body: { captions?: string[]; usps?: string[]; faqs?: ContentKitFaq[]; videoUrls?: string[] },
) => apiFetch<AdminContentKit>(`/admin/content-kits/${productId}`, { method: 'PUT', body });

export const listFaqs = () => apiFetch<AdminFaq[]>('/admin/faqs');
export const createFaq = (body: { category?: string; question: string; answer: string; sortOrder?: number; isActive?: boolean }) =>
  apiFetch<AdminFaq>('/admin/faqs', { method: 'POST', body });
export const updateFaq = (
  id: string,
  body: Partial<{ category: string; question: string; answer: string; sortOrder: number; isActive: boolean }>,
) => apiFetch<AdminFaq>(`/admin/faqs/${id}`, { method: 'PATCH', body });
export const deleteFaq = (id: string) => apiFetch<{ ok: boolean }>(`/admin/faqs/${id}`, { method: 'DELETE' });

// ── CTV Academy (khoá học/bài học đào tạo CTV) ──
export type AcademyLessonContentType = 'VIDEO' | 'ARTICLE';
export interface AdminLesson {
  id: string;
  courseId: string;
  title: string;
  contentType: AcademyLessonContentType;
  videoUrl: string | null;
  body: string | null;
  sortOrder: number;
}
export interface AdminCourse {
  id: string;
  title: string;
  description: string | null;
  coverUrl: string | null;
  sortOrder: number;
  isPublished: boolean;
  lessons: AdminLesson[];
}

export const listAcademyCourses = () => apiFetch<AdminCourse[]>('/admin/academy/courses');
export const createAcademyCourse = (body: {
  title: string;
  description?: string;
  coverUrl?: string;
  sortOrder?: number;
  isPublished?: boolean;
}) => apiFetch<AdminCourse>('/admin/academy/courses', { method: 'POST', body });
export const updateAcademyCourse = (
  id: string,
  body: Partial<{ title: string; description: string; coverUrl: string; sortOrder: number; isPublished: boolean }>,
) => apiFetch<AdminCourse>(`/admin/academy/courses/${id}`, { method: 'PATCH', body });
export const deleteAcademyCourse = (id: string) =>
  apiFetch<{ ok: boolean }>(`/admin/academy/courses/${id}`, { method: 'DELETE' });
export const addAcademyLesson = (
  courseId: string,
  input: { title: string; contentType: AcademyLessonContentType; videoUrl?: string; body?: string; sortOrder?: number },
) => apiFetch<AdminLesson>(`/admin/academy/courses/${courseId}/lessons`, { method: 'POST', body: input });
export const updateAcademyLesson = (
  id: string,
  input: Partial<{ title: string; contentType: AcademyLessonContentType; videoUrl: string; body: string; sortOrder: number }>,
) => apiFetch<AdminLesson>(`/admin/academy/lessons/${id}`, { method: 'PATCH', body: input });
export const deleteAcademyLesson = (id: string) =>
  apiFetch<{ ok: boolean }>(`/admin/academy/lessons/${id}`, { method: 'DELETE' });

// ── CSKH Quick-reply (mẫu tin nhanh + auto-reply Zalo OA) ──
export interface AdminQuickReply {
  id: string;
  category: string | null;
  keywords: string[];
  title: string;
  content: string;
  isGreeting: boolean;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export const listQuickReplies = () => apiFetch<AdminQuickReply[]>('/admin/quick-replies');
export const createQuickReply = (body: {
  category?: string;
  keywords: string[];
  title: string;
  content: string;
  isGreeting?: boolean;
  sortOrder?: number;
  isActive?: boolean;
}) => apiFetch<AdminQuickReply>('/admin/quick-replies', { method: 'POST', body });
export const updateQuickReply = (
  id: string,
  body: Partial<{
    category: string;
    keywords: string[];
    title: string;
    content: string;
    isGreeting: boolean;
    sortOrder: number;
    isActive: boolean;
  }>,
) => apiFetch<AdminQuickReply>(`/admin/quick-replies/${id}`, { method: 'PATCH', body });
export const deleteQuickReply = (id: string) =>
  apiFetch<{ ok: boolean }>(`/admin/quick-replies/${id}`, { method: 'DELETE' });

// ── Mẫu thông báo (kênh ZNS / trong app, mã mẫu ZNS Zalo đã duyệt) ──
/** Kênh gửi thật: ZNS chỉ gửi khi template là ZNS và có mã mẫu; còn lại khách chỉ thấy trong app. */
export type NotificationDelivery = 'ZNS' | 'ZNS_MISSING_TEMPLATE_ID' | 'INAPP';
export interface AdminNotificationTemplate {
  id: string;
  code: string;
  channel: string;
  zaloTemplateId: string | null;
  bodyTemplate: string;
  delivery: NotificationDelivery;
  sent30d: { INAPP: number; ZNS: number };
  /** Lượt ZNS bị Zalo từ chối/lỗi hẳn trong 30 ngày + lý do (mã + lời Zalo) của lần gần nhất. */
  znsFailed30d?: number;
  znsLastError?: { text: string; at: string } | null;
  /** Khoá cấu hình cấp mã ZNS thay cho ô mã của mẫu (nhắc hạ hạng); null/thiếu = mã nằm ở chính mẫu. */
  znsConfigKey?: string | null;
  /** Nhân viên Marketing sửa được nội dung (mẫu khuyến mãi / tương tác). */
  staffEditable?: boolean;
  /** Biến mã thật sự điền cho mẫu này; null = mẫu ngoài danh sách (không kiểm được); thiếu = API cũ. */
  variables?: { key: string; label: string }[] | null;
}

/** Cùng luật với templateVariableProblem của API (máy chủ vẫn là nơi quyết định); chuỗi rỗng = hợp lệ. */
export function templateVariableProblem(variables: { key: string }[] | null | undefined, body: string): string {
  const allowed = variables?.map((v) => v.key) ?? null;
  const list = allowed?.length ? allowed.map((k) => `{{${k}}}`).join(', ') : 'không có biến nào';
  const hint = allowed ? ` Mẫu này dùng được: ${list}.` : '';
  for (const m of body.matchAll(/\{\{([^{}]*)\}\}/g)) {
    const name = m[1]!;
    if (!/^\w+$/.test(name)) return `Biến "${m[0]}" viết sai: chỉ gồm chữ không dấu, số và gạch dưới, không có dấu cách.${hint}`;
    if (allowed && !allowed.includes(name)) return `Biến "{{${name}}}" không dùng được cho mẫu này, khách sẽ nhận câu bị trống chỗ đó.${hint}`;
  }
  const single = /\{\w*\}/.exec(body.replace(/\{\{[^{}]*\}\}/g, ''));
  if (single) return `"${single[0]}" chỉ có một dấu ngoặc nên khách sẽ thấy nguyên chữ đó. Biến phải nằm trong hai dấu ngoặc, ví dụ {{${allowed?.[0] ?? 'ten_bien'}}}.`;
  return '';
}
export const listNotificationTemplates = () => apiFetch<AdminNotificationTemplate[]>('/admin/notification-templates');
/** Bản xem trước một tin gửi khách bằng dữ liệu giả (GET /admin/notification-templates/preview, chỉ đọc). */
export interface NotificationPreviewItem {
  kind: 'template' | 'email';
  code: string;
  channel: string;
  subject: string | null;
  text: string;
  textWithoutNotes: string | null;
  problems: string[];
}
export interface NotificationPreviewReport {
  items: NotificationPreviewItem[];
  summary: { total: number; withProblems: number };
}
export const getNotificationPreview = () => apiFetch<NotificationPreviewReport>('/admin/notification-templates/preview');
export const updateNotificationTemplate = (
  code: string,
  body: Partial<{ channel: 'INAPP' | 'ZNS'; zaloTemplateId: string | null; bodyTemplate: string }>,
) =>
  apiFetch<{ code: string }>(`/admin/notification-templates/${encodeURIComponent(code)}`, {
    method: 'PATCH',
    body,
  });

// ── Duyệt sản phẩm đăng bởi đối tác (Multi-tenancy Storefront) ──
export interface AdminPendingProduct {
  id: string;
  name: string;
  slug: string;
  basePrice: number;
  salePrice: number | null;
  /** https, đường dẫn công khai của API, hoặc `/admin/merchant-products/:id/images/...` cho ảnh base64 (tải bằng token, xem AdminImage). */
  thumbnail: string | null;
  /** Cùng dạng với thumbnail, theo thứ tự ảnh của sản phẩm (hoặc của bản sửa chờ duyệt). API cũ chưa trả. */
  images?: string[];
  brand: string;
  category: string;
  description: string | null;
  shortDesc?: string | null;
  ingredients: string | null;
  certifications: string[];
  ecoBadges: string[];
  approvalStatus: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
  rejectReason?: string | null;
  /** true: sản phẩm đang bán, dòng này mang nội dung bản sửa chờ duyệt (name/description/thumbnail là bản MỚI). */
  isEdit?: boolean;
  /** Lần sửa gần nhất của bản chờ mà dòng này đang hiện; gửi lại khi duyệt/từ chối để chỉ xử lý đúng bản admin đã xem. */
  editVersion?: string | null;
  /** Lần sửa gần nhất của sản phẩm chờ duyệt lần đầu; gửi lại khi duyệt/từ chối để API chặn nếu đối tác sửa tiếp. API cũ chưa trả. */
  updatedAt?: string;
  /** Nội dung đang bán để đối chiếu với bản sửa (null/thiếu: sản phẩm chờ duyệt lần đầu). */
  live?: { name: string; description: string; shortDesc: string | null; thumbnail: string | null } | null;
  /** Mã biến thể Pancake xin "Tubu giao hộ"; duyệt thì biến thể đó chuyển sang sản phẩm này. */
  pancakeLinkCode?: string | null;
  createdAt: string;
  storefront?: {
    id: string;
    title: string;
    subdomain: string | null;
    ownerUserId: string;
  } | null;
  variations?: {
    id: string;
    name: string;
    sku: string;
    price: number;
    stock: number;
  }[];
  /** Biến thể Pancake và sản phẩm sẽ bị chuyển khi bấm Duyệt (null: gian hàng tự giao). API cũ chưa trả. */
  pancakeLink?: PancakeLinkPreview | null;
}

/** LINKED: đã ở sản phẩm này; AVAILABLE: sản phẩm gốc không bán; TAKEOVER: lấy từ sản phẩm đang bán; UNAVAILABLE: không liên kết được. */
export type PancakeLinkState = 'LINKED' | 'AVAILABLE' | 'TAKEOVER' | 'UNAVAILABLE';

export interface PancakeLinkPreview {
  code: string;
  state: PancakeLinkState;
  reason: string | null;
  variation: { name: string; stock: number; retailPrice: number; salePrice: number | null } | null;
  origin: {
    id: string;
    name: string;
    slug: string;
    brand: string;
    brandName: string | null;
    isActive: boolean;
    onSale: boolean;
    sold: number;
    reviewCount: number;
    otherVariations: number;
    storefrontTitle: string | null;
  } | null;
  brandMatchesStore: boolean;
}

export interface AdminLinkedMerchantProduct {
  id: string;
  linkedAt: string;
  takeover: boolean;
  /** Tồn kho Tubu của biến thể lúc liên kết (null: liên kết trước khi có ghi nhận). */
  stockAtLink: number | null;
  /** Liên kết takeover chỉ đối soát tự động từ mốc admin xác nhận hàng ký gửi; null = chưa xác nhận. */
  consignmentConfirmedAt: string | null;
  originProductId: string | null;
  product: {
    id: string;
    name: string;
    slug: string;
    thumbnail: string | null;
    isActive: boolean;
    approvalStatus: string;
    storefront: { id: string; title: string; subdomain: string | null } | null;
  };
  variation: { pancakeId: string | null; name: string; stock: number };
  originProduct: { id: string; name: string; slug: string; brand: string; isActive: boolean } | null;
}

// P0 A6-07 (docs/audit-2026-09/06-web.md): API trả {data, meta} (paginated(), xem
// admin.service.ts listPendingMerchantProducts) nhưng bản cũ khai kiểu mảng trần rồi gọi `.map`
// thẳng lên response — TypeError, cả trang admin rơi vào app/error.tsx. Sửa ĐÚNG theo pattern đã
// dùng cho tab Đại lý/Đổi-Trả (asPage() + Page<T>), không tự nghĩ ra cách khác.
/** API trần 50 dòng/trang cho hàng chờ duyệt (mỗi dòng mang cả nội dung sản phẩm); 20 là mặc định của API. */
export const MERCHANT_PENDING_PAGE_SIZE = 20;
export const listPendingMerchantProducts = (page = 1, limit = MERCHANT_PENDING_PAGE_SIZE) =>
  apiFetch<AdminPendingProduct[] | Page<AdminPendingProduct>>(
    `/admin/merchant-products/pending?page=${page}&limit=${limit}`,
  ).then((res) => asPage(res, page, limit));

/**
 * Những gì dòng chờ duyệt đang hiện lúc admin bấm: API chỉ duyệt khi sản phẩm vẫn đúng như vậy (đối tác đổi mã → 409). Màn admin
 * luôn gửi: API coi null hoặc bỏ trống là "chưa xem mã/phiên bản nào" nên duyệt theo nội dung đang có (kèm cảnh báo trong nhật ký).
 */
export interface MerchantReviewSeen {
  /** Mã đang hiện trên dòng; chuỗi rỗng khi dòng không có mã (không dùng null). */
  pancakeCode: string;
  /** Sản phẩm đang bán admin đã tích xác nhận chuyển (`pancakeLink.origin.id`). */
  takeoverProductId?: string | null;
  /** `updatedAt` của dòng chờ duyệt lần đầu: đối tác sửa sau đó (hoặc admin khác đã xử lý) thì API trả 409 thay vì duyệt nội dung chưa xem. */
  updatedAt?: string | null;
}

export const reviewMerchantProduct = (
  productId: string,
  approve: boolean,
  rejectReason?: string,
  confirmTakeover?: boolean,
  editVersion?: string | null,
  seen?: MerchantReviewSeen,
) =>
  apiFetch<{ id: string; approvalStatus: string }>(
    `/admin/merchant-products/${productId}/review`,
    {
      method: 'POST',
      body: {
        approve,
        rejectReason,
        ...(confirmTakeover ? { confirmTakeover: true } : {}),
        ...(editVersion ? { editVersion } : {}),
        ...(seen ? { expectedPancakeCode: seen.pancakeCode } : {}),
        ...(seen?.takeoverProductId ? { expectedTakeoverProductId: seen.takeoverProductId } : {}),
        ...(seen?.updatedAt ? { expectedUpdatedAt: seen.updatedAt } : {}),
      },
    },
  );

/** `consignment: 'PENDING'`: chỉ liên kết nhận lại hàng Tubu đang bán còn chờ admin xác nhận hàng ký gửi. */
export const listLinkedMerchantProducts = (page = 1, limit = ADMIN_QUEUE_PAGE_SIZE, consignment?: 'PENDING') =>
  apiFetch<Page<AdminLinkedMerchantProduct>>(
    `/admin/merchant-products/linked?page=${page}&limit=${limit}${consignment ? `&consignment=${consignment}` : ''}`,
  );

/** Gỡ liên kết "Tubu giao hộ": biến thể Pancake về sản phẩm gốc, sản phẩm đối tác tắt bán. */
export const unlinkMerchantProduct = (productId: string, reason: string) =>
  apiFetch<{ ok: true; originProductId: string }>(`/admin/merchant-products/${productId}/unlink`, {
    method: 'POST',
    body: { reason },
  });

/** Xác nhận hàng đang bán của biến thể nhận lại là hàng ký gửi của gian hàng: đơn đặt từ giờ vào đối soát tự động. */
export const confirmMerchantConsignment = (linkId: string) =>
  apiFetch<{ id: string; consignmentConfirmedAt: string | null }>(
    `/admin/merchant-fulfilment/links/${encodeURIComponent(linkId)}/confirm-consignment`,
    { method: 'POST' },
  );

// ── Hoàn tiền sàn ngoài (cashback) ──
export interface AdminCashbackTxn {
  id: string;
  userId: string;
  provider: string;
  merchantOrderId: string;
  orderAmount: number;
  commission: number;
  userReward: number;
  status: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'PAID';
  confirmedAt: string | null;
  paidAt: string | null;
  user: { id: string; fullName: string | null; phone: string | null } | null;
  merchant: { name: string; slug: string } | null;
}
export const listCashbackTxns = (status?: string) =>
  apiFetch<AdminCashbackTxn[]>(`/admin/cashback/transactions${status ? `?status=${status}` : ''}`);
export const reviewCashbackTxn = (id: string, status: 'CONFIRMED' | 'REJECTED', note?: string) =>
  apiFetch<AdminCashbackTxn>(`/admin/cashback/transactions/${id}/review`, {
    method: 'POST',
    body: { status, note },
  });

// ── Yêu cầu nhận thưởng mốc đại lý (tour/quà) ──
export type DealerRewardClaimStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID';
export interface AdminDealerRewardClaim {
  id: string;
  userId: string;
  rewardId: string | null;
  periodKey: string;
  rewardTitle: string;
  rewardType: 'TOUR' | 'GIFT' | 'OTHER';
  rewardPeriod: string;
  threshold: number;
  volumeAtClaim: number;
  note: string | null;
  status: DealerRewardClaimStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  paidBy: string | null;
  paidAt: string | null;
  adminNote: string | null;
  createdAt: string;
  dealer?: { id: string; fullName: string | null; phone: string | null; businessName: string | null };
}
export const listDealerRewardClaims = (status?: DealerRewardClaimStatus, page = 1, limit = 20) =>
  apiFetch<Page<AdminDealerRewardClaim>>(
    `/admin/dealer-reward-claims?page=${page}&limit=${limit}${status ? `&status=${status}` : ''}`,
  );
export const approveDealerRewardClaim = (id: string, note?: string) =>
  apiFetch<AdminDealerRewardClaim>(`/admin/dealer-reward-claims/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: note?.trim() ? { note: note.trim() } : {},
  });
export const rejectDealerRewardClaim = (id: string, reason: string) =>
  apiFetch<AdminDealerRewardClaim>(`/admin/dealer-reward-claims/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: { reason: reason.trim() },
  });
export const markDealerRewardClaimPaid = (id: string, note?: string) =>
  apiFetch<AdminDealerRewardClaim>(`/admin/dealer-reward-claims/${encodeURIComponent(id)}/mark-paid`, {
    method: 'POST',
    body: note?.trim() ? { note: note.trim() } : {},
  });
/** REJECTED → PENDING khi từ chối nhầm (Q-09); lý do từ chối cũ được BE giữ lại trong ghi chú admin. */
export const reopenDealerRewardClaim = (id: string, note?: string) =>
  apiFetch<AdminDealerRewardClaim>(`/admin/dealer-reward-claims/${encodeURIComponent(id)}/reopen`, {
    method: 'POST',
    body: note?.trim() ? { note: note.trim() } : {},
  });

// ── Duyệt yêu cầu rút tiền (P0 A5-08 = A6-05): hoa hồng CTV / Ví Tubu → ngân hàng ──
export type AdminPayoutStatus = 'REQUESTED' | 'APPROVED' | 'PAID' | 'REJECTED';
export interface AdminPayout {
  id: string;
  userId: string;
  /** Số thực nhận (đã trừ phí) — xem wallet.service.ts:withdraw / affiliate.service.ts:requestPayout. */
  amount: number;
  fee: number;
  /** Hoa hồng trước khấu trừ thuế TNCN (null: rút Ví hoặc lệnh cũ). */
  grossAmount?: number | null;
  taxWithheld?: number;
  /** Phần thuế giữ dư đã hoàn vào Ví khi lệnh khác cùng tháng bị từ chối (thuế thực giữ = taxWithheld − taxRefunded). */
  taxRefunded?: number;
  /** MST/CCCD người nhận chụp lúc khấu trừ. */
  taxId?: string | null;
  method: string;
  bankInfo: { bankName?: string; accountNumber?: string; accountName?: string } | null;
  status: AdminPayoutStatus;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  paidBy: string | null;
  paidAt: string | null;
  bankRef: string | null;
  adminNote: string | null;
  user: { id: string; fullName: string | null; phone: string | null; referralCode: string | null } | null;
}
export interface PitReportRow {
  userId: string;
  fullName: string | null;
  phone: string | null;
  taxId: string | null;
  payoutCount: number;
  grossAmount: number;
  taxWithheld: number;
  netAmount: number;
}
export interface PitReport {
  month: string;
  rows: PitReportRow[];
  totals: { recipients: number; withheldRecipients: number; grossAmount: number; taxWithheld: number; netAmount: number };
}
/** Báo cáo khấu trừ thuế TNCN theo tháng (YYYY-MM, giờ VN): mọi lần chi hoa hồng cho cá nhân, gộp theo người nhận. */
export const getPitReport = (month: string) =>
  apiFetch<PitReport>(`/admin/payouts/pit-report?month=${encodeURIComponent(month)}`);
export const listPayouts = (status?: AdminPayoutStatus, page = 1, limit = 20) =>
  apiFetch<Page<AdminPayout>>(`/admin/payouts?page=${page}&limit=${limit}${status ? `&status=${status}` : ''}`);
/** `expectedAmount` = số thực nhận đang hiện trên màn; máy chủ trả 409 nếu lệnh đã đổi số (thuế giữ dư vừa được hoàn). */
export const approvePayout = (id: string, note?: string, expectedAmount?: number) =>
  apiFetch<AdminPayout>(`/admin/payouts/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: {
      ...(note?.trim() ? { note: note.trim() } : {}),
      ...(expectedAmount !== undefined ? { expectedAmount } : {}),
    },
  });
export const rejectPayout = (id: string, reason: string) =>
  apiFetch<AdminPayout>(`/admin/payouts/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: { reason: reason.trim() },
  });
export const markPayoutPaid = (id: string, bankRef?: string, note?: string, expectedAmount?: number) =>
  apiFetch<AdminPayout>(`/admin/payouts/${encodeURIComponent(id)}/mark-paid`, {
    method: 'POST',
    body: {
      ...(bankRef?.trim() ? { bankRef: bankRef.trim() } : {}),
      ...(note?.trim() ? { note: note.trim() } : {}),
      ...(expectedAmount !== undefined ? { expectedAmount } : {}),
    },
  });

// ── Hoàn tiền khách: hàng đợi chuyển khoản tay (khách cuối đơn CTV lên hộ, khách chọn ngân hàng khi huỷ/trả, tiền về muộn) ──
/**
 * PROCESSING: admin đã bấm "Bắt đầu chuyển khoản" — nơi nhận bị khoá, khách không đổi sang Ví được nữa.
 * UNVERIFIED: khoản dư Pancake báo, chờ admin đối chiếu sao kê (khách chưa thấy); DISMISSED: admin xác định không phải tiền dư.
 */
export type AdminCustomerRefundStatus = 'UNVERIFIED' | 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'DISMISSED';
export type AdminCustomerRefundMethod = 'WALLET' | 'MANUAL_TRANSFER';
export type AdminCustomerRefundKind = 'END_CUSTOMER' | 'CANCEL' | 'RETURN' | 'LATE_PAYMENT' | 'OVERPAYMENT';
/** Khớp model OrderCustomerRefund (BE trả nguyên dòng, không che SĐT). `reason` là trạng thái đơn gây ra lần hoàn. */
export interface AdminCustomerRefund {
  id: string;
  orderId: string;
  orderCode: string;
  amount: number;
  phone: string | null;
  recipientName: string | null;
  customerUserId: string | null;
  method: AdminCustomerRefundMethod;
  status: AdminCustomerRefundStatus;
  reason: string;
  completedAt: string | null;
  /** adminId xác nhận đã chuyển khoản. */
  completedBy: string | null;
  /** Tên admin xác nhận (BE tra từ completedBy); API cũ chưa trả. */
  completedByName?: string | null;
  bankRef: string | null;
  adminNote: string | null;
  createdAt: string;
  kind: AdminCustomerRefundKind;
  /** Khoá chống trùng của API; khoản COD trả hàng chờ đối soát mang `cod-return-unverified`, khoản đơn đã trả hàng mà nhân viên có thể đã hoàn tay mang `pancake-partial-return-held` (thêm `:rest` ở phần không hoàn). API cũ chưa trả. */
  refKey?: string;
  /** Cách khách đã trả đơn (API tra từ đơn); API cũ chưa trả. Khoản đơn trả bằng Ví hoàn thẳng về Ví khi Kế toán xác nhận. */
  paymentMethod?: string | null;
  /** Khoản COD chờ đối soát mà Pancake còn báo "Hoàn một phần" lúc Tubu không có yêu cầu trả: phải kiểm cả hãng đã thu COD lẫn phần nhân viên đã hoàn tay. */
  handRefundPossible?: boolean;
  /** Chủ đơn (khách có tài khoản); null với khoản khách cuối đơn CTV lên hộ. */
  userId: string | null;
  /** Tài khoản nhận khách đã chọn; trống = khách chưa chọn nơi nhận, admin nhập tài khoản khách cung cấp khi xác nhận. */
  bankName: string | null;
  bankAccountNo: string | null;
  bankAccountName: string | null;
  /** adminId đang chuyển khoản (PROCESSING) và lúc bấm; API cũ chưa trả. */
  claimedBy?: string | null;
  claimedAt?: string | null;
  /** Tên admin đang chuyển khoản — chỉ người này được xác nhận/trả về hàng chờ, admin khác phải tiếp quản kèm lý do. */
  claimedByName?: string | null;
  /** Khách không tự chọn nơi nhận được (đặt không đăng nhập, khách cuối đơn CTV): phải có người gọi hỏi. API cũ chưa trả. */
  mustCall?: boolean;
}
/** Admin khác người đang chuyển khoản: tiếp quản tường minh, lý do lưu vào lịch sử đơn (R3-MONEY-4). */
export interface RefundTakeOver {
  takeOverReason: string;
}
const takeOverBody = (t?: RefundTakeOver) => (t ? { takeOver: true, takeOverReason: t.takeOverReason.trim() } : {});
/** Bộ lọc hàng đợi: một trạng thái, hoặc OPEN = mọi khoản còn việc (chờ đối soát + chờ chuyển khoản + đang chuyển khoản). */
export type AdminCustomerRefundFilter = AdminCustomerRefundStatus | 'OPEN';
/**
 * `q`: mã đơn chính xác, SĐT hoặc tên khách. `callContacts`: tên nhân viên CSKH để nhờ gọi, chỉ có khi người xem bị che SĐT và trang có khoản
 * phải gọi khách.
 */
export const listCustomerRefunds = (status?: AdminCustomerRefundFilter, page = 1, limit = 20, kind?: AdminCustomerRefundKind, q?: string) =>
  apiFetch<Page<AdminCustomerRefund> & { callContacts?: string[] }>(
    `/admin/customer-refunds?page=${page}&limit=${limit}${status ? `&status=${status}` : ''}${kind ? `&kind=${kind}` : ''}${q?.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`,
  );
const bankBody = (input: { bankName?: string; accountNumber?: string; accountName?: string }) =>
  input.accountNumber?.trim()
    ? { bankName: input.bankName?.trim() ?? '', accountNumber: input.accountNumber.trim(), accountName: input.accountName?.trim() ?? '' }
    : {};
/** "Bắt đầu chuyển khoản": PENDING -> PROCESSING, khoá nơi nhận trước khi admin chuyển tiền (khách vừa chọn Ví thì 400). */
export const claimCustomerRefund = (id: string, input: { bankName?: string; accountNumber?: string; accountName?: string } = {}) =>
  apiFetch<AdminCustomerRefund>(`/admin/customer-refunds/${encodeURIComponent(id)}/claim`, { method: 'POST', body: bankBody(input) });
/** Chưa chuyển được: PROCESSING -> PENDING, khách lại đổi được nơi nhận. */
export const releaseCustomerRefund = (id: string, takeOver?: RefundTakeOver) =>
  apiFetch<AdminCustomerRefund>(`/admin/customer-refunds/${encodeURIComponent(id)}/release`, { method: 'POST', body: takeOverBody(takeOver) });
/** "Xác nhận tiền dư" sau khi đối chiếu sao kê: UNVERIFIED -> PENDING với số dư thực nhận; khách được báo để chọn nơi nhận. */
export const verifyCustomerRefund = (id: string, input: { amount: number; note?: string }) =>
  apiFetch<AdminCustomerRefund>(`/admin/customer-refunds/${encodeURIComponent(id)}/verify`, {
    method: 'POST',
    body: { amount: input.amount, ...(input.note?.trim() ? { note: input.note.trim() } : {}) },
  });
/** "Không phải tiền dư": UNVERIFIED -> DISMISSED kèm lý do; khách không được báo. */
export const dismissCustomerRefund = (id: string, reason: string) =>
  apiFetch<AdminCustomerRefund>(`/admin/customer-refunds/${encodeURIComponent(id)}/dismiss`, { method: 'POST', body: { reason: reason.trim() } });
/** Chỉ ghi sổ việc admin ĐÃ chuyển khoản tay (BE: PENDING -> COMPLETED một lần, thua race trả 400); không chuyển tiền. */
export const markCustomerRefundPaid = (
  id: string,
  input: { bankRef?: string; note?: string; bankName?: string; accountNumber?: string; accountName?: string } = {},
  takeOver?: RefundTakeOver,
) =>
  apiFetch<AdminCustomerRefund>(`/admin/customer-refunds/${encodeURIComponent(id)}/mark-paid`, {
    method: 'POST',
    body: {
      ...(input.bankRef?.trim() ? { bankRef: input.bankRef.trim() } : {}),
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      ...(input.accountNumber?.trim()
        ? { bankName: input.bankName?.trim() ?? '', accountNumber: input.accountNumber.trim(), accountName: input.accountName?.trim() ?? '' }
        : {}),
      ...takeOverBody(takeOver),
    },
  });

// ── Tích điểm tại quầy (POS) ──
export interface PosMember {
  id: string;
  memberCode: string;
  name: string;
  /** SĐT đã che (090****123). */
  phone: string | null;
  tier: string;
  pointsBalance: number;
  /** Lô quy đổi từ xu cũ (không hết hạn). API cũ chưa trả → coi như 0. */
  pointsConvertedBalance?: number;
}
export interface PosCreditResult {
  /** true = hoá đơn này đã được tích trước đó — trả lại kết quả cũ, KHÔNG cộng thêm. */
  replayed: boolean;
  member: PosMember;
  posTransaction: { receiptId: string; orderTotal: number; pointsEarned: number; creditedAt: string };
}
export interface AdminPosCredit {
  id: string;
  receiptId: string;
  orderTotal: number;
  points: number;
  multiplier: number;
  note: string | null;
  dayKey: string;
  createdAt: string;
  staff: { id: string; name: string | null; phone: string | null };
  member: { id: string; name: string | null; phone: string | null; memberCode: string };
}
export const scanMember = (memberCode: string) =>
  apiFetch<{ member: PosMember }>('/loyalty/staff/scan-member', { method: 'POST', body: { memberCode } });
export const posCredit = (body: { memberCode: string; orderTotal: number; receiptId: string; note?: string }) =>
  apiFetch<PosCreditResult>('/loyalty/staff/pos-credit', { method: 'POST', body });
/**
 * Công tắc loyalty.pos_credit_enabled nhìn từ phía nhân viên: STAFF không đọc được /admin/config, nhưng
 * thẻ thành viên của CHÍNH MÌNH (/me/loyalty/member-card) có cờ posCreditEnabled — đủ để màn thu ngân
 * báo "đang tắt" trước khi nhân viên nhập hoá đơn.
 */
export const getPosCreditEnabled = () =>
  apiFetch<{ posCreditEnabled?: boolean }>('/me/loyalty/member-card').then((r) => r.posCreditEnabled === true);
export const listPosCredits = (q: { day?: string; staffUserId?: string; memberId?: string } = {}) => {
  const params = new URLSearchParams();
  if (q.day) params.set('day', q.day);
  if (q.staffUserId?.trim()) params.set('staffUserId', q.staffUserId.trim());
  if (q.memberId?.trim()) params.set('memberId', q.memberId.trim());
  const qs = params.toString();
  return apiFetch<AdminPosCredit[]>(`/admin/loyalty/pos-credits${qs ? `?${qs}` : ''}`);
};

// ── Retention & North-star (Task 14 cron + Task 20 dashboard) ──
export interface RetentionDailyRow {
  date: string;
  newBuyers: number;
  activeBuyers: number;
  ordersCount: number;
  ordersPerBuyerMtd: number;
  dauProxyRefreshToken: number;
  dauEventBased: number | null;
  /** NS-1 của cohort "đơn đầu tiên rơi vào ngày date − 30": số khách và số khách có đơn thứ 2 trong 30 ngày. null = chưa tính. */
  ns1CohortSize: number | null;
  ns1RepeatCount: number | null;
}
export const getRetentionDaily = (days = 30) =>
  apiFetch<RetentionDailyRow[]>(`/admin/analytics/retention-daily?days=${days}`);

/** Bảng theo dõi sau launch (chỉ ADMIN): phễu Đổi rác, chống gian lận, đơn thứ hai; API giữ kết quả 60 giây. */
export const getLaunchWatch = () => apiFetch<LaunchWatchDTO>('/admin/analytics/launch-watch');

export interface CouponAbuseReportDTO {
  days: number;
  total: number;
  truncated: boolean;
  blocked: number;
  accounts: number;
  byCoupon: { couponCode: string; flags: number; blocked: number }[];
  byMatch: { phone: number; address: number; both: number };
  recent: { at: string; couponCode: string; matchedOn: string; otherAccounts: number; blocked: boolean; userId: string | null; priorUserIds: string[] }[];
}

/** Báo cáo nghi một người dùng mã bằng nhiều tài khoản (chỉ ADMIN, chỉ đọc). */
export const getCouponAbuseReport = (days = 14) => apiFetch<CouponAbuseReportDTO>(`/admin/analytics/coupon-abuse?days=${days}`);

/** Số liệu Noel Xanh cho tab Noel (chỉ ADMIN, 1/7/14 ngày giờ VN); API giữ kết quả 60 giây. */
export const getNoelMetrics = (days: NoelWindowDays) => apiFetch<NoelMetricsDTO>(`/admin/analytics/noel?days=${days}`);

/** Báo cáo tuần đã đóng so với tuần trước (chỉ ADMIN, chỉ đọc); API giữ kết quả 60 giây. */
export const getWeeklyGrowth = () => apiFetch<WeeklyGrowthDTO>('/admin/growth/weekly');

/** Hiệu quả khuyến mãi và vòng quay của một sự kiện (chỉ ADMIN, chỉ đọc); API giữ kết quả 60 giây, biên lãi áp sau cache. */
export const getPromoRoi = (eventId: string | null, marginPct: number | null) => {
  const qs = new URLSearchParams();
  if (eventId) qs.set('eventId', eventId);
  if (marginPct !== null) qs.set('margin', String(marginPct));
  const s = qs.toString();
  return apiFetch<PromoRoiDTO>(`/admin/analytics/promo-roi${s ? `?${s}` : ''}`);
};

/** Các tin nhắc khách quay lại: cờ, điều kiện, chữ mẫu (chỉ ADMIN, chỉ đọc). */
export const getReminderPreviews = () => apiFetch<ReminderPreviewItem[]>('/admin/notifications/reminder-previews');

/** Số khách sẽ nhận một loại tin nếu bật cờ; API đếm lần lượt từng loại (mỗi loại có thể tới 55 giây) và giữ kết quả 10 phút. */
export const getReminderPreviewCounts = (key: ReminderPreviewKey) =>
  apiFetch<ReminderPreviewCounts>(`/admin/notifications/reminder-previews/${key}/counts`, { timeoutMs: 60_000 });

/** Khách tới lúc mua lại để gọi tay (ADMIN và CSKH), số điện thoại đã che. */
export const getRepurchaseCalls = () => apiFetch<RepurchaseCallList>('/admin/repurchase-calls');

/** Số đầy đủ của một khách trong danh sách; API ghi nhật ký người xem trước khi trả. */
export const revealRepurchasePhone = (orderId: string) =>
  apiFetch<RepurchaseCallPhone>(`/admin/repurchase-calls/${encodeURIComponent(orderId)}/phone`, { method: 'POST' });

// ── Ô chọn (khách / sản phẩm / bậc đại lý), duyệt đánh giá, gói định kỳ (C-092) ──
export interface AdminVariationHit {
  id: string;
  name: string;
  sku: string;
  /** Giá đang bán (giá khuyến mãi nếu có, không thì giá lẻ). */
  price: number;
  stock: number;
  isActive: boolean;
  /** Lý do giá khiến Giờ vàng từ chối thêm tay biến thể này (API cũ không trả: coi là null); null = thêm được. */
  flashBlock?: string | null;
}
export interface AdminProductHit {
  id: string;
  name: string;
  slug: string;
  brand: string | null;
  thumbnail: string | null;
  isActive: boolean;
  /** API cũ không trả: coi là APPROVED. */
  approvalStatus?: 'APPROVED' | 'PENDING_REVIEW' | 'REJECTED';
  variations: AdminVariationHit[];
}
export interface AdminVariationLabel {
  id: string;
  name: string;
  sku: string;
  productId: string;
  productName: string;
  /** Vì sao khách chưa thấy món này (ẩn, chưa duyệt, bị từ chối, phân loại tắt, giá bất thường); null hoặc thiếu = khách thấy. */
  hiddenFromCustomers?: string | null;
}
/** Ô chọn chỉ tìm khi đủ ký tự này — khớp ngưỡng của BE (ngắn hơn trả mảng rỗng). */
export const PICKER_MIN_CHARS = 2;
export const searchAdminProducts = (q: string) =>
  apiFetch<AdminProductHit[]>(`/admin/products/search?q=${encodeURIComponent(q.trim())}`);
export const lookupVariations = (ids: string[]) =>
  ids.length === 0
    ? Promise.resolve<AdminVariationLabel[]>([])
    : apiFetch<AdminVariationLabel[]>(`/admin/variations/lookup?ids=${encodeURIComponent(ids.join(','))}`);
export const searchAdminUsers = (search: string, limit = 8) =>
  apiFetch<Page<AdminUser>>(`/admin/users?page=1&limit=${limit}&search=${encodeURIComponent(search.trim())}`);

export interface AdminDealerTier {
  id: string;
  name: string;
  minOrderVolume: number;
  creditLimit: number;
  paymentTerms: string | null;
}
export const listDealerTiers = () => apiFetch<AdminDealerTier[]>('/admin/dealer-tiers');

export type ReviewVisibilityFilter = 'visible' | 'hidden' | 'pending';
export interface AdminReview {
  id: string;
  rating: number;
  comment: string | null;
  images: string[];
  videoUrl: string | null;
  isVisible: boolean;
  isVerified: boolean;
  createdAt: string;
  /** Góc Sống Xanh: khoá thẻ cảm nhận, đang chờ duyệt, mốc duyệt (có thì đánh giá ảnh lên dải Trang chủ), điểm đã cộng lúc duyệt. Thiếu khi API cũ. */
  ecoTags?: string[];
  awaitingApproval?: boolean;
  approvedAt?: string | null;
  /** Mốc đánh giá ảnh/video đi qua hàng chờ (không xoá khi ẩn): có mốc này mà chưa `approvedAt` thì Hiện lại là Duyệt. Thiếu khi API cũ. */
  photoQueuedAt?: string | null;
  photoRewardPoints?: number;
  /** Dấu ảnh/video của dòng (máy chủ dựng): gửi lại nguyên văn khi Duyệt hay Hiện lại để ảnh khách vừa đổi không được duyệt mù. */
  mediaKey?: string;
  /** Dấu của từng ảnh (cùng thứ tự `images`): gửi lại khi gỡ ảnh để không gỡ nhầm ảnh vừa đổi. Thiếu khi API cũ (ẩn nút gỡ). */
  imageKeys?: string[];
  /** Mức nghi ngờ ảnh gắn sai sản phẩm (suy từ chữ của tin, không nhìn ảnh) và các lựa chọn của tin không liên quan tới sản phẩm. Thiếu khi API cũ. */
  match?: { level: ReviewMatchLevel; foreignOptions: string[] };
  /** Ảnh đã gỡ chưa khôi phục. `preview` chỉ có với ảnh là link https. */
  removedImages?: RemovedReviewImage[];
  /** Nhãn AI theo vị trí ảnh (cờ reviews.ai_image_suggest_enabled). Khoá chỉ có khi cờ bật; thiếu = không có tính năng này. */
  aiImages?: ReviewAiImageLabel[];
  /** Nguồn đánh giá (APP hoặc sàn); đánh giá sàn không trả lời được. Thiếu khi API cũ → coi như APP. */
  source?: string;
  /** Tên gian hàng trên sàn của đánh giá nhập. */
  sourceShopName?: string | null;
  /** Câu trả lời của shop và số lượt Hữu ích (W208). Thiếu khi API cũ. */
  shopReplyText?: string | null;
  shopReplyAt?: string | null;
  helpfulCount?: number;
  user: { id: string; fullName: string | null; phone: string | null };
  product: { id: string; name: string; slug: string };
}
export interface ReviewAiImageLabel {
  index: number;
  aiVerdict: 'SUITABLE' | 'NEEDS_REVIEW' | 'UNSUITABLE' | null;
  aiReason: string | null;
  decision: 'APPROVED' | 'REJECTED' | null;
}
export type ReviewAiFilter = 'unsuitable' | 'needs_review' | 'any';
export type ReviewMatchLevel = 'ok' | 'sibling' | 'multi';
export type ReviewMatchFilter = 'suspect' | 'multi' | 'sibling';
export interface RemovedReviewImage {
  auditId: string;
  at: string;
  reason: string | null;
  preview: string | null;
}
export interface ReviewListFilters {
  visibility?: ReviewVisibilityFilter;
  rating?: number;
  match?: ReviewMatchFilter;
  /** Nhãn AI của ảnh (cờ tắt thì máy chủ bỏ qua). Cùng `match` thì gộp, không trùng dòng. */
  ai?: ReviewAiFilter;
  /** Chỉ đánh giá còn ảnh đã gỡ chưa khôi phục. */
  removed?: boolean;
  /** Chỉ đánh giá trong app đang hiện mà shop chưa trả lời (W208). */
  unanswered?: boolean;
}
export const listAdminReviews = (page = 1, visibility?: ReviewVisibilityFilter, rating?: number, limit = 20, extra: Pick<ReviewListFilters, 'match' | 'ai' | 'removed' | 'unanswered'> = {}) => {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (visibility) params.set('visibility', visibility);
  if (rating) params.set('rating', String(rating));
  if (extra.match) params.set('match', extra.match);
  if (extra.ai) params.set('ai', extra.ai);
  if (extra.removed) params.set('removed', '1');
  if (extra.unanswered) params.set('reply', 'none');
  return apiFetch<Page<AdminReview> & { bulkReplyEnabled?: boolean }>(`/admin/reviews?${params.toString()}`);
};
/** Gỡ MỘT ảnh khỏi đánh giá (giữ chữ, sao, ảnh khác); ảnh được lưu trong sổ để khôi phục. `key` là `imageKeys[index]` của dòng đang xem. Chỉ ADMIN. */
export const removeReviewImage = (id: string, index: number, key: string, reason?: string) =>
  apiFetch<{ ok: true; auditId: string; remaining: number }>(`/admin/reviews/${encodeURIComponent(id)}/images/remove`, {
    method: 'POST',
    body: reason?.trim() ? { index, key, reason: reason.trim() } : { index, key },
  });
/** Giữ ảnh (xác nhận dùng được) sau nhãn AI; ghi quyết định APPROVED kèm người bấm. `key` là `imageKeys[index]`. Chỉ ADMIN. */
export const keepReviewImage = (id: string, index: number, key: string) =>
  apiFetch<{ ok: true }>(`/admin/reviews/${encodeURIComponent(id)}/images/keep`, { method: 'POST', body: { index, key } });
export const restoreReviewImage = (id: string, auditId: string) =>
  apiFetch<{ ok: true; images: number }>(`/admin/reviews/${encodeURIComponent(id)}/images/restore`, { method: 'POST', body: { auditId } });
/** Một đánh giá nhập từ sàn (cùng hình với ImportExternalReviewItemDto của API). `confirmProductMatch` chỉ gửi sau khi admin đã đối chiếu ảnh. */
export interface ExternalReviewImportItem {
  productSlug?: string;
  sku?: string;
  source: string;
  sourceShopName: string;
  externalReviewId: string;
  externalAuthorName: string;
  rating: number;
  comment: string;
  images?: string[];
  variantLabel?: string;
  externalOrderSn?: string;
  confirmProductMatch?: boolean;
  externalReviewedAt?: string;
}
export interface ExternalReviewImportSkipped {
  index: number;
  externalReviewId: string;
  reason: string;
}
export interface ExternalReviewImportResult {
  created: number;
  updated: number;
  skipped: ExternalReviewImportSkipped[];
  productsRecomputed: number;
  /** Số dòng có mã đơn sàn khớp đơn đã giao (được nhãn "Đã mua"). Thiếu khi API cũ. */
  verifiedBuyers?: number;
  /** Gian chưa từng nhập: có thì KHÔNG dòng nào được ghi. */
  newShops?: NewShop[];
}
/** Nhập đánh giá từ sàn (chỉ ADMIN). Nhập lại cùng mã là cập nhật. Dòng bị chặn trả kèm lý do trong `skipped`. */
export const importExternalReviews = (items: ExternalReviewImportItem[], minCommentLength?: number, confirmNewShop?: boolean) =>
  apiFetch<ExternalReviewImportResult>('/admin/reviews/import-external', {
    method: 'POST',
    body: { items, ...(minCommentLength ? { minCommentLength } : {}), ...(confirmNewShop ? { confirmNewShop } : {}) },
  });
/** Route của module reviews (không nằm dưới /admin): BE tự tính lại điểm sao của sản phẩm sau khi ẩn/hiện. */
/** Tạo/sửa câu trả lời của shop dưới đánh giá (W208, cờ reviews.shop_reply_enabled; tắt thì 404). Chỉ ADMIN. */
export const putShopReply = (id: string, text: string) =>
  apiFetch<{ text: string; at: string; author: string }>(`/reviews/${encodeURIComponent(id)}/shop-reply`, { method: 'PUT', body: { text } });
/** Kết quả trả lời hàng loạt (W225): mỗi mã đánh giá nằm ở đúng một danh sách; `skipped.reason`: đã có câu trả lời / không còn trả lời được (ẩn, của sàn, đã xoá) / lỗi lạ. */
export interface BulkShopReplyResult {
  replied: string[];
  skipped: { id: string; reason: 'already' | 'unavailable' | 'error' }[];
}
/** Trả lời MỘT câu cho tối đa 20 đánh giá chưa có câu trả lời (cờ reviews.shop_reply_bulk_enabled + reviews.shop_reply_enabled; tắt thì 404). Chỉ ADMIN. */
export const bulkShopReply = (ids: string[], text: string) => apiFetch<BulkShopReplyResult>('/reviews/shop-reply/bulk', { method: 'POST', body: { ids, text } });
export const deleteShopReply = (id: string) => apiFetch<{ removed: boolean }>(`/reviews/${encodeURIComponent(id)}/shop-reply`, { method: 'DELETE' });
/** Hiện lại đánh giá chờ duyệt / chưa duyệt đi qua duyệt nên trả nguyên kết quả duyệt; các lần ẩn/hiện khác chỉ trả `{ ok, isVisible }`. */
export type SetReviewVisibilityResult = { ok: boolean; isVisible: boolean } | ApproveReviewResult;
export const setReviewVisibility = (id: string, isVisible: boolean, mediaKey?: string) =>
  apiFetch<SetReviewVisibilityResult>(`/reviews/${id}/visibility`, {
    method: 'POST',
    body: isVisible && mediaKey !== undefined ? { isVisible, mediaKey } : { isVisible },
  });

/** Vì sao lần duyệt không cộng điểm (khớp PhotoRewardSkip ở API). */
export type PhotoRewardSkip = 'GUEST' | 'NOT_ENROLLED' | 'NO_MEDIA' | 'ALREADY_REWARDED' | 'RETURNED' | 'DAILY_CAP' | 'ZERO';
export interface ApproveReviewResult {
  ok: true;
  isVisible: true;
  alreadyApproved: boolean;
  rewardPoints: number;
  rewardSkipped: PhotoRewardSkip | null;
}
/** Duyệt đánh giá (Góc Sống Xanh): hiện công khai, ghi mốc duyệt, cộng Điểm Xanh một lần cho đánh giá ảnh đi qua hàng chờ. Chỉ ADMIN. */
export const approveReview = (id: string, mediaKey: string) =>
  apiFetch<ApproveReviewResult>(`/reviews/${encodeURIComponent(id)}/approve`, { method: 'POST', body: { mediaKey } });

export type SubscriptionStatus = 'ACTIVE' | 'PAUSED' | 'CANCELLED';
export interface AdminSubscription {
  id: string;
  status: SubscriptionStatus;
  /** Mã vì sao gói đang PAUSED (app-core `subscription-pause-copy`). Optional: API cũ chưa trả, gói dừng từ trước khi có cột là null. */
  pausedReason?: string | null;
  quantity: number;
  intervalWeeks: number;
  nextRunAt: string;
  lastOrderId: string | null;
  createdAt: string;
  user: { id: string; fullName: string | null; phone: string | null };
  variation: { id: string; name: string; sku: string; product: { id: string; name: string } };
}
/** Bộ lọc lý do tạm dừng của API: một mã của app-core `subscription-pause-copy`, hoặc "system" = mọi gói hệ thống tự dừng. */
export type SubscriptionPauseFilter = SubscriptionPauseReason | 'system';
export const listAdminSubscriptions = (page = 1, status?: SubscriptionStatus, limit = 20, pausedReason?: SubscriptionPauseFilter) => {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) params.set('status', status);
  if (pausedReason) params.set('pausedReason', pausedReason);
  return apiFetch<Page<AdminSubscription>>(`/admin/subscriptions?${params.toString()}`);
};

/** Doanh thu lặp lại mỗi tháng của gói định kỳ theo nhóm (Refill, Thực phẩm, Hoa). Chỉ ADMIN. */
export const getAdminSubscriptionMrr = () => apiFetch<SubscriptionMrrReport>('/admin/subscriptions/mrr');

// ── Xuất CSV đầy đủ (ADMINOPS-12): API ghi dần mọi dòng khớp bộ lọc, không giới hạn ở trang đang xem ──
export interface OrderExportFilter {
  status?: string;
  search?: string;
  recycling?: RecyclingFilter;
  invoice?: InvoiceFilter;
  pancake?: PancakeFilter;
  /** 'YYYY-MM-DD' theo giờ VN, tính cả hai đầu. */
  from?: string;
  to?: string;
  kind?: OrderKind;
  payment?: OrderPaymentFilter;
  platform?: OrderListPlatform;
  referrerUserId?: string;
  storefront?: string;
}
function orderFilterParams(f: OrderExportFilter): URLSearchParams {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) q.set(k, String(v));
  return q;
}
const todayKey = () => vnDateKey(new Date());
export const downloadOrdersCsv = (f: OrderExportFilter) => {
  const qs = orderFilterParams(f).toString();
  return apiDownload(`/admin/orders/export${qs ? `?${qs}` : ''}`, `don-hang-${todayKey()}.csv`);
};
export const downloadUsersCsv = (search?: string, guests = false) => {
  const params = new URLSearchParams();
  if (search?.trim()) params.set('search', search.trim());
  if (guests) params.set('guests', '1');
  const qs = params.toString();
  return apiDownload(`/admin/users/export${qs ? `?${qs}` : ''}`, `nguoi-dung-${todayKey()}.csv`);
};

// ── Việc cần xử lý + sức khoẻ vận hành (ADMINOPS-13, PLATFORM-5) ──
export type InboxKey =
  | 'ordersToPack'
  | 'pancakeAttention'
  | 'pancakeUnsynced'
  | 'gomdonAttention'
  | 'customerRefunds'
  | 'paymentUnlinked'
  | 'paymentUnlinkedClosed'
  | 'returnsPending'
  | 'returnsToReceive'
  | 'merchantOverdue'
  | 'merchantProducts'
  | 'consignmentPending'
  | 'merchantToSettle'
  | 'merchantPayoutsPending'
  | 'dealerApplications'
  | 'b2bInquiries'
  | 'dealerClaims'
  | 'dealerClaimsToPay'
  | 'dealerCreditReported'
  | 'payouts'
  | 'payoutsToPay'
  | 'wasteToCount'
  | 'wasteUnmatched'
  | 'wasteBlockedPending'
  | 'wastePointsPending'
  | 'wastePerksPending'
  | 'wasteTransitOverdue'
  | 'wasteGiftOverdue'
  | 'wasteOrderMismatch'
  | 'communityPending'
  | 'communityUnanswered'
  | 'invoicePending'
  | 'externalPoints'
  | 'supportChatUnforwarded'
  | 'zaloBridgeDown'
  | 'bankTransferToConfirm'
  | 'partnerTransferToConfirm'
  | 'dealerTransferToConfirm'
  | 'storefrontsPending'
  | 'accountDeletionPending'
  | 'shiftsPending'
  | 'communityReports'
  | 'productsMissingImage'
  | 'productsUncategorized'
  | 'partnerPushFailed'
  | GuideInboxKey;
/** Hai hàng đợi mở trang Cẩm nang (đường dẫn riêng) thay vì một tab của trang quản trị. */
export type GuideInboxKey = 'articlesInReview' | 'articleCommentsPending';
export interface OpsInbox {
  generatedAt: string;
  items: {
    key: InboxKey;
    count: number;
    /** Hai thẻ chuyển khoản chờ tiền: giờ còn lại của đơn chờ lâu nhất trước khi tự huỷ. */
    hoursLeft?: number;
    /** Thẻ đơn hoa chờ tiền: lúc đơn gấp nhất tự huỷ (ISO), để đếm ngược tới phút. */
    dueAt?: string;
    /** Mốc của việc chờ lâu nhất trong thẻ (ISO); thẻ không có cột thời gian rõ thì không trả. */
    oldestAt?: string;
    /** Tích điểm đơn sàn: số của từng phần, cộng lại bằng `count`. Đơn cần đóng gói: `over24h` = số đơn đặt đã quá 24 giờ, nằm trong `count`. */
    parts?: Partial<Record<'review' | 'photos' | 'partial' | 'closed' | 'stale' | 'attempts' | 'over24h', number>>;
  }[];
}
export const getOpsInbox = () => apiFetch<OpsInbox>('/admin/ops/inbox');
export const OPS_INBOX_QUERY_KEY = ['admin-ops-inbox'] as const;
/** Số trên thẻ Hôm nay và huy hiệu menu tự làm mới mỗi phút; gọi sau khi xử lý xong một việc để số giảm ngay thay vì đứng im tới phút sau. */
export const invalidateInbox = (qc: QueryClient) => qc.invalidateQueries({ queryKey: OPS_INBOX_QUERY_KEY });

// ── Chat CSKH qua cầu nối Zalo ──
export interface SupportBridgeStatus {
  state: ZaloBridgeState;
  since: string | null;
  lastError: string | null;
  zaloUid: string | null;
  displayName: string | null;
  avatar: string | null;
  checkedAt: string | null;
  groupId: string;
  enabled: boolean;
  /** Cầu nối báo CONNECTED nhưng không còn nhận tin từ nhóm. */
  deaf?: boolean;
  /** Số cuộc chat có tin khách chưa chuyển được vào nhóm Zalo (khớp bộ lọc "Chưa chuyển được"). */
  waitingCount?: number;
}
export const getSupportBridge = () => apiFetch<SupportBridgeStatus>('/admin/support-chat/bridge');

export type SupportQrStatus = 'IDLE' | 'WAITING_SCAN' | 'SCANNED' | 'SUCCESS' | 'EXPIRED' | 'FAILED';
export interface SupportQrState {
  status: SupportQrStatus;
  image?: string;
  displayName?: string;
}
export const startSupportQr = () => apiFetch<SupportQrState>('/admin/support-chat/bridge/qr', { method: 'POST' });
export const getSupportQr = () => apiFetch<SupportQrState>('/admin/support-chat/bridge/qr');
export const logoutSupportBridge = () => apiFetch<{ ok: true }>('/admin/support-chat/bridge/logout', { method: 'POST' });
export const reconnectSupportBridge = () => apiFetch<{ ok: true }>('/admin/support-chat/bridge/reconnect', { method: 'POST' });
export interface SupportZaloGroup {
  id: string;
  name: string;
  memberCount: number;
}
export const listSupportGroups = () => apiFetch<{ groups: SupportZaloGroup[] }>('/admin/support-chat/bridge/groups');
export const testSupportBridge = () => apiFetch<{ ok: true }>('/admin/support-chat/bridge/test', { method: 'POST' });
export const updateSupportSettings = (body: { enabled?: boolean; groupId?: string }) =>
  apiFetch<{ enabled: boolean; groupId: string; bridgeSynced: boolean }>('/admin/support-chat/settings', { method: 'PUT', body });

export interface SupportConversationRow {
  id: string;
  code: string;
  blocked: boolean;
  lastMessageAt: string;
  user: { id: string; fullName: string | null; phone: string | null };
  lastMessage: { sender: 'CUSTOMER' | 'STAFF' | 'SYSTEM'; body: string; hasImage: boolean } | null;
  needsAttention: boolean;
}
export interface SupportConversationPage {
  items: SupportConversationRow[];
  nextCursor: string | null;
}
export const listSupportConversations = (p: { q?: string; unforwarded?: boolean; cursor?: string }) => {
  const qs = new URLSearchParams();
  if (p.q?.trim()) qs.set('q', p.q.trim());
  if (p.unforwarded) qs.set('filter', 'unforwarded');
  if (p.cursor) qs.set('cursor', p.cursor);
  const s = qs.toString();
  return apiFetch<SupportConversationPage>(`/admin/support-chat/conversations${s ? `?${s}` : ''}`);
};

export type SupportForwardStatus = 'PENDING' | 'SENT' | 'FAILED' | 'UNKNOWN';
export interface SupportAdminMessage {
  id: string;
  sender: 'CUSTOMER' | 'STAFF' | 'SYSTEM';
  source: 'MINIAPP' | 'WEB' | 'ZALO' | 'ADMIN' | 'SYSTEM';
  body: string;
  imageUrl: string | null;
  context: { orderCode?: string; productSlug?: string } | null;
  staffName: string | null;
  adminUserId: string | null;
  recalledAt: string | null;
  createdAt: string;
  forward: { id: string; status: SupportForwardStatus; lastError: string | null; attempts: number; resendable: boolean } | null;
}
export interface SupportConversationDetail {
  id: string;
  code: string;
  blocked: boolean;
  blockedAt: string | null;
  blockedByUserId: string | null;
  user: { id: string; fullName: string | null; phone: string | null };
  truncated: boolean;
  messages: SupportAdminMessage[];
}
export const getSupportConversation = (id: string) => apiFetch<SupportConversationDetail>(`/admin/support-chat/conversations/${id}`);
export const replySupportConversation = (id: string, body: string) =>
  apiFetch<SupportAdminMessage>(`/admin/support-chat/conversations/${id}/reply`, { method: 'POST', body: { body } });
export const blockSupportConversation = (id: string) => apiFetch<{ ok: true }>(`/admin/support-chat/conversations/${id}/block`, { method: 'POST' });
export const unblockSupportConversation = (id: string) => apiFetch<{ ok: true }>(`/admin/support-chat/conversations/${id}/block`, { method: 'DELETE' });
export const resendSupportForward = (forwardId: string) =>
  apiFetch<{ id: string; status: SupportForwardStatus; lastError: string | null; attempts: number }>(`/admin/support-chat/forwards/${forwardId}/resend`, { method: 'POST' });

export type StaffPermission = 'CSKH' | 'KHO' | 'MARKETING' | 'KE_TOAN';
export const STAFF_PERMISSION_LABELS: Record<StaffPermission, string> = {
  CSKH: 'CSKH — đơn, đổi trả, người dùng, mẫu tin nhanh, kiểm duyệt cộng đồng',
  KHO: 'Kho — trạng thái đơn, đẩy lại Pancake, vận đơn thu gom, nhận hàng trả',
  MARKETING: 'Marketing — voucher, flash sale, FAQ, Content Kit, Học viện, mẫu thông báo, kiểm duyệt cộng đồng, báo cáo nguồn khách',
  KE_TOAN: 'Kế toán — xem đơn và xác nhận Đã nhận tiền, hoá đơn VAT, công nợ đại lý, chi thưởng đại lý đã duyệt, duyệt hoàn tiền sàn ngoài, hoàn tiền khách, chi lệnh rút đã duyệt, đối soát đối tác, báo cáo, CSV tài chính',
};
export const STAFF_PERMISSION_SHORT: Record<StaffPermission, string> = {
  CSKH: 'Chăm sóc khách',
  KHO: 'Kho',
  MARKETING: 'Nội dung và khuyến mãi',
  KE_TOAN: 'Kế toán',
};
export interface OpsAccess {
  role: string;
  staffPermissions: StaffPermission[];
}
export const getOpsAccess = () => apiFetch<OpsAccess>('/admin/ops/access');

export interface OpsStuckOrder {
  id: string;
  code: string;
  status: string;
  createdAt: string;
  pancakePushStatus: string | null;
  pancakePushAttempts: number;
  pancakeLastAttemptAt: string | null;
  pancakeSyncError: string | null;
  pancakeErrorKind?: string | null;
  /** "Đẩy lại Pancake" có nhận đơn không (NOW/WAIT/NEVER), cùng vị từ với retryPushByAdmin; thiếu = API cũ. */
  pancakeRetry?: 'NOW' | 'WAIT' | 'NEVER' | null;
  /** Việc đơn đang chờ khi pancakeRetry = WAIT. */
  pancakeRetryWaitingFor?: string | null;
  /** Nút "Đẩy lại" (một chạm, hàng loạt) nhận đơn này: lỗi tạm TRANSIENT/CONFIG_RECHECK, cổng đẩy NOW, chưa quá hạn tự đẩy. Thiếu = API cũ. */
  bulkRetry?: boolean;
}
export interface OpsQueueRow {
  name: string;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  failedLastHour: number;
}
/** Webhook Pancake/Gomdon lỗi hoặc kẹt chưa ai xử lý (màn Sức khoẻ hệ thống — Chạy lại / Đã xử lý). */
export interface OpsWebhookEvent {
  id: string;
  source: 'pancake' | 'gomdon';
  eventType: string;
  /** Mã đơn Tubu (hoặc #id đơn Pancake); null khi payload không mang mã nào. */
  orderRef: string | null;
  status: string;
  attempts: number;
  error: string | null;
  receivedAt: string;
}
export interface OpsAttentionOrder {
  id: string;
  code: string;
  pancakeAttention: string | null;
  pancakeAttentionAt: string | null;
}
export interface OpsGomdonAlert {
  id: string;
  message: string;
  createdAt: string;
  orderCode: string;
}
export interface OpsBacklogOrder {
  id: string;
  code: string;
  createdAt: string;
  gomdonStatus: string | null;
  paymentMethod: string;
}
/** Email báo động vận hành: trạng thái cấu hình và lần gửi gần nhất (lỗi đã được API che tài khoản/mật khẩu SMTP). */
export interface OpsEmailChannel {
  state: 'DISABLED' | 'READY' | 'MISCONFIGURED';
  recipients: number;
  issues: string[];
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  /** AUTH/PERMANENT: lỗi không tự khỏi, hệ thống không tự gửi lại liên tục. Tuỳ chọn: API cũ chưa trả trường này. */
  lastErrorKind?: 'AUTH' | 'PERMANENT' | 'TRANSIENT' | null;
  /** Cách sửa cho lỗi AUTH/PERMANENT (vd "Lỗi xác thực SMTP — kiểm tra SMTP_USER/SMTP_PASS"); không chứa giá trị cấu hình. */
  lastErrorHint?: string | null;
}
/** Webhook báo động vận hành (OPS_ALERT_WEBHOOK_URL): cùng dạng với kênh email, không bao giờ kèm URL hay token. */
export interface OpsWebhookChannel {
  state: 'DISABLED' | 'READY';
  lastOkAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  /** PERMANENT: hook bị từ chối hẳn (vd 410), hệ thống không tự gửi lại liên tục. TRANSIENT: tự gửi lại ở lượt kiểm sau. */
  lastErrorKind?: 'PERMANENT' | 'TRANSIENT' | null;
  /** Cách sửa cho lỗi PERMANENT. */
  lastErrorHint?: string | null;
}
/** Lần chạy gần nhất của một tác vụ nền (@Cron) ở API. */
export interface OpsCronJob {
  job: string;
  lastStartedAt: string;
  lastFinishedAt: string;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  lastDurationMs: number;
  /** OK | ERRORS (chạy xong nhưng có log lỗi) | THREW (ném lỗi) | SKIPPED (chạy chồng/chưa cấu hình). */
  lastOutcome: 'OK' | 'ERRORS' | 'THREW' | 'SKIPPED';
  lastErrorCount: number;
}
export interface OpsHealth {
  generatedAt: string;
  thresholds: {
    unsyncedMinutes: number;
    stuckOrders: number;
    webhookFailed: number;
    queueFailed1h: number;
    repeatHours: number;
    gomdonBacklogMinutes: number;
  };
  pancake: {
    configured: boolean;
    lastPushOkAt: string | null;
    lastWebhookAt: string | null;
    lastWebhookProcessedAt: string | null;
    webhookFailed24h: number;
    webhookFailedOpen: number;
    webhookStuck: number;
    failedEvents: OpsWebhookEvent[];
    unsynced: number;
    stuck: number;
    stuckOrders: OpsStuckOrder[];
    attention: number;
    attentionOrders: OpsAttentionOrder[];
    /** Đơn chưa lên Pancake theo loại lỗi đẩy gần nhất. Tuỳ chọn: API cũ chưa trả trường này. */
    pushErrors?: { transient: number; data: number; rejected: number; config: number; configRecheck?: number; unclassified: number };
    catalog: { lastOkAt: string | null; lastErrorAt: string | null; lastError: string | null; detail: { count?: number; failed?: number } | null };
  };
  gomdon: {
    configured: boolean;
    connection: { lastOkAt: string | null; lastErrorAt: string | null; lastError: string | null; credentialsRejected: boolean } | null;
    credentialsRejected: boolean;
    lastWebhookAt: string | null;
    webhookFailed24h: number;
    webhookFailedOpen: number;
    failedEvents: OpsWebhookEvent[];
    openAlerts: number;
    alerts: OpsGomdonAlert[];
    attention: number;
    backlog: number;
    backlogOrders: OpsBacklogOrder[];
  };
  queues: { ok: true; items: OpsQueueRow[] } | { ok: false; error: string };
  /** Đơn đã giao chưa xong việc sau giao (cũ nhất trước). Tuỳ chọn: API cũ chưa trả trường này. */
  orders?: {
    deliveredEffectsPending: number;
    deliveredEffectsStale: number;
    /** `stale`: giao quá cửa sổ cron nên không tự chạy lại, phải mở đơn chạy tay. Thiếu = API cũ. */
    deliveredEffectsOrders: { id: string; code: string; deliveredAt: string | null; stale?: boolean }[];
  };
  /** Tin ZNS ghi FAILED trong 24 giờ qua. Tuỳ chọn: API cũ chưa trả trường này. */
  zns?: { failed24h: number; topError: string | null };
  /** Kênh báo động ngoài app. Tuỳ chọn: API cũ chưa trả trường này. */
  alertChannels?: { email: OpsEmailChannel; webhook?: OpsWebhookChannel };
  /** Tác vụ nền đã chạy ít nhất một lần. Tuỳ chọn: API cũ chưa trả trường này. */
  cronJobs?: OpsCronJob[];
  problems: { key: string; message: string }[];
}
export const getOpsHealth = () => apiFetch<OpsHealth>('/admin/ops/health');

/** Một dòng ở màn "Đơn ERP bị từ chối" (ChodeliPartnerOrderAdminController). Chỉ mã đơn và mã lỗi ngắn, không SĐT hay địa chỉ. */
export interface PartnerB2cFailedOrder {
  externalRef: string;
  kind: 'tao' | 'huy' | 'chua_ro';
  reason: string;
  attempts: number;
  failedAt: string | null;
}
export const getPartnerB2cFailedOrders = () => apiFetch<{ orders: PartnerB2cFailedOrder[] }>('/admin/partner-b2c/failed-orders');
export const retryPartnerB2cOrder = (code: string) =>
  apiFetch<{ ok: true }>(`/admin/partner-b2c/failed-orders/${encodeURIComponent(code)}/retry`, { method: 'POST', body: {} });
/** `kind` là loại việc của dòng đã bấm: kiểm tay lệnh tạo không dừng lệnh huỷ của cùng đơn. */
export const ackPartnerB2cOrder = ({ code, kind }: { code: string; kind: PartnerB2cFailedOrder['kind'] }) =>
  apiFetch<{ ok: true }>(`/admin/partner-b2c/failed-orders/${encodeURIComponent(code)}/ack`, { method: 'POST', body: { kind } });

/** Một dòng outbox tin đơn gửi MSS (MssOrderEventRow ở apps/api/src/modules/integrations/mss/mss-order-events.admin.ts). SĐT đã che. */
export interface MssOrderEventRow {
  eventId: string;
  orderCode: string;
  eventType: string;
  status: string;
  reason: string | null;
  attempts: number;
  phone: string | null;
  fallbackChannel: string | null;
  /** buyer | recipient (tin giao hàng không kèm giá cho số người nhận). Thiếu ở API cũ = buyer. */
  recipientRole?: string;
  createdAt: string;
  updatedAt: string;
}
export interface MssOrderEventsCard {
  enabled: boolean;
  open: boolean;
  rolloutPct: number;
  circuit: { state: 'closed' | 'open' | 'half_open'; consecutiveFailures: number; openUntil: string | null; lastFailureKind: string | null };
  waiting: number;
  awaitingResult: number;
  sent24h: number;
  failed24h: number;
  fallbackZns24h: number;
  recent: MssOrderEventRow[];
}
export const getMssOrderEvents = () => apiFetch<MssOrderEventsCard>('/admin/mss/order-events');
/** Dừng mọi tin đơn MSS còn chờ gửi; tin đã tới MSS không rút lại được. */
export const cancelPendingMssOrderEvents = () => apiFetch<{ cancelled: number }>('/admin/mss/order-events/cancel-pending', { method: 'POST' });

export type MssCatalogSkipReason = 'invalid_doc' | 'no_pancake_id' | 'unknown_product' | 'stale_version' | 'not_found' | 'apply_failed';
export type MssCatalogTrimReason =
  | 'media_rejected'
  | 'html_emptied'
  | 'string_truncated'
  | 'array_truncated'
  | 'story_rejected'
  | 'eco_fact_rejected'
  | 'unknown_category_slug';
export type MssStockSkipReason = 'unknown_variation' | 'stale' | 'too_old' | 'clock_skew';
/** `applied`: đã xử lý; `disabled`: cờ chưa có hiệu lực nên bỏ qua; `none`: lần đẩy không có phần này. */
export type MssPushPartStatus = 'applied' | 'disabled' | 'none';
/** Đếm của lần MSS đẩy gần nhất (MssPushStats ở apps/api/src/modules/integrations/mss-catalog-sync/catalog-sync.service.ts). */
export interface MssPushStats {
  syncId: string;
  sentAt: string | null;
  products: {
    status: MssPushPartStatus;
    received: number;
    applied: number;
    unchanged: number;
    skipped: Partial<Record<MssCatalogSkipReason, number>>;
    trimmed: Partial<Record<MssCatalogTrimReason, number>>;
    eco_proposed: number;
    eco_kept: number;
  };
  stock: {
    status: MssPushPartStatus;
    received: number;
    applied: number;
    invalid: number;
    skipped: Partial<Record<MssStockSkipReason, number>>;
    out_of_stock: number;
    back_in_stock: number;
    restock_waiting: number;
  };
  deferred: { bundles: number };
}
/** Thẻ "Nội dung từ MSS" (MssCatalogOpsService.card ở apps/api/src/modules/integrations/mss/catalog/mss-catalog.controller.ts). */
export interface MssCatalogOpsCard {
  /** Giá trị cờ mss.catalog_enrichment_enabled. */
  enabled: boolean;
  /** Cờ bật + đủ biến MSS + MSS công bố năng lực catalog.enrichment. */
  effective: boolean;
  lastRunAt: string | null;
  lastFinishedAt: string | null;
  lastFullAt: string | null;
  watermark: string | null;
  lastStatus: 'ok' | 'partial' | 'failed' | 'skipped' | null;
  lastTrigger: 'cron' | 'full' | 'doorbell' | 'admin' | null;
  lastError: string | null;
  lastStats: {
    kind: 'incremental' | 'full' | 'ids';
    pages: number;
    received: number;
    applied: number;
    unchanged: number;
    skipped: Partial<Record<MssCatalogSkipReason, number>>;
    trimmed: Partial<Record<MssCatalogTrimReason, number>>;
    ecoProposed?: number;
    ecoKept?: number;
  } | null;
  published: number;
  unpublished: number;
  removed: number;
  /** Mã chuông đang chờ kéo; null khi không đọc được hàng đợi. */
  pending: number | null;
  /** Cờ mss.stock_sync_enabled (nhận tồn Pancake MSS đẩy sang). Thiếu ở API cũ. */
  stockSync?: { enabled: boolean; effective: boolean };
  /** Lần MSS đẩy gần nhất; null khi chưa đẩy lần nào. Thiếu ở API cũ. */
  push?: { at: string | null; status: 'ok' | 'partial' | 'failed' | 'skipped' | null; error: string | null; stats: MssPushStats | null } | null;
}
export const getMssCatalog = () => apiFetch<MssCatalogOpsCard>('/admin/mss/catalog');
/** Xếp một lượt kéo toàn bộ nội dung MSS (202). Cờ chưa có hiệu lực thì 409 kèm lý do tiếng Việt. */
export const pullMssCatalog = () => apiFetch<{ queued: true }>('/admin/mss/catalog/pull', { method: 'POST' });
/** Gửi một email thử tới các địa chỉ nhận báo động (ADMIN, tối đa 5 lần/phút). Lỗi trả về câu tiếng Việt đã che bí mật. */
export const sendOpsTestEmail = () => apiFetch<{ ok: true; message: string }>('/admin/ops/alert-email/test', { method: 'POST' });
/** Đồng bộ danh mục Pancake ngay (không ghi đè tồn kho trừ khi `withStock`). */
export const runPancakeSync = (withStock = false) =>
  apiFetch<{ synced: number; stockOverwritten: boolean }>(`/admin/pancake/sync${withStock ? '?withStock=1' : ''}`, { method: 'POST' });
/** `updated`: sản phẩm đổi số theo đơn; `zeroed`: sản phẩm đưa về 0 vì không còn đơn; `scanned`: sản phẩm có đơn đã xét. */
export const recomputeSoldCounts = () =>
  apiFetch<{ updated: number; zeroed: number; scanned: number }>('/admin/products/recompute-sold', { method: 'POST' });
/** "Chạy lại" webhook Pancake/Gomdon lỗi hoặc kẹt — đặt lại số lần thử rồi đưa vào hàng đợi. */
export const retryOpsWebhookEvent = (source: OpsWebhookEvent['source'], id: string) =>
  apiFetch<{ ok: true; message: string }>(`/admin/ops/webhook-events/${source}/${encodeURIComponent(id)}/retry`, { method: 'POST' });
/** "Đã xử lý" — đã sửa tay đơn liên quan, sự kiện rời báo động. */
export const dismissOpsWebhookEvent = (source: OpsWebhookEvent['source'], id: string) =>
  apiFetch<{ ok: true; message: string }>(`/admin/ops/webhook-events/${source}/${encodeURIComponent(id)}/dismiss`, { method: 'POST' });

// ── Chấm công: phiên đang mở + chốt ra ca (ADMINOPS-17) ──
export interface LiveAttendance {
  id: string;
  staffId: string;
  checkinAt: string;
  lastHeartbeatAt: string;
  outOfRangeCount: number;
  isLate: boolean;
  shift: {
    id: string;
    workDate: string;
    startAt: string;
    endAt: string;
    approvedStart: string | null;
    approvedEnd: string | null;
    staff?: { id: string; fullName: string | null; phone: string | null } | null;
  };
}
export const listLiveAttendance = () => apiFetch<LiveAttendance[]>('/admin/attendance/live');
export const manualCheckout = (sessionId: string) =>
  apiFetch<{ checkedOut: boolean }>('/admin/attendance/manual-checkout', { method: 'POST', body: { sessionId } });

// ── Đổi rác lấy quà (admin) ──
const wasteQuery = (params: Record<string, string | number | boolean | undefined>): string => {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === false) continue;
    parts.push(`${k}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
};
export const getWasteOverview = () => apiFetch<WasteOverviewDTO>('/admin/waste/overview');
export const downloadWasteMonthlyCsv = (month: string) =>
  apiDownload(`/admin/waste/reports/monthly?month=${encodeURIComponent(month)}`, `doi-rac-${month}.csv`);

export const listWasteItems = () => apiFetch<AdminWasteItemDTO[]>('/admin/waste/items');
export const createWasteItem = (body: WasteItemUpsertRequest) =>
  apiFetch<AdminWasteItemDTO>('/admin/waste/items', { method: 'POST', body });
export const updateWasteItem = (id: string, body: Partial<WasteItemUpsertRequest>) =>
  apiFetch<AdminWasteItemDTO>(`/admin/waste/items/${encodeURIComponent(id)}`, { method: 'PATCH', body });
export const reorderWasteItems = (ids: string[]) =>
  apiFetch<AdminWasteItemDTO[]>('/admin/waste/items/order', { method: 'PUT', body: { ids } });

export const listWastePoints = (q: AdminWastePointQuery = {}) =>
  apiFetch<AdminWastePointDTO[]>(`/admin/waste/points${wasteQuery({ status: q.status, perkPending: q.perkPending })}`);
export const getWastePointReport = (id: string, month: string) =>
  apiFetch<WastePointMonthlyReportDTO>(`/admin/waste/points/${encodeURIComponent(id)}/report${wasteQuery({ month })}`);
export const createWastePoint = (body: WastePointUpsertRequest) =>
  apiFetch<AdminWastePointDTO>('/admin/waste/points', { method: 'POST', body });
export const updateWastePoint = (id: string, body: Partial<WastePointUpsertRequest>) =>
  apiFetch<AdminWastePointDTO>(`/admin/waste/points/${encodeURIComponent(id)}`, { method: 'PATCH', body });
export const reorderWastePoints = (ids: string[]) =>
  apiFetch<AdminWastePointDTO[]>('/admin/waste/points/order', { method: 'PUT', body: { ids } });
export const addWastePointStaff = (pointId: string, body: WastePointStaffAddRequest) =>
  apiFetch<AdminWastePointDTO>(`/admin/waste/points/${encodeURIComponent(pointId)}/staff`, { method: 'POST', body });
export const removeWastePointStaff = (pointId: string, userId: string) =>
  apiFetch<AdminWastePointDTO>(
    `/admin/waste/points/${encodeURIComponent(pointId)}/staff/${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
  );
export const approveWastePerk = (pointId: string, expectedPendingText: string) =>
  apiFetch<AdminWastePointDTO>(`/admin/waste/points/${encodeURIComponent(pointId)}/perk/approve`, {
    method: 'POST',
    body: { expectedPendingText } satisfies WastePerkReviewRequest,
  });
export const rejectWastePerk = (pointId: string, expectedPendingText: string) =>
  apiFetch<AdminWastePointDTO>(`/admin/waste/points/${encodeURIComponent(pointId)}/perk/reject`, {
    method: 'POST',
    body: { expectedPendingText } satisfies WastePerkReviewRequest,
  });
export const clearWastePerk = (pointId: string) =>
  apiFetch<AdminWastePointDTO>(`/admin/waste/points/${encodeURIComponent(pointId)}/perk/clear`, { method: 'POST' });

export const listWasteRequests = (q: AdminWasteRequestQuery = {}) =>
  apiFetch<{ rows: AdminWasteRequestRowDTO[]; nextCursor: string | null }>(
    `/admin/waste/requests${wasteQuery({
      method: q.method, status: q.status, filter: q.filter, userId: q.userId, pointId: q.pointId,
      cursor: q.cursor, limit: q.limit,
    })}`,
  );
export const lookupWasteRequests = (code: string) =>
  apiFetch<AdminWasteRequestRowDTO[]>(`/admin/waste/requests/lookup${wasteQuery({ code })}`);
export const getWasteRequest = (id: string) =>
  apiFetch<WasteRequestAdminDetailDTO>(`/admin/waste/requests/${encodeURIComponent(id)}`);
export const receiveWasteRequest = (id: string, body: WasteReceiveRequest) =>
  apiFetch<WasteReceiveResultDTO>(`/admin/waste/requests/${encodeURIComponent(id)}/receive`, { method: 'POST', body });
export const confirmWasteRequest = (id: string, body: WasteConfirmRequest) =>
  apiFetch<WasteConfirmResultDTO>(`/admin/waste/requests/${encodeURIComponent(id)}/confirm`, { method: 'POST', body });
export const rejectWasteRequest = (id: string, body: WasteRejectRequest) =>
  apiFetch<WasteRejectResultDTO>(`/admin/waste/requests/${encodeURIComponent(id)}/reject`, { method: 'POST', body });
export const reverseWasteRequest = (id: string, body: WasteReverseRequest) =>
  apiFetch<WasteReverseResultDTO>(`/admin/waste/requests/${encodeURIComponent(id)}/reverse`, { method: 'POST', body });
export const setWasteRequestCost = (id: string, body: WasteCostRequest) =>
  apiFetch<WasteRequestAdminDetailDTO>(`/admin/waste/requests/${encodeURIComponent(id)}/cost`, { method: 'PATCH', body });
export const closeLostWasteRequest = (id: string, body: WasteCloseLostRequest) =>
  apiFetch<WasteRequestAdminDetailDTO>(`/admin/waste/requests/${encodeURIComponent(id)}/close-lost`, { method: 'POST', body });
export const reopenWasteRequest = (id: string, body: WasteReopenRequest) =>
  apiFetch<WasteRequestAdminDetailDTO>(`/admin/waste/requests/${encodeURIComponent(id)}/reopen`, { method: 'POST', body });
export const confirmWasteFeeBankPaid = (id: string, body: import('@tubutree/shared-types').WasteFeeBankConfirmRequest) =>
  apiFetch<import('@tubutree/shared-types').WasteFeeBankConfirmResultDTO>(
    `/admin/waste/requests/${encodeURIComponent(id)}/confirm-fee-paid`,
    { method: 'POST', body },
  );

export const listWasteUnmatched = (status?: WasteUnmatchedStatus) =>
  apiFetch<WasteUnmatchedDTO[]>(`/admin/waste/unmatched${wasteQuery({ status })}`);
export const createWasteUnmatched = (body: WasteUnmatchedCreateRequest) =>
  apiFetch<WasteUnmatchedDTO>('/admin/waste/unmatched', { method: 'POST', body });
export const resolveWasteUnmatched = (id: string, body: WasteUnmatchedResolveRequest) =>
  apiFetch<WasteUnmatchedDTO>(`/admin/waste/unmatched/${encodeURIComponent(id)}/resolve`, { method: 'POST', body });

export const getWasteUserFlags = (userId: string) =>
  apiFetch<WasteUserFlagsDTO>(`/admin/waste/users/${encodeURIComponent(userId)}/flags`);
export const setWasteUserFlags = (userId: string, body: WasteUserFlagsUpdateRequest) =>
  apiFetch<WasteUserFlagsDTO>(`/admin/waste/users/${encodeURIComponent(userId)}/flags`, { method: 'PUT', body });

export const listWasteGifts = () => apiFetch<AdminWasteGiftDTO[]>('/admin/waste/gifts');
export const createWasteGift = (body: WasteGiftUpsertRequest) =>
  apiFetch<AdminWasteGiftDTO>('/admin/waste/gifts', { method: 'POST', body });
export const updateWasteGift = (id: string, body: Partial<WasteGiftUpsertRequest>) =>
  apiFetch<AdminWasteGiftDTO>(`/admin/waste/gifts/${encodeURIComponent(id)}`, { method: 'PATCH', body });
export const reorderWasteGifts = (ids: string[]) =>
  apiFetch<AdminWasteGiftDTO[]>('/admin/waste/gifts/order', { method: 'PUT', body: { ids } });
export const listGiftRedemptions = (q: GiftRedemptionsQuery = {}) =>
  apiFetch<AdminGiftRedemptionRowDTO[]>(`/admin/waste/gift-redemptions${wasteQuery({ status: q.status, overdue: q.overdue })}`);
export const fulfilGiftRedemption = (id: string, code: string) =>
  apiFetch<GiftRedemptionDTO>(`/admin/waste/gift-redemptions/${encodeURIComponent(id)}/fulfil`, { method: 'POST', body: { code } });
export const cancelGiftRedemption = (id: string, body: WasteGiftCancelRequest) =>
  apiFetch<GiftRedemptionDTO>(`/admin/waste/gift-redemptions/${encodeURIComponent(id)}/cancel`, { method: 'POST', body });

// ── Chi tiết người dùng (ADMINOPS-11) + nhóm việc nhân viên (ADMINOPS-10) ──
export interface AdminUserEvent {
  id: string;
  kind:
    | 'ROLE'
    | 'STAFF_PERMISSIONS'
    | 'BLOCK'
    | 'UNBLOCK'
    | 'STOREFRONT_PARTNER'
    | 'WALLET_FORFEIT'
    | 'COMMISSION_FORFEIT'
    | 'AFFILIATE_REVOKE'
    | 'SESSIONS_REVOKED'
    | 'ZALO_LINKED'
    | 'ZALO_LINK_CONFLICT'
    | 'ACCOUNT_MERGED'
    | 'POINTS_TRANSFER_LOSS'
    | 'PHONE_LINKED'
    | 'PHONE_LINK_CONFLICT'
    | 'PHONE_UNLINKED';
  fromValue: string | null;
  toValue: string | null;
  reason: string | null;
  actorId: string | null;
  actorName: string | null;
  createdAt: string;
}
export interface AdminUserDetail {
  /** Hoa hồng đã duyệt chưa chuyển Ví của người bị thu hồi quyền CTV; null khi không có dấu hoặc không còn khoản nào. */
  forfeitableCommission?: { count: number; amount: number } | null;
  user: {
    id: string;
    fullName: string | null;
    phone: string | null;
    /** SĐT khách vãng lai ghi trên đơn mới nhất (chưa OTP), chỉ có khi `phone` trống; máy chủ đã che theo quyền người xem. */
    guestPhone?: string | null;
    email: string | null;
    role: string;
    staffPermissions: StaffPermission[];
    referralCode: string | null;
    pointsBalance: number;
    pointsConvertedBalance: number;
    /** Điểm tích từ đơn sàn (W42), chỉ dùng khi mua hàng. API cũ chưa trả. */
    pointsMarketplaceBalance?: number;
    walletBalance: number;
    isBlocked: boolean;
    blockedAt: string | null;
    blockedReason: string | null;
    affiliateRevokedAt: string | null;
    createdAt: string;
    tier: { name: string } | null;
    /** false: chính admin đang xem, khách tạm hoặc dòng khách đã gộp (không có phiên để cắt). Thiếu = bản API cũ, coi như cắt được. */
    sessionsRevocable?: boolean;
  };
  orders: {
    items: { id: string; code: string; status: string; paymentMethod: string; paymentStatus: string; total: number; createdAt: string; fulfiller: string }[];
    total: number;
  };
  wallet: { id: string; delta: number; balanceAfter: number; type: string; refType: string | null; refId: string | null; reason: string | null; createdAt: string }[];
  points: { id: string; delta: number; reason: string; refType: string | null; refId: string | null; lot: string | null; expiresAt: string | null; createdAt: string }[];
  roleHistory: AdminUserEvent[];
  blockHistory: AdminUserEvent[];
  partnerHistory?: AdminUserEvent[];
  /** Chỉ ADMIN nhận được: 20 lần xuất CSV gần nhất của người này. */
  recentExports?: { id: string; route: string; filters: Record<string, unknown>; rowCount: number; createdAt: string }[] | null;
  grants: { id: string; role: string; grantedBy: string; grantedByName: string | null; note: string | null; revokedAt: string | null; expiresAt: string | null; createdAt: string }[];
}
export const getUserDetail = (id: string) => apiFetch<AdminUserDetail>(`/admin/users/${encodeURIComponent(id)}/detail`);
export const forfeitUserCommissions = (id: string, reason: string) =>
  apiFetch<{ cancelled: number; amount: number }>(`/admin/users/${encodeURIComponent(id)}/forfeit-commissions`, { method: 'POST', body: { reason } });
/** Cấp quyền theo SĐT kèm lý do (bắt buộc ở máy chủ). Hàm dùng chung của app-core chưa có chỗ truyền lý do nên web gọi thẳng. */
export const grantStaffRole = (phone: string, role: 'STAFF' | 'ADMIN', reason: string, permissions?: string[]) =>
  apiFetch<{ granted: 'STAFF' | 'ADMIN'; applied: boolean; permissionsChanged?: boolean }>('/admin/staff/grant', {
    method: 'POST',
    body: { phone, role, reason, ...(permissions ? { permissions } : {}) },
  });
export const revokeStaffRole = (phone: string, reason: string) =>
  apiFetch<{ revoked: number; downgraded: boolean; storeBlocked?: boolean }>('/admin/staff/revoke', { method: 'POST', body: { phone, reason } });
export const setStaffPermissions = (id: string, permissions: StaffPermission[], reason: string) =>
  apiFetch<{ id: string; staffPermissions: StaffPermission[]; changed: boolean }>(`/admin/users/${encodeURIComponent(id)}/staff-permissions`, {
    method: 'PUT',
    body: { permissions, reason },
  });

// ── Gộp tài khoản Email vào tài khoản Zalo (ca ZALO_LINK_CONFLICT) ──
export interface AccountMergeSide {
  id: string;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  login: 'EMAIL' | 'ZALO' | 'OTHER';
  role: string;
  ctvRevoked: boolean;
  isBlocked: boolean;
  deleted: boolean;
  mergedIntoId: string | null;
  createdAt: string;
  orders: { count: number; lastAt: string | null };
  points: { standard: number; converted: number; marketplace: number; activeLots: number; nextExpiry: string | null };
  walletBalance: number;
  vouchers: { usable: number; total: number };
  addresses: number;
  ctv: { commissions: number; commissionPending: number; affiliateLinks: number; storefront: boolean };
}
export interface ZaloConflictCase {
  sourceId: string;
  targetId: string;
  firstAt: string;
  lastAt: string;
  attempts: number;
  source: AccountMergeSide;
  target: AccountMergeSide;
}
export interface AccountMergeBalances {
  pointsBalance: number;
  pointsConvertedBalance: number;
  pointsMarketplaceBalance: number;
  walletBalance: number;
  cashbackPending: number;
}
export interface AccountMergeTableDiff {
  table: string;
  label: string;
  /** Dòng của tài khoản Email nay thuộc tài khoản Zalo. */
  moved: string[];
  /** Dòng của tài khoản Email được cộng vào dòng có sẵn của Zalo rồi xoá. */
  folded: string[];
  /** Dòng ở lại tài khoản Email; `stayedChanged` là phần bị đổi tại chỗ (vd phiên bị thu hồi). */
  stayed: string[];
  stayedChanged: string[];
  /** Dòng có sẵn của tài khoản Zalo bị sửa (cộng dồn số lượng) hoặc bị thay. */
  targetChanged: string[];
  targetRemoved: string[];
  /** Dòng mới (sổ Ví MERGE_OUT/MERGE_IN). */
  created: string[];
  inPlan: boolean;
}
export interface AccountMergePreview {
  status: 'READY' | 'BLOCKED' | 'ALREADY_MERGED';
  sourceId: string;
  targetId: string;
  blockers: { code: string; message: string }[];
  planHash: string | null;
  tables: AccountMergeTableDiff[];
  /** Dòng ở lại tài khoản Email; `count` null = không đếm (bảng nhật ký). */
  kept: { table: string; label: string; count: number | null }[];
  balances: { before: { source: AccountMergeBalances; target: AccountMergeBalances }; after: { source: AccountMergeBalances; target: AccountMergeBalances } } | null;
  /** Trường hồ sơ của tài khoản Zalo được điền từ tài khoản Email: fullName | avatarUrl | email | dob | phone. */
  profileFilled: string[];
  /** Trường của tài khoản Email bị bỏ mà không sang tài khoản Zalo (Zalo đã có giá trị riêng): phone. */
  sourceCleared: string[];
  /** Mã tích điểm đơn sàn bị bớt điểm vì tổng hai tài khoản vượt trần tháng. Optional: API cũ chưa trả. */
  scanPointsCut?: { claims: number; points: number };
}
export interface AccountMergeResult {
  status: 'MERGED' | 'ALREADY_MERGED';
  sourceId: string;
  targetId: string;
  planHash: string | null;
  moved: number;
}
export const listAccountMergeCases = () => apiFetch<ZaloConflictCase[]>('/admin/account-merge/cases');
export const previewAccountMerge = (sourceId: string, targetId: string) =>
  apiFetch<AccountMergePreview>('/admin/account-merge/preview', { method: 'POST', body: { sourceId, targetId } });
export const mergeAccounts = (body: { sourceId: string; targetId: string; planHash: string; confirm: string }) =>
  apiFetch<AccountMergeResult>('/admin/account-merge/merge', { method: 'POST', body });

export interface AdminMission {
  id: string;
  code: string;
  title: string;
  description: string;
  rewardPoints: number;
  goal: number;
  isRepeatable: boolean;
  kind: MissionKind | null;
  disabled: boolean;
  claimedCount: number;
}
export type MissionKind = 'CHECKIN_STREAK' | 'ORDER_COUNT' | 'REVIEW_COUNT' | 'INVITE_COUNT';
/** Nhãn và trần mục tiêu theo loại; khớp common/mission-kinds.ts của API (máy chủ vẫn kiểm lại). */
export const MISSION_KIND_OPTIONS: { kind: MissionKind; label: string; unit: string; goalMax: number }[] = [
  { kind: 'CHECKIN_STREAK', label: 'Điểm danh liên tiếp', unit: 'ngày', goalMax: 365 },
  { kind: 'ORDER_COUNT', label: 'Mua đơn hàng (đã giao, hết hạn đổi trả)', unit: 'đơn', goalMax: 100 },
  { kind: 'REVIEW_COUNT', label: 'Đánh giá sản phẩm có ảnh', unit: 'sản phẩm', goalMax: 100 },
  { kind: 'INVITE_COUNT', label: 'Mời bạn mua hàng thành công', unit: 'người', goalMax: 100 },
];
export const listAdminMissions = () => apiFetch<AdminMission[]>('/admin/engagement/missions');
export const updateAdminMission = (id: string, body: { title?: string; description?: string; rewardPoints?: number; disabled?: boolean }) =>
  apiFetch<AdminMission>(`/admin/engagement/missions/${encodeURIComponent(id)}`, { method: 'PATCH', body });
export const createAdminMission = (body: { title: string; description: string; kind: MissionKind; goal: number; rewardPoints: number }) =>
  apiFetch<AdminMission>('/admin/engagement/missions', { method: 'POST', body });

export interface AdminQuiz {
  id: string;
  question: string;
  options: string[];
  /** Vị trí (từ 0) của đáp án đúng trong `options`. */
  correct: number;
  category: string;
  difficulty: number;
  explanation: string | null;
  waterReward: number;
}
export interface AdminQuizInput {
  question: string;
  options: string[];
  correct: number;
  category: string;
  difficulty: number;
  explanation: string;
}
/** Độ khó và nước thưởng đi kèm; khớp QUIZ_WATER_BY_DIFFICULTY của API (máy chủ tự tính, client chỉ hiển thị). */
export const QUIZ_DIFFICULTY_OPTIONS: { value: number; label: string; water: number }[] = [
  { value: 1, label: 'Dễ', water: 8 },
  { value: 2, label: 'Vừa', water: 10 },
  { value: 3, label: 'Khó', water: 12 },
];
export const QUIZ_CATEGORY_KEYS = ['cay', 'nuoc', 'dat', 'khong_khi', 'dong_vat', 'tai_che', 'nang_luong', 'nature'] as const;
export const ADMIN_QUIZ_PAGE_SIZE = 20;
export const listAdminQuizzes = async (page: number, limit = ADMIN_QUIZ_PAGE_SIZE) =>
  asPage(await apiFetch<AdminQuiz[] | Page<AdminQuiz>>(`/admin/engagement/quiz?page=${page}&limit=${limit}`), page, limit);
export const createAdminQuiz = (body: AdminQuizInput) => apiFetch<AdminQuiz>('/admin/engagement/quiz', { method: 'POST', body });
export const updateAdminQuiz = (id: string, body: Partial<AdminQuizInput>) =>
  apiFetch<AdminQuiz>(`/admin/engagement/quiz/${encodeURIComponent(id)}`, { method: 'PATCH', body });

export interface AdminSeason {
  id: string;
  name: string;
  theme: string | null;
  region: string | null;
  startAt: string;
  endAt: string;
  status: 'UPCOMING' | 'ACTIVE' | 'ENDED';
}
export interface AdminSeasonInput {
  name: string;
  theme?: string | null;
  region?: string | null;
  startAt: string;
  endAt: string;
}
export const listAdminSeasons = () => apiFetch<AdminSeason[]>('/admin/engagement/seasons');
export const createAdminSeason = (body: AdminSeasonInput) => apiFetch<AdminSeason>('/admin/engagement/seasons', { method: 'POST', body });
export const updateAdminSeason = (id: string, body: Partial<AdminSeasonInput>) =>
  apiFetch<AdminSeason>(`/admin/engagement/seasons/${encodeURIComponent(id)}`, { method: 'PATCH', body });
export const deleteAdminSeason = (id: string) =>
  apiFetch<{ deleted: true }>(`/admin/engagement/seasons/${encodeURIComponent(id)}`, { method: 'DELETE' });

export interface DealerPriceChange {
  id: string;
  variationId: string;
  sku: string;
  tierId: string;
  oldPrice: number | null;
  newPrice: number;
  changedBy: string;
  createdAt: string;
  productName: string | null;
  variationName: string | null;
  tierName: string | null;
  changedByName: string | null;
}
export const listDealerPriceHistory = (sku: string | undefined, page = 1, limit = 30) =>
  apiFetch<Page<DealerPriceChange>>(
    `/admin/dealer-prices/history?page=${page}&limit=${limit}${sku ? `&sku=${encodeURIComponent(sku)}` : ''}`,
  );

export type ExternalOrderSource = 'MARKETPLACE' | 'CHAT' | 'UNKNOWN';
export type ExternalOrderStatus = 'OPEN' | 'DELIVERED' | 'RETURNING' | 'RETURNED' | 'CANCELLED' | 'PARTIAL_RETURN' | 'DELETED';

/** Đơn Pancake ngoài app (đơn sàn, chat, điện thoại). SĐT đã che ở API. */
export interface ExternalOrder {
  id: string;
  pancakeOrderId: string;
  source: ExternalOrderSource;
  channel: string | null;
  sourceKey: string;
  trackingCode: string | null;
  trackingCodes: string[];
  marketplaceOrderSn: string | null;
  phone: string | null;
  goodsValue: number | null;
  pancakeStatus: number | null;
  status: ExternalOrderStatus;
  pancakeInsertedAt?: string | null;
  pancakeUpdatedAt: string | null;
  deliveredAt: string | null;
  firstSeenAt: string;
  /** Chỉ có ở màn chi tiết và chỉ khi người xem là ADMIN. */
  lastPayload?: unknown;
}

export interface ExternalOrderSourceRow {
  sourceKey: string;
  orderSources: string;
  account: string;
  marketplaceId: string;
  total: number;
  bySource: Partial<Record<ExternalOrderSource, number>>;
  lastSeenAt: string | null;
  currentKind: ExternalOrderSource | 'APP';
  currentChannel: string | null;
}

/** Đơn sàn đứng yên: `OPEN` = chưa giao xong quá lâu, `RETURNING` = đang hoàn mà không cập nhật. */
export type ExternalStalledKind = 'OPEN' | 'RETURNING';

export interface ExternalShopStall {
  sourceKey: string;
  label: string;
  lastOrderAt: string | null;
  /** Số ngày không có đơn mới; null khi gian không im bất thường. */
  silentDays: number | null;
  open: number;
  returning: number;
}

/** Chỉ gồm gian có việc cần xem. */
export interface ExternalStalls {
  openDays: number;
  returningDays: number;
  open: number;
  returning: number;
  shops: ExternalShopStall[];
}

export const listExternalOrders = (
  f: { q?: string; source?: ExternalOrderSource; status?: ExternalOrderStatus; sourceKey?: string; stalled?: ExternalStalledKind },
  page = 1,
  limit = 20,
) => {
  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (f.q) qs.set('q', f.q);
  if (f.source) qs.set('source', f.source);
  if (f.status) qs.set('status', f.status);
  if (f.sourceKey) qs.set('sourceKey', f.sourceKey);
  if (f.stalled) qs.set('stalled', f.stalled);
  return apiFetch<Page<ExternalOrder>>(`/admin/external-orders?${qs.toString()}`);
};
export const listExternalStalls = () => apiFetch<ExternalStalls>('/admin/external-orders/stalls');
export const getExternalOrder = (id: string) => apiFetch<ExternalOrder>(`/admin/external-orders/${encodeURIComponent(id)}`);
export const listExternalOrderSources = () =>
  apiFetch<{ sources: ExternalOrderSourceRow[]; truncated: boolean }>('/admin/external-orders/sources');

// ── Tích điểm đơn sàn bằng mã vận đơn (B6 bước 2) ──
export type {
  AdminAttachAttemptResponse,
  AdminExternalClaimAttentionFilter,
  AdminExternalClaimContest,
  AdminExternalClaimDetail,
  AdminExternalClaimEvent,
  AdminExternalClaimRow,
  AdminExternalAttemptRow,
  AdminExternalPhotoClaimRow,
  AdminExternalPhotoClaimListResponse,
  AdminExternalPhotoClaimPhotosResponse,
  ExternalPhotoClaimState,
  ExternalPhotoVoidCode,
  AdminRecipientNameMatch,
  AdminReverseClaimResponse,
  AdminTransferClaimResponse,
  ExternalClaimDailyFunnel,
  ExternalClaimFunnel,
  ExternalClaimFunnelPeriod,
  ExternalClaimState,
  ExternalPointsReadiness,
  ExternalPointsReadinessCheck,
} from '@tubutree/shared-types';

// ── Tặng thiện chí (chỉ ADMIN, w51-01) ──
export const listGoodwillCredits = (userId: string) => apiFetch<GoodwillCreditList>(`/admin/users/${encodeURIComponent(userId)}/goodwill-credits`);
/** Idempotency-Key giữ nguyên qua các lần bấm lại của cùng một lần tặng: máy chủ trả kết quả cũ (`replayed`) thay vì ghi sổ lần hai. */
export const grantGoodwillCredit = (userId: string, body: { kind: GoodwillKind; amount: number; reason: string; orderCode?: string }, idempotencyKey: string) =>
  apiFetch<GoodwillCreditResult>(`/admin/users/${encodeURIComponent(userId)}/goodwill-credits`, {
    method: 'POST',
    body: { kind: body.kind, amount: body.amount, reason: body.reason, ...(body.orderCode ? { orderCode: body.orderCode } : {}) },
    headers: { 'Idempotency-Key': idempotencyKey },
  });

export const listExternalClaims = (f: { state?: ExternalClaimState; q?: string; attention?: AdminExternalClaimAttentionFilter }, page = 1, limit = 20) => {
  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (f.state) qs.set('state', f.state);
  if (f.q) qs.set('q', f.q);
  if (f.attention) qs.set('attention', f.attention);
  return apiFetch<AdminExternalClaimListResponse>(`/admin/external-claims?${qs.toString()}`);
};
export const getExternalClaim = (id: string) => apiFetch<AdminExternalClaimDetail>(`/admin/external-claims/${encodeURIComponent(id)}`);
export const listExternalClaimAttempts = (page = 1, limit = 20) =>
  apiFetch<AdminExternalAttemptListResponse>(`/admin/external-claims/attempts?page=${page}&limit=${limit}`);
export const approveExternalClaim = (id: string, note?: string) =>
  apiFetch<{ id: string; state: 'PENDING' }>(`/admin/external-claims/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    ...(note ? { body: { note } } : {}),
  });
export const voidExternalClaim = (id: string, reason: string, reopen: boolean, noticeReason?: import('@tubutree/shared-types').VoidNoticeReasonKey) =>
  apiFetch<{ id: string; state: 'VOIDED' }>(`/admin/external-claims/${encodeURIComponent(id)}/${reopen ? 'void-and-reopen' : 'void'}`, {
    method: 'POST',
    body: { reason, ...(noticeReason ? { noticeReason } : {}) },
  });
export const reverseExternalClaim = (id: string, reason: string) =>
  apiFetch<AdminReverseClaimResponse>(`/admin/external-claims/${encodeURIComponent(id)}/reverse`, { method: 'POST', body: { reason } });
export const attachExternalClaimAttempt = (id: string, pancakeOrderId: string, note?: string) =>
  apiFetch<AdminAttachAttemptResponse>(`/admin/external-claims/attempts/${encodeURIComponent(id)}/attach`, {
    method: 'POST',
    body: { pancakeOrderId, note },
  });
export const keepExternalClaimPoints = (id: string, note: string) =>
  apiFetch<{ id: string }>(`/admin/external-claims/${encodeURIComponent(id)}/keep-points`, { method: 'POST', body: { note } });
export const rejectExternalClaimAttempt = (id: string, note?: string) =>
  apiFetch(`/admin/external-claims/attempts/${encodeURIComponent(id)}/reject`, { method: 'POST', body: { note } });
/** R52: chuyển claim đang tranh chấp sang người nhận đúng (lượt tranh chấp `attemptId`). Claim đã cộng thì chỉ ADMIN. */
export const transferExternalClaim = (id: string, attemptId: string, opts: { confirmLoss?: boolean } = {}) =>
  apiFetch<AdminTransferClaimResponse>(`/admin/external-claims/${encodeURIComponent(id)}/transfer`, {
    method: 'POST',
    body: { attemptId, ...(opts.confirmLoss ? { confirmLoss: true } : {}) },
  });
/** R52: bỏ qua một lượt tranh chấp (không phải người nhận đúng). */
export const dismissExternalClaimContest = (attemptId: string) =>
  apiFetch<{ id: string }>(`/admin/external-claims/attempts/${encodeURIComponent(attemptId)}/dismiss-contest`, { method: 'POST' });
/** Phễu đơn sàn → điểm → mua lại trên app (W43). API giữ 60 giây cho mỗi kỳ. */
/** Thẻ "Sẵn sàng triển khai tích điểm sàn": cờ, tỉ lệ, đơn sàn đã đồng bộ, hàng chờ duyệt. */
export const getExternalPointsReadiness = () => apiFetch<ExternalPointsReadiness>('/admin/external-claims/readiness');
/** R52: yêu cầu tích điểm bằng ảnh đơn (sàn chưa nối Pancake). */
export const listExternalPhotoClaims = (state: ExternalPhotoClaimState | undefined, page = 1, limit = 20) =>
  apiFetch<AdminExternalPhotoClaimListResponse>(`/admin/external-photo-claims?page=${page}&limit=${limit}${state ? `&state=${state}` : ''}`);
/** R61 E3: ảnh của một yêu cầu (danh sách chỉ trả số ảnh). */
export const getExternalPhotoClaimPhotos = (id: string) =>
  apiFetch<AdminExternalPhotoClaimPhotosResponse>(`/admin/external-photo-claims/${encodeURIComponent(id)}/photos`);
export const approveExternalPhotoClaim = (id: string, body: ApproveExternalPhotoClaimBody) =>
  apiFetch<ApproveExternalPhotoClaimResponse>(`/admin/external-photo-claims/${encodeURIComponent(id)}/approve`, { method: 'POST', body });
export const rejectExternalPhotoClaim = (id: string, voidCode: ExternalPhotoVoidCode, staffNote?: string) =>
  apiFetch<{ id: string; state: 'VOIDED' }>(`/admin/external-photo-claims/${encodeURIComponent(id)}/reject`, { method: 'POST', body: { voidCode, ...(staffNote ? { staffNote } : {}) } });
export const getExternalClaimDailyFunnel = () => apiFetch<ExternalClaimDailyFunnel>('/admin/external-claims/funnel-daily');
export const getExternalClaimFunnel = (period: ExternalClaimFunnelPeriod) =>
  apiFetch<ExternalClaimFunnel>(`/admin/external-claims/funnel?period=${encodeURIComponent(period)}`);

export interface FoodSyncReport {
  mode: 'dry-run' | 'apply';
  written: { created: number; updated: number; deactivated: number };
  planned: { create: number; update: number; deactivate: number; reject: number; nameChangePending: number; missingImage: number; heldInactive: number };
  haltedReason: string | null;
  create: string[];
  update: string[];
  deactivate: string[];
  reject: { id: string | null; reason: string }[];
}
export const runFoodSync = (apply: boolean) => apiFetch<FoodSyncReport>('/admin/food-sync/run', { method: 'POST', body: { apply } });

export type PartnerSyncSource = 'chodeli' | 'lveb';
export interface PartnerSyncReport {
  source: PartnerSyncSource;
  mode: 'dry-run' | 'apply';
  /** `short`: lượt dừng phần giá vì nguồn hụt so với lượt trước; lượt cũ không có. */
  feed: {
    items: number;
    complete: boolean;
    priced?: number;
    short?: { now: number; before: number } | null;
    /** Tối đa 10 trang nguồn đọc lỗi, trang làm nguồn chưa trọn đứng trước; `errorCount` là tổng số. Lượt không lỗi hoặc lượt cũ không có. */
    errors?: { url: string; reason: string }[];
    errorCount?: number;
  };
  planned: {
    create: number;
    price: number;
    stockUp: number;
    stockOut: number;
    hide: number;
    unhide: number;
    adopt: number;
    reject: number;
    keptOff: number;
    newOutOfStock: number;
    hideBlocked: number;
    createBlocked: number;
    priceBlocked: number;
    /** Món đang bán không có giá ở nguồn; lượt cũ không có. */
    missing?: number;
    /** Món phải bỏ giá khuyến mãi vì không còn thấp hơn giá niêm yết; lượt cũ không có. */
    clearSale?: number;
    /** Gỡ ảnh ERP không còn gửi, thêm ảnh ERP cho món đang trống, và số món chờ người đồng ý gỡ; lượt cũ không có. */
    photoClear?: number;
    photoFill?: number;
    photoBlocked?: number;
  };
  /** Lượt chỉ khớp giá: không ẩn, không thêm món, không đổi tồn. */
  priceOnly?: boolean;
  written: { create: number; price: number; stock: number; hide: number; unhide: number; adopt: number; conflict: number; clearSale?: number; photo?: number };
  halted: ('EMPTY_FEED' | 'SOURCE_SHORT' | 'FEED_INCOMPLETE' | 'TOO_MANY_HIDES' | 'TOO_MANY_CREATES' | 'TOO_MANY_PRICES')[];
  /** `photo`: tên mọi món chờ đồng ý gỡ ảnh. */
  samples: { create: string[]; price: { sku: string; from: number; to: number }[]; hide: string[]; reject: { ref: string; reason: string }[]; photo?: string[] };
}
export interface PartnerSyncRun {
  id: string;
  mode: 'dry-run' | 'apply';
  trigger: 'cron' | 'admin';
  status: 'RUNNING' | 'DONE' | 'FAILED';
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  report: PartnerSyncReport | null;
}
export interface PartnerSyncOverview {
  enabled: boolean;
  priceOnly?: boolean;
  /** `missingEnv`: tên biến môi trường máy chủ còn thiếu để đọc nguồn. */
  sources: { source: PartnerSyncSource; missingEnv?: string[]; latest: PartnerSyncRun | null; lastApply: PartnerSyncRun | null }[];
  /** Lượt hỏi theo `runId` (lượt thẻ đang chờ); null khi không hỏi hoặc không có. */
  run?: PartnerSyncRun | null;
}
export const getPartnerSync = (runId?: string) => apiFetch<PartnerSyncOverview>(runId ? `/admin/partner-sync?runId=${encodeURIComponent(runId)}` : '/admin/partner-sync');
export const runPartnerSync = (source: PartnerSyncSource, body: { apply: boolean; confirmRunId?: string; clearPhotos?: boolean }) =>
  apiFetch<{ runId: string }>(`/admin/partner-sync/${source}/run`, { method: 'POST', body });

export interface WinbackPreview {
  enabled: boolean;
  cap: number | null;
  eligible: number;
  blockedByCap: boolean;
  days: number;
  amount: number;
}
/** Thẻ "Lần chạy tới" của win-back: chỉ đếm số khách đủ điều kiện, không có dữ liệu khách. */
export const getWinbackPreview = () => apiFetch<WinbackPreview>('/admin/winback-preview');
