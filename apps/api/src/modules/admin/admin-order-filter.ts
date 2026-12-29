import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { GOMDON_CANCEL, GOMDON_CARRIER, GOMDON_STATE } from '../integrations/gomdon/gomdon-status';
import { DEALER_AWAITING_STOCK_WHERE } from '../dealer/dealer-awaiting-stock';
import { TUBU_FULFILLED_ORDER_WHERE } from '../integrations/pancake/pancake-fulfilment';
import { PREPAID_METHODS } from '../orders/order-transition';
import { STUCK_ORDER_WHERE } from '../orders/stuck-orders';
import { AWAITING_ZALO_COD_WHERE } from '../orders/zalo-cod-hold';
import { escapePrismaLike, foldVietnamese } from '../catalog/search-text';

// "Cần xử lý thu gom": trạng thái vận đơn Gomdon mà KHÔNG ai tự xử lý được — tạo vận đơn thất bại /
// không rõ đã tạo / chưa cấu hình (kho phải tạo tay theo ghi chú Pancake), hoặc mã Gomdon báo huỷ /
// hoàn / hỏng / lấy-giao thất bại (xem GOMDON_PROBLEM_STATUSES trong gomdon-status.ts).
// MANUAL_HANDLED (admin bấm "Đã xử lý tay") không bao giờ nằm trong hàng đợi.

/** Chưa có vận đơn tự động — kho tạo vận đơn tay / kiểm tra tay. */
export const RECYCLING_ATTENTION_NO_WAYBILL_STATUSES: readonly string[] = [
  GOMDON_STATE.FAILED,
  GOMDON_STATE.NEEDS_MANUAL_CHECK,
  GOMDON_STATE.NOT_CONFIGURED,
];

/** Mã Gomdon báo huỷ / hoàn / hỏng / lấy-giao thất bại. */
export const RECYCLING_ATTENTION_PROBLEM_CODES: readonly string[] = ['2', '6', '8', '9', '10', '11', '12'];

/**
 * Hàng quay về / mất SAU khi lấy: đang chuyển hoàn (6), đã hoàn (8), hỏng/mất (9), hoàn thất bại (12). Vẫn là việc
 * cần làm khi đơn đã chốt "Đã giao" (chốt sớm bằng tay/Pancake rồi hàng bị hoàn: điểm đã cộng, hoa hồng đã khoá).
 */
const RECYCLING_ATTENTION_RETURN_CODES: readonly string[] = ['6', '8', '9', '12'];
const RECYCLING_ATTENTION_OPEN_ONLY_CODES: readonly string[] = RECYCLING_ATTENTION_PROBLEM_CODES.filter(
  (c) => !RECYCLING_ATTENTION_RETURN_CODES.includes(c),
);

/** Huỷ vận đơn không được (lỗi hết lượt retry) hoặc quá muộn (bưu tá đã lấy hàng) → CSKH phải huỷ tay. */
export const RECYCLING_ATTENTION_CANCEL_STATUSES: readonly string[] = [GOMDON_CANCEL.FAILED, GOMDON_CANCEL.TOO_LATE];

/**
 * Trạng thái vận đơn chỉ còn là việc cần làm khi ĐƠN còn mở. Đơn đã giao/huỷ/trả thì vận đơn lỗi cũ
 * không còn gì để làm (vd đơn huỷ → Gomdon báo "2 Đơn hủy" là đúng kết quả mong muốn) — để lại trong
 * hàng đợi thì danh sách "cần xử lý" đầy việc đã xong và việc thật bị chìm. Riêng lỗi HUỶ vận đơn
 * (FAILED/TOO_LATE) luôn cần xử lý, vì nó chỉ xảy ra khi đơn đã huỷ; hàng hoàn/mất (RECYCLING_ATTENTION_RETURN_CODES)
 * thì chỉ hết việc khi đơn đã huỷ/trả.
 */
const CLOSED_ORDER_STATUSES = ['DELIVERED', 'CANCELLED', 'RETURNED'] as const;
const ENDED_ORDER_STATUSES = ['CANCELLED', 'RETURNED'] as const;

/**
 * Chưa có vận đơn tự động mà hàng ĐÃ RỜI KHO (đang giao / đã giao) → kho đã tạo vận đơn tay rồi, không
 * còn "tạo vận đơn tay" để làm.
 */
const SHIPPED_OR_CLOSED_ORDER_STATUSES = ['SHIPPING', ...CLOSED_ORDER_STATUSES] as const;

export const ADMIN_ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'CONFIRMED',
  'PACKED',
  'SHIPPING',
  'DELIVERED',
  'RETURNED',
  'CANCELLED',
] as const;

export type RecyclingFilter = 'attention' | 'all';
/**
 * attention = hàng đợi "Cần xử lý Pancake" (Order.pancakeAttention — xem PancakeProcessor.flagAttention).
 * unsynced = đơn còn trong kho mà chưa lên Pancake: đang lỗi / hết lượt / quá hạn tự đẩy / chưa cấu hình, hoặc đơn
 * cũ chưa có trạng thái đồng bộ mà đã quá 15 phút. Trừ đơn đại lý còn hàng đặt trước: chưa được phép lên kho.
 */
export type PancakeFilter = 'attention' | 'unsynced';
export const PANCAKE_FILTERS: readonly PancakeFilter[] = ['attention', 'unsynced'];

const PANCAKE_UNSYNCED_STATUSES = ['PENDING', 'PUSHING', 'FAILED', 'STALE', 'NOT_CONFIGURED'];
const PANCAKE_UNSYNCED_GRACE_MS = 15 * 60_000;

export function pancakeUnsyncedWhere(now: Date = new Date()): Prisma.OrderWhereInput {
  return {
    pancakeOrderId: null,
    // D4: đơn gian hàng đối tác tự giao không bao giờ lên Pancake — không phải "chưa đồng bộ".
    ...TUBU_FULFILLED_ORDER_WHERE,
    status: { in: ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED'] },
    // Đơn COD khách chưa xác nhận trong Zalo cũng chưa được phép lên kho.
    NOT: [DEALER_AWAITING_STOCK_WHERE, AWAITING_ZALO_COD_WHERE],
    OR: [
      { pancakePushStatus: { in: PANCAKE_UNSYNCED_STATUSES } },
      { pancakePushStatus: null, createdAt: { lt: new Date(now.getTime() - PANCAKE_UNSYNCED_GRACE_MS) } },
    ],
  };
}

/**
 * Đơn có yêu cầu hoá đơn VAT: pending = chưa xuất xong (REQUESTED, FAILED) mà đơn còn sống; issued = đã phát hành;
 * all = cả hai. Đơn HUỶ/TRẢ hay ĐÃ HOÀN TIỀN không bao giờ vào hàng chờ xuất — không code nào đổi `invoiceStatus` khi huỷ/trả/hoàn
 * tiền, nên nếu không loại ở đây chúng nằm đó mãi và CSKH không làm rỗng được hàng đợi (`issueOrderInvoice` từ chối các đơn này).
 * Hoá đơn ĐÃ phát hành của đơn huỷ/trả vẫn tra được ở issued/all vì kế toán còn phải điều chỉnh/huỷ hoá đơn.
 * Mọi nhánh đều có vị từ `invoiceStatus IN (...)` nên khớp partial index `orders_invoice_open_idx`.
 */
export type InvoiceFilter = 'pending' | 'issued' | 'all';
const INVOICE_OPEN_WHERE: Prisma.OrderWhereInput = {
  invoiceStatus: { in: ['REQUESTED', 'FAILED'] },
  status: { notIn: ['CANCELLED', 'RETURNED'] },
  paymentStatus: { not: 'REFUNDED' },
};
const INVOICE_ISSUED_WHERE: Prisma.OrderWhereInput = { invoiceStatus: 'ISSUED' };
const INVOICE_STATUS_WHERE: Record<InvoiceFilter, Prisma.OrderWhereInput> = {
  pending: INVOICE_OPEN_WHERE,
  issued: INVOICE_ISSUED_WHERE,
  all: { OR: [INVOICE_OPEN_WHERE, INVOICE_ISSUED_WHERE] },
};

/**
 * Loại đơn, loại trừ nhau theo thứ tự ưu tiên: đại lý > CTV lên hộ > qua gian hàng > qua CTV > lẻ. Đại lý và CTV lên hộ là
 * hai nhóm hiếm nên có index riêng (orders_type_createdAt_idx, orders_placedForCustomer_createdAt_idx); "qua CTV" / "qua gian
 * hàng" / "lẻ" đủ nhiều đơn để quét ngược orders_createdAt_idx dừng sớm.
 * "CTV" = có mã người giới thiệu: khách thường chia sẻ link cũng được ghi nhận người giới thiệu (nhưng không có hoa hồng).
 */
export const ORDER_KINDS = ['retail', 'ctv', 'dealer', 'ctv_assisted', 'storefront'] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];
const ORDER_KIND_WHERE: Record<OrderKind, Prisma.OrderWhereInput> = {
  dealer: { type: 'DEALER' },
  ctv_assisted: { type: 'RETAIL', placedForCustomer: true },
  storefront: { type: 'RETAIL', placedForCustomer: false, storefrontId: { not: null } },
  ctv: { type: 'RETAIL', placedForCustomer: false, storefrontId: null, referrerUserId: { not: null } },
  retail: { type: 'RETAIL', placedForCustomer: false, storefrontId: null, referrerUserId: null },
};

export const ORDER_PAYMENT_STATUSES = ['UNPAID', 'PAID', 'REFUNDED', 'FAILED'] as const;
export type OrderPaymentFilter = (typeof ORDER_PAYMENT_STATUSES)[number];
/** Chỉ hai nền tảng checkout ghi (checkout.service.ts); 'system'/'pos' có nhãn ở order-channel.ts nhưng không đơn nào mang. */
export const ORDER_LIST_PLATFORMS = ['miniapp', 'web'] as const;
export type OrderListPlatform = (typeof ORDER_LIST_PLATFORMS)[number];

/**
 * Hàng đợi "Đơn chuyển khoản chờ xác nhận tiền" ở hộp việc: đúng bộ điều kiện của số đếm (đơn lẻ chuyển khoản chưa trả), để bấm vào
 * thẻ ra đúng bấy nhiêu đơn, không lẫn đơn ZaloPay, VNPay, ví hay đơn đại lý chưa trả. Đơn đại lý "Trả trước" có hàng đợi riêng vì
 * hạn tự huỷ khác (TTL đại lý) và người xác nhận tiền là kế toán đại lý. Đơn đối tác trả trước (đơn hoa, cùng dấu hiệu với `isPartnerPrepaid`)
 * cũng tách riêng vì hạn chỉ vài giờ: mỗi đơn chờ tiền nằm ở đúng một hàng đợi.
 */
export const ORDER_QUEUES = ['bank_transfer_to_confirm', 'partner_transfer_to_confirm', 'dealer_transfer_to_confirm', 'bank_transfer_overdue_cancelled', 'to_pack', 'stuck'] as const;
export type OrderQueue = (typeof ORDER_QUEUES)[number];
const RETAIL_TRANSFER_WAITING = {
  type: 'RETAIL',
  status: 'PENDING_PAYMENT',
  paymentStatus: 'UNPAID',
  paymentMethod: 'BANK_TRANSFER',
} as const;
const PARTNER_HOLD = { fulfiller: 'MERCHANT', paymentHoldUntil: { not: null } } as const;
export const BANK_TRANSFER_TO_CONFIRM_WHERE = { ...RETAIL_TRANSFER_WAITING, NOT: PARTNER_HOLD } as const;
export const PARTNER_TRANSFER_TO_CONFIRM_WHERE = { ...RETAIL_TRANSFER_WAITING, ...PARTNER_HOLD } as const;
export const DEALER_TRANSFER_TO_CONFIRM_WHERE = {
  type: 'DEALER',
  status: 'PENDING_PAYMENT',
  paymentStatus: 'UNPAID',
  paymentMethod: 'BANK_TRANSFER',
} as const;

/**
 * Đơn lẻ chuyển khoản hệ thống tự huỷ vì quá hạn thanh toán: cron PendingPaymentExpiryCron hay webhook MSS payment_rescue, cả hai ghi một
 * dòng order_status_history PENDING_PAYMENT → CANCELLED với actorType SYSTEM (pending-payment-cancel.ts). Không đường nào khác ghi SYSTEM
 * từ PENDING_PAYMENT sang CANCELLED (Gomdon chỉ ghi SHIPPING/DELIVERED). Bảng lịch sử không có quan hệ Prisma với orders, nên tập id tra
 * trước bằng SQL (AdminService.overdueCancelledIds) rồi lọc `id IN (...)` cùng điều kiện cột này.
 */
export const BANK_TRANSFER_OVERDUE_CANCELLED_WHERE = {
  type: 'RETAIL',
  status: 'CANCELLED',
  paymentMethod: 'BANK_TRANSFER',
} as const;
/**
 * Đơn kho Tubu đóng gói được ngay: đúng những đơn Bàn đóng gói cho bấm "Đã đóng gói" (`packBlockReason` ở packing-lookup.service.ts, hai bên
 * được đối chiếu trên Postgres thật ở packing-done.race-spec.ts). Đơn trả trước chưa nhận tiền, gian hàng tự giao và đơn đại lý còn thiếu hàng
 * không vào hàng đợi; đơn đại lý đủ hàng thì vào cả khi ghi công nợ.
 */
export const ORDER_TO_PACK_WHERE = {
  status: 'CONFIRMED',
  ...TUBU_FULFILLED_ORDER_WHERE,
  NOT: DEALER_AWAITING_STOCK_WHERE,
  OR: [{ paymentMethod: { notIn: [...PREPAID_METHODS] } }, { paymentStatus: 'PAID' }, { type: 'DEALER' }],
} satisfies Prisma.OrderWhereInput;

/** Trần tập id đơn tự huỷ quá hạn tra trước; Postgres nhận tối đa 32767 tham số mỗi câu. */
export const OVERDUE_CANCELLED_ID_CAP = 20_000;

/**
 * Đơn khách vãng lai đặt trên web không đăng nhập (checkout/guest, cờ web.guest_checkout_enabled): chỉ đường đó ghi orders.guestPhone.
 * Đã gộp vào tài khoản Zalo thì đơn vẫn mang guestPhone, chỉ userId đổi sang tài khoản thật (AuthService.claimGuestOrders).
 */
export const ORDER_GUEST_FILTERS = ['web'] as const;
export type OrderGuestFilter = (typeof ORDER_GUEST_FILTERS)[number];
export const GUEST_WEB_ORDER_WHERE = { guestPhone: { not: null } } as const satisfies Prisma.OrderWhereInput;

/**
 * Khoản Pancake báo đã thanh toán mà đơn chưa gắn đúng đơn Pancake (Order.paymentUnlinkedAt, xem PancakeProcessor.holdUnattachedPayment). Chỉ tính khi
 * còn UNPAID: đơn sang PAID ở bất kỳ đường nào (ZaloPay, Pancake có gắn, đại lý) tự rời hàng đợi mà không cần ai gỡ cờ. Đơn còn mở do Kế toán đóng
 * bằng "Đã nhận tiền"; đơn đã huỷ/trả do ADMIN đóng. Một nguồn cho hộp việc và bộ lọc danh sách đơn để số trên thẻ bằng số dòng khi bấm vào.
 */
export const PAYMENT_UNLINKED_OPEN_WHERE = {
  paymentUnlinkedAt: { not: null },
  paymentStatus: 'UNPAID',
  status: { notIn: ['CANCELLED', 'RETURNED'] },
} as const satisfies Prisma.OrderWhereInput;
export const PAYMENT_UNLINKED_CLOSED_WHERE = {
  paymentUnlinkedAt: { not: null },
  paymentStatus: 'UNPAID',
  status: { in: ['CANCELLED', 'RETURNED'] },
} as const satisfies Prisma.OrderWhereInput;

/** open = đơn còn mở (Kế toán đóng bằng "Đã nhận tiền"); closed = đơn đã huỷ/trả (ADMIN đóng). */
export const PAYMENT_UNLINKED_FILTERS = ['open', 'closed'] as const;
export type PaymentUnlinkedFilter = (typeof PAYMENT_UNLINKED_FILTERS)[number];

/** Cờ bật bộ lọc "Đơn Giờ vàng" ở tab Đơn hàng (mặc định tắt): tắt thì tham số `flash` bị bỏ qua và số đếm không trả. */
export const ORDERS_FLASH_FILTER_KEY = 'admin.orders_flash_filter_enabled';
export const ORDER_FLASH_FILTERS = ['only'] as const;
export type OrderFlashFilter = (typeof ORDER_FLASH_FILTERS)[number];
/** Đơn có ít nhất một dòng mua theo suất Giờ vàng (OrderItem.flashSaleItemId được checkout ghi lúc đặt). */
export const FLASH_ORDER_WHERE: Prisma.OrderWhereInput = { items: { some: { flashSaleItemId: { not: null } } } };

/** Giá trị lọc "không rõ nguồn" (Order.firstTouchSource null). Mã nguồn thật luôn bắt đầu bằng chữ hoặc số nên không trùng. */
export const NO_ENTRY_SOURCE = '_none';
/** Tham số `entrySource`: một mã nguồn đúng khuôn ENTRY_TOKEN_PATTERN (common/attribution.ts), hoặc NO_ENTRY_SOURCE. */
export const ENTRY_SOURCE_FILTER_PATTERN = /^(?:_none|[a-z0-9][a-z0-9_-]{0,39})$/;
/** Số nguồn tối đa trong ô chọn. Mã nguồn do trình duyệt khai nên số nguồn không có trần. */
export const ENTRY_SOURCE_OPTIONS_MAX = 40;

export interface AdminOrderFilter {
  /** Nguồn khách chụp trên đơn (Order.firstTouchSource); NO_ENTRY_SOURCE = đơn không rõ nguồn. */
  entrySource?: string;
  /** Chỉ đơn Giờ vàng. Chỉ có tác dụng khi cờ ORDERS_FLASH_FILTER_KEY bật (AdminService.adminOrderWhere bỏ nó khi tắt). */
  flash?: OrderFlashFilter;
  status?: string;
  search?: string;
  recycling?: RecyclingFilter;
  invoice?: InvoiceFilter;
  pancake?: PancakeFilter;
  kind?: OrderKind;
  payment?: OrderPaymentFilter;
  platform?: OrderListPlatform;
  queue?: OrderQueue;
  paymentUnlinked?: PaymentUnlinkedFilter;
  guest?: OrderGuestFilter;
  /** Id đơn tự huỷ quá hạn chuyển khoản, tra trước khi `queue = bank_transfer_overdue_cancelled` (AdminService.adminOrderWhere). */
  overdueCancelledIds?: string[];
  /** Id đơn treo, tra trước khi `queue = stuck` (findStuckOrderIds). */
  stuckIds?: string[];
  /** Id CTV / người giới thiệu (Order.referrerUserId). */
  referrerUserId?: string;
  /** Id khách đặt đơn (Order.userId): "Xem tất cả đơn" từ hồ sơ khách. */
  userId?: string;
  /** Id gian hàng được ghi công (Order.storefrontId); web gửi slug, AdminService.adminOrderWhere đổi sang id. */
  storefrontId?: string | { in: string[] };
  /** Khoảng đặt theo giờ VN, 'YYYY-MM-DD' hoặc 'YYYY-MM-DDTHH:mm', tính cả hai đầu. */
  from?: string;
  to?: string;
  /**
   * Id khách khớp `search` theo SĐT/tên, tra trước bằng index trigram trên users. Có thì lọc
   * `userId IN (...)` thay cho lọc theo quan hệ `user` — Prisma dựng quan hệ thành LEFT JOIN users và
   * OR xuyên hai bảng không dùng được index nào, Postgres phải quét toàn bảng orders.
   */
  searchUserIds?: string[];
  /** Id đơn có SĐT người nhận (shippingAddress.phone) khớp `search` — tra trước bằng index biểu thức. */
  searchOrderIds?: string[];
  /**
   * Người xem bị che SĐT (seesFullOrderPhones = false): `search` chỉ khớp SĐT khi gõ đủ số, không khớp chuỗi con. Tìm theo
   * chuỗi con thì "0901" ra/không ra đơn cho biết từng chữ số của SĐT đã che.
   */
  exactPhoneOnly?: boolean;
}

/** Các bộ lọc thêm của danh sách đơn admin (D1-17) cùng thứ tự sắp xếp theo ngày đặt. `storefront` là slug/subdomain gõ tay. */
export interface OrderListExtra {
  kind?: OrderKind;
  payment?: OrderPaymentFilter;
  platform?: OrderListPlatform;
  queue?: OrderQueue;
  paymentUnlinked?: PaymentUnlinkedFilter;
  guest?: OrderGuestFilter;
  referrerUserId?: string;
  userId?: string;
  storefront?: string;
  flash?: OrderFlashFilter;
  entrySource?: string;
  order?: 'asc' | 'desc';
}

/** Đầu vào của AdminService.adminOrderWhere/orderCsv: bộ lọc đơn, gian hàng đưa vào dạng slug chứ chưa phải id. */
export type AdminOrderFilterInput = Omit<AdminOrderFilter, 'searchUserIds' | 'searchOrderIds' | 'storefrontId' | 'exactPhoneOnly' | 'overdueCancelledIds' | 'stuckIds'> &
  Pick<OrderListExtra, 'storefront'>;

/** Id không thể trùng gian hàng nào (cuid không có dấu gạch) — dùng khi slug gõ vào không khớp gian hàng. */
export const NO_SUCH_STOREFRONT_ID = 'no-such-storefront';

/**
 * Chuỗi tìm trông như SĐT (chỉ số, khoảng trắng, chấm, gạch, ngoặc, dấu + đầu) → dạng nội địa 0xxxxxxxxx như
 * User.phone đang lưu: "+84 901 234 567", "84901234567", "+840901234567", "0901.234.567" và "901234567" (thiếu số 0
 * đầu, hay gặp khi chép từ Excel) đều về "0901234567". Không phải SĐT → null.
 */
export function searchPhone(raw: string): string | null {
  const s = raw.trim();
  if (!/^\+?[\d\s.\-()]+$/.test(s)) return null;
  const digits = s.replace(/\D/g, '');
  if (digits.length < ADMIN_SEARCH_MIN_TRGM_LENGTH) return null;
  return digits.replace(/^840?(\d{9})$/, '0$1').replace(/^([1-9]\d{8})$/, '0$1');
}

/**
 * Điều kiện khớp SĐT khách cho ô tìm đơn. Người xem thấy đủ SĐT: chứa chuỗi gõ (và dạng nội địa của nó). Người xem bị che SĐT
 * (`exactOnly`): chỉ bằng đúng SĐT nội địa 10 số sau chuẩn hoá, chuỗi ngắn hơn không khớp gì.
 */
export function userPhoneClauses(s: string, exactOnly: boolean): Prisma.UserWhereInput[] {
  const phone = searchPhone(s);
  if (exactOnly) return phone && /^0\d{9}$/.test(phone) ? [{ phone }] : [];
  return [{ phone: { contains: escapePrismaLike(s) } }, ...(phone && phone !== s ? [{ phone: { contains: phone } }] : [])];
}

/**
 * Chuỗi admin dán vào ô tìm đơn: bỏ khoảng trắng hai đầu và dấu '#' đứng trước (mã đơn Pancake hiện dạng "#900033" ở
 * Sức khoẻ hệ thống và trong Pancake POS, mã đơn khách hay chép kèm '#').
 */
export function normalizeAdminOrderSearch(raw: string | undefined): string {
  return (raw ?? '').trim().replace(/^#+\s*/, '');
}

/** Các cách SĐT người nhận có thể đã được lưu trong ảnh chụp địa chỉ (form web/miniapp/CTV nhận cả +84). */
export function recipientPhoneVariants(local: string): string[] {
  const m = /^0(\d{9})$/.exec(local);
  return m ? [local, `+84${m[1]}`, `84${m[1]}`] : [];
}

/** Trigram cần ≥ 3 ký tự mới dùng được index; ngắn hơn thì tra trước chỉ tốn thêm một lượt quét users. */
export const ADMIN_SEARCH_MIN_TRGM_LENGTH = 3;
/** Khớp nhiều khách hơn mức này (tìm quá chung) thì giữ lọc theo quan hệ để không cắt bớt kết quả. */
export const ADMIN_SEARCH_USER_CAP = 1000;

/**
 * Id khách khớp chuỗi tìm (SĐT hoặc tên), tra bằng index trigram trên users. undefined = chuỗi quá ngắn hoặc quá chung (khớp
 * nhiều hơn ADMIN_SEARCH_USER_CAP khách): người gọi bỏ nhánh "theo khách" thay vì cắt bớt kết quả. Dùng chung cho ô tìm của
 * danh sách đơn, đổi/trả và hoàn tiền.
 */
export async function findSearchUserIds(prisma: Pick<PrismaService, 'user'>, search?: string, exactPhoneOnly = false): Promise<string[] | undefined> {
  const s = normalizeAdminOrderSearch(search);
  if (!s || s.length < ADMIN_SEARCH_MIN_TRGM_LENGTH) return undefined;
  const like = escapePrismaLike(s);
  const folded = foldVietnamese(s);
  const rows = await prisma.user.findMany({
    where: {
      OR: [
        ...userPhoneClauses(s, exactPhoneOnly),
        { fullName: { contains: like, mode: 'insensitive' } },
        ...(folded.length >= ADMIN_SEARCH_MIN_TRGM_LENGTH ? [{ fullNameSearch: { contains: escapePrismaLike(folded) } }] : []),
      ],
    },
    select: { id: true },
    take: ADMIN_SEARCH_USER_CAP + 1,
  });
  return rows.length > ADMIN_SEARCH_USER_CAP ? undefined : rows.map((r) => r.id);
}

/** Mã đơn gõ ở ô tìm (thường, hoa) về các dạng có thể lưu, để tra theo index của cột mã (so khớp đúng, không quét bảng). */
export function orderCodeVariants(search: string): string[] {
  return [...new Set([search, search.toUpperCase()])];
}

export function recyclingAttentionWhere(): Prisma.OrderWhereInput {
  return {
    hasRecyclingPickup: true,
    OR: [
      {
        gomdonStatus: { in: [...RECYCLING_ATTENTION_NO_WAYBILL_STATUSES] },
        status: { notIn: [...SHIPPED_OR_CLOSED_ORDER_STATUSES] },
        // Kho đã giao bằng hãng khác (Pancake ghi mã vận đơn của hãng đó) → việc tạo vận đơn tay đã xong.
        // Mã do Gomdon ghi luôn kèm shippingPartner = BestExpress.
        OR: [{ shippingCode: null }, { shippingPartner: GOMDON_CARRIER }],
      },
      {
        gomdonStatus: { in: [...RECYCLING_ATTENTION_RETURN_CODES] },
        status: { notIn: [...ENDED_ORDER_STATUSES] },
      },
      {
        gomdonStatus: { in: [...RECYCLING_ATTENTION_OPEN_ONLY_CODES] },
        status: { notIn: [...CLOSED_ORDER_STATUSES] },
      },
      {
        gomdonCancelStatus: { in: [...RECYCLING_ATTENTION_CANCEL_STATUSES] },
        // Admin đã bấm "Đã xử lý tay" → rời hàng đợi. (`not` của Prisma loại cả NULL → ghi rõ nhánh null.)
        OR: [{ gomdonStatus: null }, { gomdonStatus: { not: GOMDON_STATE.MANUAL_HANDLED } }],
      },
      // Báo động Gomdon chưa ai xử lý (gomdon-alert.service.ts) — gồm các ca trạng thái vận đơn trông bình
      // thường nhưng nguy hiểm: Gomdon tự gắn vận đơn cho đơn đã báo "tạo tay", Pancake gắn vận đơn hãng khác.
      { gomdonAlerts: { some: { resolvedAt: null } } },
    ],
  };
}

const VN_OFFSET_MS = 7 * 3_600_000;
const vnDayStart = (key: string) => new Date(Date.parse(`${key}T00:00:00.000Z`) - VN_OFFSET_MS);
const MINUTE_MS = 60_000;

/** Mốc "YYYY-MM-DD" (cả ngày) hoặc "YYYY-MM-DDTHH:mm" (một phút) giờ VN → [đầu, cuối) tính bằng ms UTC. */
function vnBoundMs(bound: string): { start: number; end: number } {
  const [day, time] = bound.split('T');
  const dayStart = vnDayStart(day!).getTime();
  if (!time) return { start: dayStart, end: dayStart + 24 * 3_600_000 };
  const [h, m] = time.split(':').map(Number);
  const start = dayStart + (h! * 60 + m!) * MINUTE_MS;
  return { start, end: start + MINUTE_MS };
}

/**
 * Khoảng đặt đơn giờ VN. Mỗi đầu là ngày ("YYYY-MM-DD": từ 00:00, hết 24:00 của ngày đó) hoặc ngày kèm giờ ("YYYY-MM-DDTHH:mm": từ đầu phút đó,
 * hết cuối phút đó), nên "12/12 từ 20:00 đến 22:00" lấy trọn phút 22:00. Thiếu một đầu thì để mở.
 */
export function vnDayRange(from?: string, to?: string): Prisma.DateTimeFilter | undefined {
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: new Date(vnBoundMs(from).start) } : {}),
    ...(to ? { lt: new Date(vnBoundMs(to).end) } : {}),
  };
}

/** Điều kiện lọc danh sách đơn admin — search và bộ lọc thu gom ghép bằng AND (cả hai đều có OR riêng). */
export function buildAdminOrderWhere(f: AdminOrderFilter): Prisma.OrderWhereInput {
  const and: Prisma.OrderWhereInput[] = [];
  if (f.status) and.push({ status: f.status as never });
  const s = normalizeAdminOrderSearch(f.search);
  if (s) {
    const like = escapePrismaLike(s);
    const folded = escapePrismaLike(foldVietnamese(s));
    const byUser: Prisma.OrderWhereInput[] = f.searchUserIds
      ? f.searchUserIds.length > 0
        ? [{ userId: { in: f.searchUserIds } }]
        : []
      : [
          ...userPhoneClauses(s, f.exactPhoneOnly === true).map((user) => ({ user })),
          { user: { fullName: { contains: like, mode: 'insensitive' as const } } },
          ...(folded ? [{ user: { fullNameSearch: { contains: folded } } }] : []),
        ];
    and.push({
      OR: [
        { code: { contains: like, mode: 'insensitive' } },
        { gomdonPartnerCode: { contains: like, mode: 'insensitive' } },
        // Mã vận đơn hãng (GHN/GHTK...) Pancake ghi về, và mã đơn bên kho Pancake (CSKH tra từ Pancake POS).
        { shippingCode: { contains: like, mode: 'insensitive' } },
        { pancakeOrderId: s },
        // Người nhận khác chủ tài khoản (đơn tặng, CTV lên hộ): tên không dấu theo cột trigger giữ đồng bộ.
        ...(folded ? [{ recipientSearch: { contains: folded } }] : []),
        ...(f.searchOrderIds && f.searchOrderIds.length > 0 ? [{ id: { in: f.searchOrderIds } }] : []),
        ...byUser,
      ],
    });
  }
  const created = vnDayRange(f.from, f.to);
  if (created) and.push({ createdAt: created });
  if (f.recycling === 'attention') and.push(recyclingAttentionWhere());
  else if (f.recycling === 'all') and.push({ hasRecyclingPickup: true });
  if (f.invoice) and.push(INVOICE_STATUS_WHERE[f.invoice]);
  if (f.pancake === 'attention') and.push({ pancakeAttentionAt: { not: null } });
  else if (f.pancake === 'unsynced') and.push(pancakeUnsyncedWhere());
  if (f.kind) and.push(ORDER_KIND_WHERE[f.kind]);
  if (f.payment) and.push({ paymentStatus: f.payment });
  if (f.platform) and.push({ platform: f.platform });
  if (f.queue === 'bank_transfer_to_confirm') and.push(BANK_TRANSFER_TO_CONFIRM_WHERE);
  else if (f.queue === 'partner_transfer_to_confirm') and.push(PARTNER_TRANSFER_TO_CONFIRM_WHERE);
  else if (f.queue === 'dealer_transfer_to_confirm') and.push(DEALER_TRANSFER_TO_CONFIRM_WHERE);
  else if (f.queue === 'bank_transfer_overdue_cancelled') and.push(BANK_TRANSFER_OVERDUE_CANCELLED_WHERE, { id: { in: f.overdueCancelledIds ?? [] } });
  else if (f.queue === 'to_pack') and.push(ORDER_TO_PACK_WHERE);
  else if (f.queue === 'stuck') and.push(STUCK_ORDER_WHERE, { id: { in: f.stuckIds ?? [] } });
  if (f.guest === 'web') and.push(GUEST_WEB_ORDER_WHERE);
  if (f.paymentUnlinked === 'open') and.push(PAYMENT_UNLINKED_OPEN_WHERE);
  else if (f.paymentUnlinked === 'closed') and.push(PAYMENT_UNLINKED_CLOSED_WHERE);
  if (f.referrerUserId) and.push({ referrerUserId: f.referrerUserId });
  if (f.userId) and.push({ userId: f.userId });
  if (f.storefrontId) and.push({ storefrontId: f.storefrontId });
  if (f.flash === 'only') and.push(FLASH_ORDER_WHERE);
  if (f.entrySource) and.push({ firstTouchSource: f.entrySource === NO_ENTRY_SOURCE ? null : f.entrySource });
  if (and.length === 0) return {};
  return and.length === 1 ? and[0]! : { AND: and };
}
