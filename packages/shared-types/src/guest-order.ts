/**
 * Đơn đặt không đăng nhập trên web (cờ `web.guest_checkout_enabled`): trang theo dõi `/don/<mã>#k=<khoá>` và trang tra cứu `/don`.
 * Bản xem đã che: không tên người nhận, không số nhà, SĐT che 4 số giữa, chỉ phường/xã và tỉnh.
 */

export interface GuestOrderTrackItemDTO {
  productName: string;
  variationName: string | null;
  quantity: number;
  unitPrice: number;
  total: number;
  isGift: boolean;
}

/** GET /checkout/guest/orders/:code (header `x-order-key`). */
export interface GuestOrderTrackDTO {
  code: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  createdAt: string;
  deliveredAt: string | null;
  statusTimes: Record<string, string>;
  subtotal: number;
  discount: number;
  shippingFee: number;
  total: number;
  items: GuestOrderTrackItemDTO[];
  /** 0912345678 → 091****678. */
  phoneMasked: string;
  area: { ward: string; province: string };
  siblings: { code: string; status: string; total: number }[];
  /** Đơn đã xong (giao, huỷ, hoàn): mốc đường dẫn theo dõi hết hạn. Đơn đang chạy: null. */
  expiresAt: string | null;
  /** Đơn chuyển khoản chưa trả đổi được sang trả tiền khi nhận (POST /checkout/guest/orders/:code/switch-to-cod). API cũ không trả. */
  codSwitchable?: boolean;
  /**
   * Hiện thẻ "Kết bạn Zalo Tubu Tree": tin đơn qua Zalo đang bật, khách đồng ý ở đơn này, đơn còn đang đi và MSS chưa gửi được tin nào của đơn
   * tới khách như bạn bè. API cũ không trả = không hiện.
   */
  zaloFriendCard?: boolean;
  /** Được hiện ngày giao dự kiến (đơn Tubu giao, không xử lý tay, không món đặt trước). API cũ không trả = không hiện. */
  etaEligible?: boolean;
  /** Hãng vận chuyển và mã vận đơn, chỉ khi đơn đã bàn giao (đang giao, đã giao). API cũ không trả. */
  shippingPartner?: string | null;
  shippingCode?: string | null;
  /** Trạng thái khoản hoàn, không kèm số tiền (người mở trang chưa đăng nhập). Null: không có khoản hoàn nào. API cũ không trả. */
  refundStatus?: GuestRefundStatus | null;
  /** Hạn chuyển khoản (ISO) của đơn đối tác trả trước, cùng mốc với trang QR. Null: đơn khác, hoặc không chờ tiền. API cũ không trả. */
  paymentDeadline?: string | null;
  /** Cờ `web.guest_reorder_enabled` bật: nút mang tên "Đặt lại đơn này". Tắt hay API cũ: không có khoá. */
  quickReorder?: true;
  /**
   * Khách tự huỷ được ở POST /checkout/guest/cancel (mã đơn + SĐT): cờ `web.guest_order_cancel_enabled` bật, đơn chưa đóng gói và chưa có dấu tiền.
   * Không huỷ được, cờ tắt hay API cũ: không có khoá.
   */
  cancellable?: true;
  /**
   * Món của đơn đã giao và trạng thái đánh giá, mỗi sản phẩm một dòng (bỏ quà tặng và món đã trả hết). Chỉ có khi cờ `reviews.guest_order_enabled`
   * bật và đơn còn của khách chưa đăng nhập; không có = không hiện mục đánh giá.
   */
  reviews?: GuestOrderReviewItemDTO[];
  /** Mời bạn khi chưa đăng nhập (cờ referral.guest_invite_enabled): mức thưởng đơn đầu mỗi bên. Không mời được thì không có khoá. */
  inviteOffer?: { points: number; minOrderAmount: number };
}

/** OPEN = viết được; PENDING = đã gửi, ảnh đang chờ duyệt; DONE = đã đánh giá. */
export type GuestOrderReviewState = 'OPEN' | 'PENDING' | 'DONE';

export interface GuestOrderReviewItemDTO {
  slug: string;
  productName: string;
  state: GuestOrderReviewState;
}

/**
 * POST /checkout/guest/orders/:code/reviews (header `x-order-key`). Mỗi món một đánh giá: gửi lại không sửa, trả trạng thái của đánh giá đã có
 * kèm `already: true`.
 */
export interface GuestOrderReviewResultDTO {
  slug: string;
  state: Exclude<GuestOrderReviewState, 'OPEN'>;
  already: boolean;
}

/**
 * WAITING_CALL: chờ Tubu gọi hỏi tài khoản nhận (khách vãng lai không tự chọn được). WAITING_CHOICE: đơn đã về tài khoản Zalo, khách đăng nhập để chọn
 * nơi nhận. SENDING: đang chuyển khoản. DONE: đã chuyển khoản. DONE_WALLET: đã vào Ví Tubu.
 */
export type GuestRefundStatus = 'WAITING_CALL' | 'WAITING_CHOICE' | 'SENDING' | 'DONE' | 'DONE_WALLET';

/**
 * Kết quả đổi đơn chuyển khoản chưa trả sang trả tiền khi nhận (POST /orders/:code/switch-to-cod của khách đăng nhập, POST
 * /checkout/guest/orders/:code/switch-to-cod của khách vãng lai). Không đổi được: 409, body `code` = `COD_SWITCH_REFUSED`, `reason` = `CodSwitchRefusalReason`.
 */
export interface CodSwitchResultDTO {
  code: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  total: number;
}

export type CodSwitchRefusalReason =
  | 'ALREADY_PAID'
  | 'CLOSED'
  | 'ALREADY_COD'
  | 'NOT_TRANSFER'
  | 'NOT_PENDING'
  | 'NOT_ELIGIBLE'
  | 'OVER_MAX'
  | 'PAYMENT_IN_PROGRESS';

/** Một dòng bỏ qua khi mua lại: sản phẩm ngừng bán/gỡ (`INACTIVE`) hay hết hàng (`OUT_OF_STOCK`). */
export interface GuestReorderSkippedDTO {
  productName: string;
  variationName: string | null;
  reason: 'INACTIVE' | 'OUT_OF_STOCK';
}

/** Địa chỉ nhận hàng của đơn cũ, đủ để điền biểu mẫu /thanh-toan. */
export interface GuestReorderAddressDTO {
  recipient: string;
  phone: string;
  province: string;
  provinceCode: string;
  ward: string;
  wardCode: string;
  street: string;
}

/**
 * GET /checkout/guest/orders/:code/reorder (header `x-order-key`), chỉ đơn đã giao hay đã huỷ: các món mua lại được để trình duyệt thêm vào giỏ
 * khách. Bỏ quà tặng 0đ, món ngừng bán và món hết hàng; số lượng đã kẹp theo tồn kho lúc hỏi. `slug` là slug hiện tại của sản phẩm.
 * Cờ `web.guest_reorder_enabled` bật thì thêm `paidPrice` (đơn giá đã trả, cao nhất khi món có nhiều dòng) và `address`. `address` chỉ có khi
 * header `x-guest-device` là máy đã đặt đơn: đường dẫn theo dõi hay chuyển cho người khác nên khoá đơn một mình không đủ.
 */
export interface GuestReorderDTO {
  lines: { variationId: string; slug: string; quantity: number; maxQty: number; productName: string; variationName: string | null; paidPrice?: number; reducedFrom?: number }[];
  skipped: GuestReorderSkippedDTO[];
  address?: GuestReorderAddressDTO;
}

/**
 * POST /checkout/guest/lookup: tra đơn bằng mã đơn + SĐT đặt hàng. Khớp thì trả bản xem đã che và một khoá theo dõi tạm (cùng khuôn 43 ký tự
 * với khoá của trình duyệt, sống `linkExpiresAt`) để mở `/don/<mã>#k=<khoá>`. Sai mã hay sai SĐT: cùng một 404.
 */
export interface GuestOrderLookupDTO {
  order: GuestOrderTrackDTO;
  trackingKey: string;
  /** `/don/<mã>#k=<khoá>`. */
  trackPath: string;
  /** Đơn chuyển khoản đang chờ tiền: `/thanh-toan/chuyen-khoan/<mã>#k=<khoá>` mở lại mã QR. Còn lại: null. */
  bankPath: string | null;
  linkExpiresAt: string;
}

/**
 * `code` trong body lỗi của POST /checkout/guest/lookup:
 * - GUEST_ORDER_CLAIMED (403): mã + SĐT khớp nhưng đơn đã về một tài khoản Zalo, nên không trả bản xem hay khoá tạm; khách đăng nhập Zalo để xem.
 * - GUEST_LOOKUP_LIMIT (429): chạm trần tra cứu (theo mã, IP hoặc SĐT); `message` ghi số phút còn phải chờ.
 */
export const GUEST_ORDER_CLAIMED = 'GUEST_ORDER_CLAIMED';
export const GUEST_LOOKUP_LIMIT = 'GUEST_LOOKUP_LIMIT';
