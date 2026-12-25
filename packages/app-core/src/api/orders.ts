import { parseGiftNote, type CodSwitchResultDTO, type OrderDTO, type OrderItemDTO, type ParcelDelivery } from '@tubutree/shared-types';
import type { CancelReasonBody } from '../cancel-reasons';
import type { HttpClient } from '../http';
import type { PageResponse } from './catalog';
import type { CartSummary } from './cart';
import { withRepurchaseKey } from './cart-add-key';
import type { SplitOrderDTO } from './checkout';

export type ReturnReasonCode = 'DEFECTIVE' | 'WRONG_ITEM' | 'DAMAGED' | 'EXPIRED' | 'OTHER';

export interface RefundBankInput {
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export interface MyRefund {
  id: string;
  orderId: string;
  orderCode: string;
  kind: 'END_CUSTOMER' | 'CANCEL' | 'RETURN' | 'LATE_PAYMENT' | 'OVERPAYMENT';
  /** Khoản trả hàng: id yêu cầu trả. API cũ chưa trả. */
  refKey?: string;
  amount: number;
  method: 'WALLET' | 'MANUAL_TRANSFER';
  /** PROCESSING: Tubu đã bắt đầu chuyển khoản — nơi nhận đã chốt. */
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED';
  bankName: string | null;
  bankAccountNo: string | null;
  bankAccountName: string | null;
  bankRef: string | null;
  completedAt: string | null;
  createdAt: string;
  canChooseDestination: boolean;
}

/** Một dòng trạng thái khoản hoàn cho khách: đang ở đâu, cần làm gì. */

/** Ảnh/tồn kho từng dòng do API join theo variationId (dự án 4a). Optional: API cũ không trả. */
export interface OrderItemMedia {
  thumbnail?: string | null;
  stock?: number;
  available?: boolean;
  /** Trang sản phẩm còn mở công khai; false thì không dẫn tới trang sản phẩm hay mời đánh giá (API cũ không trả: coi như còn). */
  productPublic?: boolean;
  /** Ngừng bán (biến thể tắt hay bị xoá, sản phẩm gỡ), khác hết hàng tạm thời. API cũ không trả: xem `isDiscontinuedItem`. */
  discontinued?: boolean;
  currentPrice?: number | null;
  /** Biến thể đang có Giờ vàng. API cũ chỉ có cờ này nên không so giá với đơn trước; API mới có `flashPrice`. API cũ không trả. */
  flashActive?: boolean;
  /** Dòng này mua giá Giờ vàng. */
  flashSaleItemId?: string | null;
  /** Giá Giờ vàng giỏ sẽ tính khi số lượng không vượt `flashAllowance`; null = không có suất mở. API cũ không trả (xem `reorderPricing`). */
  flashPrice?: number | null;
  /** Số suất Giờ vàng khách còn mua được (0 = hết, giỏ tính giá thường). */
  flashAllowance?: number | null;
}
export type OrderItemView = OrderItemDTO & OrderItemMedia;

/** Slug để mở trang sản phẩm từ một dòng đơn; null khi dòng không có slug hoặc sản phẩm đã gỡ (trang sản phẩm sẽ trả 404). */
export function openProductSlug(it: { productSlug?: string | null; productPublic?: boolean }): string | null {
  return it.productPublic === false ? null : (it.productSlug ?? null);
}

/** Ghi chú cố định API gắn vào đơn đặt định kỳ (SubscriptionsService); không phải lời khách viết nên chi tiết đơn không hiện như "Ghi chú". */
export const SUBSCRIPTION_ORDER_NOTE = 'Đơn đặt định kỳ (Subscribe & Save)';

export const isSubscriptionOrder = (o: { source?: string | null }): boolean => o.source === 'subscription';

/**
 * Ghi chú của khách để hiện ở chi tiết đơn và điền sẵn ở tấm sửa đơn: null khi trống, chỉ là ghi chú cố định của đơn định kỳ, hoặc chỉ có dòng gói quà.
 * Dòng đầu `[Gói quà] …` là lựa chọn lúc đặt, không sửa được ở tấm sửa (máy chủ chỉ nhận phần ghi chú sau nó): không đưa vào đây.
 */
export function customerOrderNote(o: { note?: string | null; source?: string | null }): string | null {
  if (!o.note) return null;
  if (isSubscriptionOrder(o)) return o.note === SUBSCRIPTION_ORDER_NOTE ? null : o.note;
  const gift = parseGiftNote(o.note);
  return gift.giftWrap ? gift.note : o.note;
}

/** Gói quà + thiệp của đơn (dòng đầu ghi chú, ghép ở checkout); null khi đơn không gói quà. `message` null là gói quà không thiệp. Đơn định kỳ không có. */
export function orderGiftWrap(o: { note?: string | null; source?: string | null }): { message: string | null } | null {
  if (!o.note || isSubscriptionOrder(o)) return null;
  const gift = parseGiftNote(o.note);
  return gift.giftWrap ? { message: gift.message } : null;
}
export type OrderView = Omit<OrderDTO, 'items'> & {
  items: OrderItemView[];
  /** Nơi đơn được tạo (checkout, buy_now, storefront, ctv_assisted, subscription, dealer). Đơn cũ có thể trống. */
  source?: string | null;
  /** Mã giảm giá đã dùng và các phần của `discount` (API cũ chưa trả; đơn cũ để 0). */
  couponCode?: string | null;
  /** Mã của lần đặt khi đơn tách này không giữ lượt dùng mã (đơn đầu của nhóm giữ) — để ghi đúng tên mã ở dòng giảm giá. */
  groupCouponCode?: string | null;
  couponDiscount?: number;
  comboDiscount?: number;
  tierDiscount?: number;
  pointsDiscount?: number;
  /** Ai giao đơn này (D4). API cũ chưa trả. */
  fulfilment?: { kind: 'TUBU' | 'MERCHANT'; name: string; phone: string | null };
  /** Các đơn khác cùng lần đặt (đơn bị tách theo nơi giao). */
  siblings?: { code: string; status: string; total: number; fulfillerName: string; parcel?: ParcelDelivery }[];
  /** Loại kiện + lịch giao của chính đơn này (chi tiết đơn; API cũ chưa trả). */
  parcel?: ParcelDelivery;
  /** Lý do huỷ viết sẵn cho khách đọc (API đã lọc); API cũ chưa trả. */
  cancelReason?: string | null;
  /** Cờ `orders.timeline_v2_enabled`: chi tiết đơn vẽ một dòng thời gian (`buildOrderJourney`) thay hai khối. API cũ chưa trả. */
  timelineV2?: boolean;
  /** `orders.tracking_stale_hours`: đơn đang giao quá chừng này giờ không có mốc mới thì báo đang chờ hãng cập nhật. */
  trackingStaleHours?: number;
  /** Tin đã tới khách ngoài ứng dụng (Zalo qua MSS hoặc ZNS đường lui), chỉ sự kiện, kênh và giờ; cờ MSS tắt thì rỗng. */
  notices?: { event: string; channel: 'ZALO' | 'ZNS'; at: string }[];
  /** Đơn này bật được tin hành trình qua Zalo ngay ở chi tiết đơn (`orderZaloDetailView`). */
  orderZaloAvailable?: boolean;
  /** Chỉ chi tiết đơn: tin hành trình của đơn này đang thật sự được gửi qua Zalo (máy chủ áp đủ luật bỏ qua của bộ ghi sự kiện). */
  orderZaloOn?: boolean;
  /**
   * Chỉ danh sách đơn, chỉ đơn đã nhận mua lẻ cho chính mình: số sản phẩm còn chờ đánh giá (bỏ quà tặng và sản phẩm đã trả). Thẻ đơn vẽ
   * nút "Đánh giá (n SP)" khi > 0 (`orderReviewCta`). Đơn khác và API cũ không có trường này.
   */
  pendingReviewCount?: number;
  /** Chỉ chi tiết đơn: đơn chuyển khoản chưa trả đổi được sang trả tiền khi nhận (`switchOrderToCod`). API cũ không trả. */
  codSwitchable?: boolean;
  /** Chỉ chi tiết đơn: hiện thẻ "Đơn này thế nào?" (`showOrderCsat`, `packages/app-core/src/order-csat.ts`). API cũ không trả: không hỏi. */
  csatAsk?: boolean;
};

/** Response place-order: đơn chính, kèm danh sách đơn con khi lần đặt bị tách theo nơi giao. */
export type PlacedOrder = OrderDTO & { splitOrders?: SplitOrderDTO[] };

export type OrderStatusGroup = 'processing' | 'closed';
export interface OrderListFilter {
  status?: string;
  group?: OrderStatusGroup;
  /** Tìm theo mã đơn hoặc tên sản phẩm (API bỏ dấu, không phân biệt hoa thường). Chuỗi trắng bị bỏ. */
  q?: string;
}

// Bug 1 fix: truoc day khong truyen page/limit -> BE mac dinh page=1 limit=20, khach co >20 don
// khong bao gio xem duoc don cu hon qua app. Nhan them page/limit de orders.tsx phan trang duoc.
export const fetchOrders = (http: HttpClient, filter: OrderListFilter = {}, page = 1, limit = 20, cursor?: string) =>
  http.get<PageResponse<OrderView>>('/orders', {
    query: {
      ...(filter.status ? { status: filter.status } : filter.group ? { group: filter.group } : {}),
      ...(filter.q?.trim() ? { q: filter.q.trim() } : {}),
      page,
      limit,
      ...(cursor ? { cursor } : {}),
    },
  });
/** Một phần của dải "Việc cần làm": đơn mới nhất của bộ lọc và tổng đơn khớp (meta.total của GET /orders). */
export interface HomeTodoPart {
  order: OrderView;
  total: number;
}
export interface HomeTodo {
  pending: HomeTodoPart | null;
  shipping: HomeTodoPart | null;
  processing: HomeTodoPart | null;
  /** Có khi một trong ba lời lỗi: phần đó là null chứ chưa chắc không có đơn. */
  partial?: true;
}
/** Thay ba lời GET /orders?limit=1 (chờ thanh toán, đang giao, đang xử lý) ở Trang chủ bằng một. */
export const fetchHomeTodo = (http: HttpClient) => http.get<HomeTodo>('/orders/home-todo');
export const fetchOrder = (http: HttpClient, code: string) => http.get<OrderView>(`/orders/${code}`);

export interface PurchasedItem {
  variationId: string;
  productId: string;
  slug: string;
  productName: string;
  variationName: string;
  brand: string;
  thumbnail: string | null;
  price: number;
  salePrice: number | null;
  stock: number;
  inStock: boolean;
  timesBought: number;
  /** Hàng chỉ bán lẻ (đối tác): không đặt định kỳ được. API cũ chưa trả: coi là chưa biết, không mời "Định kỳ". */
  retailOnly?: boolean;
  lastPurchasedAt: string;
  /** Giá Giờ vàng giỏ sẽ tính khi số lượng không vượt `flashAllowance`; null = không có suất mở. API cũ không trả. */
  flashPrice?: number | null;
  /** Số suất Giờ vàng khách còn mua được (0 = hết, giỏ tính giá thường). */
  flashAllowance?: number | null;
  /** Khách đang chờ báo hàng về cho phân loại hết hàng này. API cũ không trả: coi là chưa đăng ký. */
  restockWaiting?: boolean;
}
export interface PurchasedItemsPage {
  items: PurchasedItem[];
  nextCursor: string | null;
  /** Cờ catalog.restock_alert_enabled: bật thì món hết hàng trên kệ Mua lại có nút "Báo khi có". API cũ không trả: coi là tắt. */
  restockAlertsEnabled?: boolean;
}
export const fetchPurchasedItems = (http: HttpClient, params: { cursor?: string; limit?: number; variationId?: string } = {}) =>
  http.get<PurchasedItemsPage>('/me/purchased-items', { query: params });

/** Nơi nhận tiền hoàn (D2). Không gửi = Ví Tubu (như bản cũ). */
export type RefundDestinationBody =
  | { refundMethod: 'WALLET' }
  | { refundMethod: 'BANK'; bankName: string; accountNumber: string; accountName: string };


export const cancelOrder = (http: HttpClient, code: string, destination?: RefundDestinationBody, reason?: CancelReasonBody) =>
  http.post<OrderDTO>(`/orders/${code}/cancel`, { ...destination, ...reason });
/** Đổi đơn chuyển khoản chưa trả sang trả tiền khi nhận (COD). Không đổi được: 409 `COD_SWITCH_REFUSED`, `message` là câu cho khách. */
export const switchOrderToCod = (http: HttpClient, code: string) => http.post<CodSwitchResultDTO>(`/orders/${code}/switch-to-cod`, {});

export type RepurchaseAddSource = 'repurchase' | 'reorder_notification';
export type RepurchaseSkipReason = 'OUT_OF_STOCK' | 'INACTIVE' | 'NOT_APPROVED' | 'EXCEEDS_STOCK';
export interface RepurchaseLineResult {
  orderItemId: string;
  status: 'added' | 'partial' | 'skipped';
  reason?: RepurchaseSkipReason;
  addedQuantity: number;
  /** Giá một cái đã đổi so với lúc đặt đơn cũ (đồng); chỉ có ở dòng đã thêm vào giỏ. */
  priceChange?: { from: number; to: number };
}
export interface RepurchaseResponse {
  cart: CartSummary;
  results: RepurchaseLineResult[];
  /** Response không có kết quả từng dòng (API trước dự án 4a trả giỏ trơn). */
  legacy: boolean;
}
/**
 * API v2 trả `{ ...giỏ, cart, results }`: giỏ ở top-level (để bản miniapp cũ vẫn đọc được) và khoá `cart`
 * tường minh. Ưu tiên khoá `cart`; nếu thiếu thì dùng phần top-level — luôn bỏ `results`/`cart` lồng ra khỏi giỏ.
 */
export function normalizeRepurchaseResponse(
  raw: CartSummary & { cart?: CartSummary; results?: RepurchaseLineResult[] },
): RepurchaseResponse {
  const { results, cart: nested, ...top } = raw;
  const cart: CartSummary = nested ?? top;
  return Array.isArray(results) ? { cart, results, legacy: false } : { cart, results: [], legacy: true };
}
export const repurchaseOrder = (
  http: HttpClient,
  code: string,
  body: { items?: { orderItemId: string; quantity: number }[]; addSource?: RepurchaseAddSource } = {},
) =>
  withRepurchaseKey(code, body.items, (headers) =>
    http.post<CartSummary & { cart?: CartSummary; results?: RepurchaseLineResult[]; noneLeftInCart?: boolean }>(`/orders/${code}/repurchase`, body, { headers }),
  ).then((raw) => normalizeRepurchaseResponse(raw));
export interface ReturnRequestBody {
  reasonCode: ReturnReasonCode;
  reason?: string;
  images?: string[];
  items: { orderItemId: string; quantity: number }[];
}
export const requestReturn = (http: HttpClient, code: string, body: ReturnRequestBody & Partial<RefundDestinationBody>) =>
  http.post<ReturnRequestDTO>(`/orders/${code}/return-request`, body);
/** Số tiền dự kiến hoàn cho các dòng khách đang chọn (cùng cách tính lúc Tubu duyệt). */
export interface ReturnEstimateDTO {
  isFull: boolean;
  goods: number;
  shipping: number;
  refund: number;
  moneyRefundable: boolean;
  pointsUsedBack: number;
  lines: { orderItemId: string; quantity: number; refundAmount: number }[];
}
export const estimateReturn = (
  http: HttpClient,
  code: string,
  body: { reasonCode?: ReturnReasonCode; items: { orderItemId: string; quantity: number }[] },
) => http.post<ReturnEstimateDTO>(`/orders/${code}/return-estimate`, body);
export interface ReturnRequestDTO {
  id: string;
  orderId: string;
  reason: string;
  reasonCode?: string | null;
  status: 'REQUESTED' | 'APPROVED' | 'REJECTED';
  adminNote: string | null;
  refundMethod?: 'WALLET' | 'BANK';
  bankName?: string | null;
  bankAccountNo?: string | null;
  /** Tiền hàng + phí ship hoàn khi duyệt (null khi chưa duyệt). */
  refundAmount?: number | null;
  shippingRefund?: number;
  pointsRefunded?: number;
  /** Điểm Xanh đã cộng từ đơn mà phiếu này thu lại khi duyệt. */
  pointsReversed?: number;
  fullReturn?: boolean;
  receivedAt?: string | null;
  items?: { orderItemId: string; quantity: number; refundAmount: number }[];
  createdAt: string;
}
export const fetchMyReturns = (http: HttpClient) => http.get<ReturnRequestDTO[]>('/orders/me/returns');

/** Các khoản hoàn tiền của khách (chuyển khoản chờ xử lý, tiền về muộn) cho một đơn. */
export const fetchMyRefunds = (http: HttpClient, orderId: string) =>
  http.get<MyRefund[]>('/orders/me/refunds', { query: { orderId } });
/** Tài khoản ngân hàng khách dùng gần nhất — điền sẵn khi chọn hoàn về ngân hàng. */
export const fetchRefundBank = (http: HttpClient) =>
  http.get<{ bank: RefundBankInput | null }>('/orders/me/refund-bank').then((r) => r.bank);
export const chooseRefundDestination = (http: HttpClient, refundId: string, body: RefundDestinationBody) =>
  http.post<MyRefund>(`/orders/me/refunds/${refundId}/destination`, body);
