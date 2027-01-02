import { safeErrorText } from '../../../common/prisma-log-safe';
import { createHash } from 'node:crypto';
import { INCLUDE_DELETED } from '../../../prisma/soft-delete';
import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import type { Order, OrderItem, PaymentMethod, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { PancakeClient } from './pancake.client';
import { pancakePaidAmount } from './pancake-payment.util';
import type { PancakeCreateOrderResponse, PancakeOrderDTO, PancakeOrderTagRef, PancakeUpdateOrderBody } from './pancake.types';
import { QUEUE_PANCAKE_PUSH } from '../../../jobs/queues';
import { SystemConfigService } from '../../system-config/system-config.service';
import { loadGomdonConfig, DEFAULT_GOMDON_WEIGHT_FALLBACK } from '../gomdon/gomdon-config';
import { recyclingWeight } from '../gomdon/gomdon-weight';
import { GOMDON_STATE, isGomdonPayable } from '../gomdon/gomdon-status';
import { GOMDON_ALERT_KIND, GomdonAlertService, PANCAKE_ALERT_TEMPLATE } from '../gomdon/gomdon-alert.service';
import { isPrepaidMethod, orderStatusLabelVi } from '../../orders/order-transition';
import { resolveDealerRecipient } from '../../dealer/dealer-recipient';
import { DEALER_AWAITING_STOCK_WHERE, isDealerAwaitingStock } from '../../dealer/dealer-awaiting-stock';
import { isMerchantFulfilledOrder, isPancakeFulfilledLine, TUBU_FULFILLED_ORDER_WHERE } from './pancake-fulfilment';
import {
  buildPancakeOrderBody,
  isPancakePrepaid,
  PANCAKE_PAYMENT_TAG,
  pancakePaymentState,
  recyclingNoteDetail,
  giftNoteSegment,
  type PancakeLinePredicate,
  type PancakeRecipient,
} from './pancake-order-body';
import {
  extractPancakeOrderId,
  isPancakeCancelled,
  isPancakeHandedOver,
  PANCAKE_ORDER_STATUS,
  PancakeApiError,
  PancakeCancelRefusedError,
  PancakeOrderDataError,
  PancakePushBusyError,
  PancakePushSettlingError,
  pancakeErrorText,
  pancakeOrderHasCode,
  pancakeOrderIdOf,
} from './pancake-outbound';
import { CRON_TZ } from '../../../common/cron-tz';
import { PANCAKE_DELETE } from '../../orders/order-delete';
import {
  enqueuePancakeCancel,
  enqueuePancakeCodSwitch,
  enqueuePancakeCustomerEdit,
  enqueuePancakePayment,
  enqueuePancakePush,
  enqueuePancakeStaffNote,
  PANCAKE_JOB_PUSH,
  removeFailedPancakePush,
} from './pancake-queue';
import { switchedFromTransfer } from '../../orders/cod-switch';
import { orderEditHistoryWhere, snapshotOf } from '../../orders/order-customer-edit';
import { classifyPushError, isPushFailureSettled, keepsPriorKind, kindAfterFailure, PUSH_ERROR_KIND, PUSH_RETRY, storedErrorText, type PushErrorKind } from './pancake-push-error';
import { withQueueTimeout } from '../../../jobs/queue-timeout';
import { pancakeStaffNoteEnabled, pancakeStaffNoteSegment, staffNoteCustomerOf } from './pancake-staff-note';
import {
  BULK_RETRY_BUDGET_MS,
  BULK_RETRY_WHERE,
  bulkRetryMessage,
  bulkRetryRefusal,
  bulkRetryUncheckedMessage,
  type BulkRetryResult,
} from './pancake-bulk-retry';
import {
  ATTENTION_CANCEL_PENDING,
  ATTENTION_COD_SWITCH_PENDING,
  ATTENTION_CUSTOMER_EDIT_MONEY_CHECK,
  ATTENTION_CUSTOMER_EDIT_PENDING,
  ATTENTION_PAYMENT_PENDING,
  ATTENTION_PUSH_FAILED,
  ATTENTION_PUSH_RETRYING,
  ATTENTION_SEPARATOR,
  ATTENTION_SETTLED_BY_CANCEL,
  ATTENTION_TOTAL_MISMATCH,
  clearPancakeAttention,
  flagPancakeAttention,
  removeAttentionReasonsByPrefix,
  writePancakeAttention,
} from './pancake-attention';
import {
  firstMoneyAlert,
  forgetMoneyAlerts,
  hasPancakeMoney,
  pancakeCodLeft,
  pancakeDueText,
  pancakeMoneyMismatch,
  pancakeMoneyMismatchReason,
  pancakeMoneySettled,
  pancakeTotalCheckEnabled,
  underpaidAlreadyTellsDue,
  type PancakeMoneyExpected,
  type PancakeMoneyMismatch,
} from './pancake-total';
import { touchOrderMirror } from '../mss/mss-order-mirror.touch';
import { isAwaitingZaloCod } from '../../orders/zalo-cod-hold';

export { PANCAKE_TAG_GOMDON, PANCAKE_TAG_RECYCLING } from './pancake-order-body';

/** Trạng thái đẩy đơn (Order.pancakePushStatus). */
export const PANCAKE_PUSH = {
  WAITING_PAYMENT: 'WAITING_PAYMENT',
  WAITING_STOCK: 'WAITING_STOCK',
  PENDING: 'PENDING',
  PUSHING: 'PUSHING',
  SYNCED: 'SYNCED',
  FAILED: 'FAILED',
  NOT_CONFIGURED: 'NOT_CONFIGURED',
  SKIPPED: 'SKIPPED',
  STALE: 'STALE',
} as const;

/** Kết quả huỷ bên Pancake (Order.pancakeCancelStatus). */
export const PANCAKE_CANCEL = {
  PENDING: 'PENDING',
  CANCELLED: 'CANCELLED',
  NOT_FOUND: 'NOT_FOUND',
  TOO_LATE: 'TOO_LATE',
  FAILED: 'FAILED',
} as const;

/** Mở đầu pancakeSyncError khi Pancake trả lời và từ chối lệnh huỷ (khác mất kết nối): cron thử lại thưa hơn. */
export const PANCAKE_CANCEL_REFUSED_PREFIX = 'Pancake từ chối lệnh huỷ: ';

/** Trạng thái đơn Tubu còn được tự đẩy sang kho: chưa rời kho, chưa kết thúc. */
export const PANCAKE_PUSHABLE_STATUSES = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED'] as const;

/**
 * Điều kiện ghi "đơn chưa STALE". STALE (quá cửa sổ tự đẩy, kho có thể đã giao tay) chỉ rời bằng hai đường: đẩy thành công
 * (`saveCreated` → SYNCED) và "Đẩy lại" của admin (`retryPushByAdmin` → PENDING). Mọi câu ghi `pancakePushStatus` khác phải mang điều kiện
 * này (hoặc bỏ trường trạng thái khi đơn STALE): đọc-rồi-ghi không đủ, vì markOverdue/markStale chen vào giữa lúc lượt đẩy đang bay.
 */
export const NOT_STALE_WHERE: Prisma.OrderWhereInput = {
  OR: [{ pancakePushStatus: null }, { pancakePushStatus: { not: PANCAKE_PUSH.STALE } }],
};

/**
 * Điều kiện "không lượt đẩy nào đang giữ quyền": không PUSHING, hoặc PUSHING đã quá `PUSH_LEASE_MS` (tiến trình đẩy đã chết). Một luật cho claim
 * (claim CÓ điều kiện này: lấy lease chính là câu ghi mang nó), câu ghi lỗi của job (markPushFailure), markOverdue, "Đẩy lại" của admin, ghi trạng
 * thái cổng/cấu hình (setPushStatus, NOT_CONFIGURED) và câu đóng dấu của probeConfigBlocked. Ghi đè PUSHING còn hạn thuê là mở khoá cho lượt thứ hai:
 * nó claim được và đi tiếp. Lease chỉ chặn hai lượt chạy CÙNG LÚC; chặn hai lần GỬI lệnh tạo đơn là việc của dấu gửi (SEND_SETTLE_MS, sendWindowOpenWhere).
 * Chỉ ba loại câu ghi `pancakePushStatus` bỏ điều kiện này, mỗi loại có lý do:
 *  - `saveCreated`: SYNCED là kết cục thật của lượt tạo đơn, ghi lên mọi trạng thái (chỉ cần chưa có mã);
 *  - `markStale`: STALE chặn mọi claim chứ không mở khoá;
 *  - hai câu của CHÍNH lượt giữ lease, ghim token `pancakeLastAttemptAt` (mốc lượt đó ghi lần cuối) thay cho điều kiện này: nhả về PENDING khi thua
 *    CAS dấu gửi (releaseSettling) và ghi lỗi cuối lượt (writeAttemptError). Lượt đã mất quyền thì token không khớp và câu ghi hụt.
 */
export function pushLeaseFreeWhere(now: Date = new Date()): Prisma.OrderWhereInput {
  return {
    OR: [
      { pancakePushStatus: null },
      { pancakePushStatus: { not: PANCAKE_PUSH.PUSHING } },
      { pancakeLastAttemptAt: null },
      { pancakeLastAttemptAt: { lt: new Date(now.getTime() - PancakeOrderService.PUSH_LEASE_MS) } },
    ],
  };
}

/**
 * Điều kiện "cửa sổ chờ gửi đã mở": đơn chưa có dấu gửi (`pancakePushClaimedAt`), hoặc dấu cũ hơn `SEND_SETTLE_MS`. Câu `updateMany` mang điều kiện
 * này là phép CAS đóng dấu trước MỖI lệnh tạo đơn: hai lượt cùng đóng dấu thì chỉ một lượt thắng, không phụ thuộc hạn thuê quyền đẩy.
 */
export function sendWindowOpenWhere(at: Date = new Date()): Prisma.OrderWhereInput {
  return {
    OR: [{ pancakePushClaimedAt: null }, { pancakePushClaimedAt: { lt: new Date(at.getTime() - PancakeOrderService.SEND_SETTLE_MS) } }],
  };
}

/**
 * Trạng thái Pancake còn trước đóng gói (pancake-status.map.ts): Mới, Chờ xác nhận, Chờ hàng, Đã đặt hàng, Đã xác nhận. Từ "Chờ in" (12) trở đi
 * kho đã bắt đầu: sửa địa chỉ lúc này có thể ra nhãn sai. Không đọc được trạng thái (không còn đơn, mã lạ) cũng coi là đã bắt đầu.
 */
const PANCAKE_BEFORE_PACKING: ReadonlySet<string> = new Set(['0', '17', '11', '20', '1']);
export const isPancakeBeforePacking = (status: unknown): boolean =>
  status !== null && status !== undefined && PANCAKE_BEFORE_PACKING.has(String(status).trim());

/**
 * Dấu vân tay phần khách tự sửa được của đơn (ảnh chụp địa chỉ đã chuẩn hoá + ghi chú): job `customer-edit` so trước/sau PUT để biết khách vừa sửa
 * thêm, `saveCreated` so đơn lúc dựng thân với đơn lúc lưu mã để biết thân vừa gửi đã cũ.
 */
export function editFingerprint(order: Pick<Order, 'shippingAddress' | 'note'>): string {
  const note = (order.note ?? '').trim() || null;
  return createHash('sha256').update(JSON.stringify([snapshotOf(order.shippingAddress), note])).digest('hex');
}

const digitsTail = (s: string | null | undefined): string => (s ?? '').replace(/\D/g, '').slice(-9);

/**
 * Đơn Pancake đọc lại sau PUT có mang địa chỉ mới không: đúng phường/xã (mã), đúng SĐT người nhận, và địa chỉ chữ chứa số nhà. Trả lý do lệch, null
 * khi khớp. Pancake không trả `shipping_address` cũng là lệch: không chứng minh được kho đã có địa chỉ mới.
 */
export function customerEditMismatch(found: PancakeOrderDTO | null, order: Pick<Order, 'shippingAddress'>): string | null {
  const want = snapshotOf(order.shippingAddress);
  const sa = found?.shipping_address;
  if (!sa) return 'Pancake không trả địa chỉ giao khi đọc lại';
  const lines = [sa.full_address, sa.address].map((s) => (s ?? '').normalize('NFC').toLowerCase());
  const street = want.street.normalize('NFC').toLowerCase();
  if (want.wardCode && String(sa.commune_id ?? '') !== want.wardCode) return 'phường/xã trên Pancake khác đơn Tubu';
  if (digitsTail(sa.phone_number) !== digitsTail(want.phone)) return 'SĐT người nhận trên Pancake khác đơn Tubu';
  if (street && !lines.some((l) => l.includes(street))) return 'số nhà trên Pancake khác đơn Tubu';
  return null;
}

/** Đọc lại tiền sau lệnh tạo/sửa đơn: thử lại một lần, để một nhịp chập của Pancake không thành tin báo cho mọi nhân viên kho. */
const MONEY_READ_ATTEMPTS = 2;
const MONEY_READ_RETRY_MS = 500;
const CUSTOMER_EDIT_MONEY_KEYS = ['cod', 'transfer_money', 'shipping_fee'] as const;

/** Tiền Pancake trả về (số hoặc chuỗi số) thành số; vắng, rỗng hay không phải số thì null. Dùng chung với bản dò chỉ đọc `pancake-self-edit-probe`. */
export const moneyOf = (v: unknown): number | null => {
  if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Tiền trên đơn Pancake đổi giữa lần đọc trước PUT và lần đọc sau PUT của job khách tự sửa (PUT không gửi tiền, nên lệch là Pancake tự tính lại
 * khi đổi địa chỉ). Trả chuỗi lệch kiểu `cod 230.000đ→0đ`, null khi khớp. Chỉ so khoá mà cả hai lần đọc đều có số: thiếu trường không chứng
 * minh được có lệch.
 */
export function customerEditMoneyDrift(before: PancakeOrderDTO | null, after: PancakeOrderDTO | null): string | null {
  const drift: string[] = [];
  for (const key of CUSTOMER_EDIT_MONEY_KEYS) {
    const was = moneyOf(before?.[key]);
    const now = moneyOf(after?.[key]);
    if (was === null || now === null || was === now) continue;
    drift.push(`${key} ${was.toLocaleString('vi-VN')}đ→${now.toLocaleString('vi-VN')}đ`);
  }
  return drift.length ? drift.join(', ') : null;
}

const VN_CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: CRON_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const vnClock = (d: Date): string => VN_CLOCK.format(d);

/** MỘT câu cho "đang được đẩy sang Pancake": lời từ chối 400 của `retryDecision` và 409 của `retryPushByAdmin`. */
export const pushInFlightMessage = (code: string): string => `Đơn ${code} đang được đẩy sang Pancake — chờ ít phút rồi tải lại.`;

/** Lời chờ khi đơn vừa được gửi lệnh tạo (chưa rõ kết quả): dùng cho lỗi chờ của pushOrder và 409 của "Đẩy lại". Giờ Việt Nam. */
export const sendSettlingMessage = (code: string, sentAt: Date): string =>
  `Đơn ${code} vừa được gửi sang Pancake lúc ${vnClock(sentAt)}, Pancake có thể đang tạo đơn. Thử lại sau ${vnClock(new Date(sentAt.getTime() + PancakeOrderService.SEND_SETTLE_MS))}.`;

/**
 * MERCHANT = đơn gian hàng đối tác tự giao (D4): không thuộc kho Tubu, không bao giờ lên Pancake. WAIT_GOMDON = đơn
 * thu gom đang chờ vận đơn Gomdon (GomdonOrderService đẩy Pancake ngay khi có mã / chốt tạo tay).
 */
export type PancakePushGate = 'PUSH' | 'WAIT_PAYMENT' | 'WAIT_STOCK' | 'WAIT_GOMDON' | 'DEAD' | 'LEFT_WAREHOUSE' | 'MERCHANT';

/**
 * Đơn thu gom mà Gomdon sắp tạo vận đơn: chưa chạy (null), đang gọi Gomdon (CREATING), hay vừa thanh toán xong còn
 * AWAITING_PAYMENT (job tạo vận đơn đã xếp). Đẩy Pancake lúc này là ghi chú "kiểm tra Gomdon / chờ thanh toán"
 * không mã vận đơn, không tag GOMDON — kho dễ đặt vận đơn thứ hai. Chuyển khoản chưa trả thì không chờ: Pancake cần
 * đơn để đối soát, vận đơn chỉ tạo sau khi nhận tiền.
 */
export function awaitsGomdonWaybill(order: {
  hasRecyclingPickup?: boolean | null;
  gomdonOrderId?: string | null;
  gomdonPartnerCode?: string | null;
  gomdonStatus?: string | null;
  paymentMethod: string;
  paymentStatus: string;
}): boolean {
  if (!order.hasRecyclingPickup || order.gomdonOrderId || order.gomdonPartnerCode) return false;
  const status = order.gomdonStatus ?? null;
  if (status === null || status === GOMDON_STATE.CREATING) return true;
  return status === GOMDON_STATE.AWAITING_PAYMENT && isGomdonPayable(order);
}

/**
 * Đơn có được đẩy sang kho lúc này không. Trả trước qua cổng (ZaloPay/VNPay/Ví) chưa PAID thì chờ tiền — kho không
 * cần thấy đơn có thể bị bỏ dở. Chuyển khoản chưa PAID VẪN đẩy (kèm "CHỜ CHUYỂN KHOẢN"): Pancake đối soát tài
 * khoản ngân hàng theo nội dung CK = mã đơn, cần có đơn để khớp (bank-transfer.service.ts). Đơn đại lý còn hàng đặt
 * trước thì chờ đủ hàng dù đã thanh toán (dealer-awaiting-stock.ts).
 */
export function pancakePushGate(order: {
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  type: string;
  fulfiller?: string | null;
  hasRecyclingPickup?: boolean | null;
  gomdonOrderId?: string | null;
  gomdonPartnerCode?: string | null;
  gomdonStatus?: string | null;
  items: { backorderedQty?: number | null }[];
}): PancakePushGate {
  if (isMerchantFulfilledOrder(order)) return 'MERCHANT';
  if (order.status === 'CANCELLED' || order.status === 'RETURNED') return 'DEAD';
  if (!(PANCAKE_PUSHABLE_STATUSES as readonly string[]).includes(order.status)) return 'LEFT_WAREHOUSE';
  if (isDealerAwaitingStock(order)) return 'WAIT_STOCK';
  if (order.paymentStatus !== 'PAID' && isPrepaidMethod(order.paymentMethod) && order.paymentMethod !== 'BANK_TRANSFER') {
    return 'WAIT_PAYMENT';
  }
  if (isAwaitingZaloCod(order)) return 'WAIT_PAYMENT';
  if (awaitsGomdonWaybill(order)) return 'WAIT_GOMDON';
  return 'PUSH';
}

export type PushRetryDecision =
  | { kind: 'NOW' }
  /** Chưa nhận vì đơn đang chờ việc khác; `waitingFor` là việc đó. Đủ điều kiện thì nhận. */
  | { kind: 'WAIT'; refusal: string; waitingFor: string }
  | { kind: 'NEVER'; refusal: string };

/**
 * "Đẩy lại Pancake" của admin có nhận đơn này không, chỉ theo trạng thái của chính đơn. MỘT nguồn cho `retryPushByAdmin` (lời từ chối),
 * lời nhắc đơn STALE vừa thanh toán (`syncPayment`) và cờ `pancakeRetry` trên danh sách đơn của admin (web không tự suy lại từ cột).
 *  - NOW: nhận.
 *  - WAIT: đơn đang chờ khách trả tiền / đủ hàng đặt trước / vận đơn Gomdon; hệ thống hoặc người làm xong việc đó thì nhận.
 *  - NEVER: đã có trên Pancake, đối tác tự giao, đã huỷ/trả, đã rời kho (đẩy là kho giao lần hai).
 */
export function pushRetryGateDecision(
  order: Parameters<typeof pancakePushGate>[0] & { code: string; pancakeOrderId?: string | null },
): PushRetryDecision {
  if (order.pancakeOrderId) return { kind: 'NEVER', refusal: `Đơn ${order.code} đã có trên Pancake (#${order.pancakeOrderId}).` };
  const gate = pancakePushGate(order);
  switch (gate) {
    case 'PUSH':
      return { kind: 'NOW' };
    case 'MERCHANT':
      return { kind: 'NEVER', refusal: `Đơn ${order.code} do gian hàng đối tác tự giao — không đẩy sang kho Pancake.` };
    case 'DEAD':
      return { kind: 'NEVER', refusal: `Đơn ${order.code} đã huỷ/trả, không đẩy sang kho.` };
    case 'LEFT_WAREHOUSE':
      return {
        kind: 'NEVER',
        refusal: `Đơn ${order.code} đã ở trạng thái «${orderStatusLabelVi(order.status)}» — không đẩy để tránh kho giao lần hai.`,
      };
    case 'WAIT_PAYMENT':
      if (isAwaitingZaloCod(order)) {
        return { kind: 'WAIT', waitingFor: 'khách xác nhận trong Zalo', refusal: `Đơn ${order.code} chưa được khách xác nhận trong Zalo — sẽ tự đẩy khi khách xác nhận.` };
      }
      return {
        kind: 'WAIT',
        waitingFor: 'khách thanh toán',
        refusal: `Đơn ${order.code} trả trước (${PAYMENT_METHOD_LABEL_VI[order.paymentMethod as PaymentMethod] ?? order.paymentMethod}) chưa thanh toán — sẽ tự đẩy khi khách trả tiền.`,
      };
    case 'WAIT_STOCK':
      return {
        kind: 'WAIT',
        waitingFor: 'đủ hàng đặt trước',
        refusal: `Đơn ${order.code} còn hàng đặt trước chưa về đủ — hệ thống tự đẩy sang kho khi đủ hàng.`,
      };
    case 'WAIT_GOMDON':
      return {
        kind: 'WAIT',
        waitingFor: 'vận đơn Gomdon',
        refusal: `Đơn thu gom ${order.code} đang chờ tạo vận đơn Gomdon — hệ thống tự đẩy sang kho kèm mã vận đơn (quá 60 phút thì đẩy kèm cảnh báo tạo tay).`,
      };
  }
}

/**
 * Lời nhắc "Cần xử lý Pancake" của đơn STALE theo ĐÚNG quyết định của "Đẩy lại" (`pushRetryGateDecision` + môi trường): MỘT hàm cho
 * `syncPayment` (khách vừa trả tiền) và `markPushFailure` (lượt đang bay lỗi muộn). `because` là lý do đang nhắc. Mở đầu bằng
 * ATTENTION_PUSH_FAILED để đẩy thành công và đường huỷ (ATTENTION_SETTLED_BY_CANCEL) tự gỡ nhắc như lời đẩy lỗi khác.
 * NEVER → null: admin không đẩy lại được (đã huỷ/rời kho/đối tác tự giao), đẩy là kho giao lần hai nên không có gì để bảo bấm.
 */
export function staleReminder(decision: PushRetryDecision, because: string): string | null {
  if (decision.kind === 'NEVER') return null;
  const head = `${ATTENTION_PUSH_FAILED} (quá hạn tự đẩy) — ${because}`;
  const check = 'kiểm tra kho đã giao tay chưa; chưa thì bấm "Đẩy lại Pancake".';
  return decision.kind === 'NOW'
    ? `${head}: ${check}`
    : `${head}, nhưng đơn đang chờ ${decision.waitingFor} nên CHƯA bấm "Đẩy lại Pancake" lúc này. Khi đủ điều kiện: ${check}`;
}

type OrderWithItems = Order & { items: OrderItem[] };

/** Đơn cũ trước cột trạng thái huỷ: có dấu vết đã (có thể) lên Pancake thì phải huỷ bên đó. */
export function mayExistOnPancake(order: Pick<Order, 'pancakeOrderId' | 'pancakePushClaimedAt'>): boolean {
  return Boolean(order.pancakeOrderId || order.pancakePushClaimedAt);
}

/** Nhãn phương thức thanh toán trong lời báo lỗi admin; Record đầy đủ theo enum để thêm phương thức mới thì tsc buộc điền. */
const PAYMENT_METHOD_LABEL_VI: Record<PaymentMethod, string> = {
  COD: 'COD',
  ZALOPAY: 'ZaloPay',
  VNPAY: 'VNPAY',
  BANK_TRANSFER: 'chuyển khoản',
  WALLET: 'ví Tubu',
  XU: 'Xu',
};

function isTagsRejection(err: unknown): boolean {
  return err instanceof PancakeApiError && !err.transient && /Pancake (?:trả 4\d\d\b|từ chối\b).*\btags\b/is.test(err.message);
}

/**
 * Đẩy đơn local → Pancake (Build Spec §8.3) và các cập nhật sau đó (đã thanh toán, huỷ).
 *
 * Chống tạo đơn trùng ở kho: ngay trước MỖI POST tạo đơn đóng dấu `pancakePushClaimedAt` bằng CAS (dấu gửi). Trong SEND_SETTLE_MS kể từ
 * dấu, không lượt nào gửi lệnh tạo thứ hai hay tra cứu (lượt thua nhả về PENDING). Lần thử sau cửa sổ mà thấy dấu cũ chưa có `pancakeOrderId`
 * (timeout, mất response, lỗi lưu DB, worker bị kill khi deploy, job bị dọn) thì TRA Pancake theo mã đơn trước, có thì nhận đơn đó, không thì mới tạo.
 * Pancake từ chối dứt khoát (4xx) thì chắc chắn chưa tạo → gỡ dấu. Dấu gửi độc lập với hạn thuê quyền đẩy (PUSH_LEASE_MS), nên lượt chậm hơn
 * hạn thuê cũng không sinh lệnh tạo thứ hai. Vì vậy enqueue lại bao nhiêu lần cũng an toàn (không còn phải giữ job completed làm "chốt chặn").
 */
@Injectable()
export class PancakeOrderService {
  private readonly logger = new Logger(PancakeOrderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: PancakeClient,
    @InjectQueue(QUEUE_PANCAKE_PUSH) private readonly pushQueue: Queue,
    // Optional: chỉ để đọc cân nặng mặc định của Gomdon cho ghi chú thu gom (cùng số với vận đơn).
    @Optional() private readonly systemConfig?: SystemConfigService,
    @Optional() private readonly alerts?: GomdonAlertService,
  ) {}

  /**
   * Hạn thuê quyền đẩy: chỉ ngăn hai lượt chạy CÙNG LÚC (claim) và để lượt của tiến trình đã chết được vào lại. KHÔNG ngăn hai lần gửi lệnh
   * tạo đơn: lượt quá hạn thuê vẫn có thể đang chờ Pancake trả lời, nên chặn gửi trùng là việc của dấu gửi (`pancakePushClaimedAt` + SEND_SETTLE_MS).
   * Dài hơn timeout gọi Pancake (15s).
   */
  static readonly PUSH_LEASE_MS = 60_000;

  /**
   * Trong chừng này kể từ lúc gửi một lệnh tạo đơn, không lượt nào được gửi lệnh tạo thứ hai và cũng không được tra cứu để kết luận "chưa có":
   * Pancake có thể còn đang tạo đơn hoặc chưa đánh chỉ mục để tìm theo mã. Hết cửa sổ mới tra cứu, rồi mới tạo.
   */
  static readonly SEND_SETTLE_MS = 5 * 60_000;

  /** Xếp hàng đẩy đơn (retry + backoff — jobs/queue.module.ts). Gọi lặp an toàn, xem pancake-queue.ts. */
  enqueuePush(orderId: string): Promise<void> {
    return enqueuePancakePush(this.pushQueue, orderId);
  }

  enqueuePayment(orderId: string): Promise<void> {
    return enqueuePancakePayment(this.pushQueue, orderId);
  }

  async enqueueCancel(orderId: string): Promise<void> {
    // Lệnh huỷ được xếp lại (cron, job): gỡ dấu "đẩy lỗi" còn sót của đơn đã huỷ. Đường huỷ thật gỡ ở PancakeSyncHooks.afterLocalCancel.
    await removeFailedPancakePush(this.pushQueue, orderId);
    return enqueuePancakeCancel(this.pushQueue, orderId);
  }

  async pushOrder(orderId: string): Promise<string | null> {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    if (order.pancakeOrderId) return order.pancakeOrderId; // đã đẩy

    const gate = pancakePushGate(order);
    if (gate === 'MERCHANT') return null; // D4: gian hàng đối tác tự giao, không ghi gì lên cột đồng bộ Pancake
    if (gate === 'DEAD') {
      await this.setPushStatus(order.id, PANCAKE_PUSH.SKIPPED);
      // Lần tạo trước có thể đã thành công rồi đơn mới bị huỷ: huỷ luôn bên Pancake (job tra theo mã đơn).
      if (order.status === 'CANCELLED' && order.pancakePushClaimedAt) await this.requestCancel(order);
      await removeFailedPancakePush(this.pushQueue, order.id);
      return null;
    }
    if (gate === 'LEFT_WAREHOUSE') {
      await this.markStale(order, `đơn đã ở trạng thái ${order.status} mà chưa từng lên Pancake`);
      return null;
    }
    if (gate === 'WAIT_PAYMENT') {
      await this.setPushStatus(order.id, PANCAKE_PUSH.WAITING_PAYMENT);
      return null;
    }
    if (gate === 'WAIT_STOCK') {
      await this.setPushStatus(order.id, PANCAKE_PUSH.WAITING_STOCK);
      return null;
    }
    if (gate === 'WAIT_GOMDON') {
      this.logger.log(`Đơn thu gom ${order.code} chờ vận đơn Gomdon — Gomdon đẩy sang Pancake khi có mã.`);
      return null;
    }
    // Quá cửa sổ tự đẩy (markOverdue): không đường tự động nào được đẩy nữa (job thanh toán, Gomdon, cron, hook), vì kho có thể đã giao tay
    // và đẩy tiếp là hai đơn kho. Chỉ "Đẩy lại" của admin (đặt PENDING trước khi xếp job) đưa đơn lên lại.
    if (order.pancakePushStatus === PANCAKE_PUSH.STALE) {
      this.logger.warn(`Đơn ${order.code} đã quá hạn tự đẩy Pancake (STALE): không tự đẩy, chờ admin bấm "Đẩy lại Pancake".`);
      return null;
    }
    if (!this.client.isConfigured()) {
      this.logger.warn(`Pancake chưa cấu hình — đơn ${order.code} giữ trạng thái chờ đồng bộ.`);
      await this.prisma.order.updateMany({
        where: { id: order.id, pancakeOrderId: null, AND: [NOT_STALE_WHERE, pushLeaseFreeWhere()] },
        data: { pancakePushStatus: PANCAKE_PUSH.NOT_CONFIGURED, pancakeSyncError: 'Pancake chưa cấu hình (PANCAKE_API_KEY/SHOP_ID).' },
      });
      return null;
    }

    // D4: chỉ dòng isPancakeFulfilledLine tới kho; mã giả MCH_ / id nội bộ không bao giờ thay mã biến thể Pancake.
    const variations = await this.variationsOf(order);
    const isPancakeLine = this.pancakeLinesOf(variations);
    const pancakeLineCount = order.items.filter(isPancakeLine).length;
    const skipped = order.items.length - pancakeLineCount;
    if (skipped > 0) await this.flagUnpushableLines(order.id, order.code, skipped, pancakeLineCount === 0);
    if (pancakeLineCount === 0) return null;

    const staffNote = await this.buildStaffNote(order);
    const { body, amountDue, paymentSynced, tagNames } = buildPancakeOrderBody(order, {
      recipient: await this.recipientOf(order),
      variations,
      onDealerCredit: await this.isOnDealerCredit(order),
      recyclingNote: await this.buildRecyclingNote(order),
      giftNote: await this.buildGiftNote(order),
      staffNote,
      isPancakeLine,
    });
    const tags = await this.client.resolveOrderTags(tagNames);
    if (tags.length > 0) body.tags = tags;

    // Giữ quyền đẩy (một tiến trình một lúc): job push, job thanh toán và cron có thể cùng chạm một đơn. Tiến trình
    // chết giữa chừng để lại PUSHING — quá PUSH_LEASE_MS thì lần sau được vào lại; còn được gửi lệnh tạo hay không do dấu gửi quyết (bên dưới).
    const now = new Date();
    const claim = await this.prisma.order.updateMany({
      where: {
        id: order.id,
        pancakeOrderId: null,
        ...TUBU_FULFILLED_ORDER_WHERE,
        status: { in: [...PANCAKE_PUSHABLE_STATUSES] },
        NOT: DEALER_AWAITING_STOCK_WHERE,
        // Cùng luật với chặn STALE ở trên, nhưng nguyên tử: đơn vừa bị markOverdue giữa lúc đọc và claim không được claim.
        AND: [pushLeaseFreeWhere(now), NOT_STALE_WHERE],
      },
      data: {
        pancakePushStatus: PANCAKE_PUSH.PUSHING,
        pancakePushAttempts: { increment: 1 },
        pancakeLastAttemptAt: now,
      },
    });
    if (claim.count === 0) {
      const current = await this.prisma.order.findUniqueOrThrow({ where: { id: order.id }, include: { items: true } });
      if (current.pancakeOrderId) return current.pancakeOrderId;
      if (current.pancakePushStatus === PANCAKE_PUSH.STALE) return null;
      if (pancakePushGate(current) !== 'PUSH') return this.pushOrder(order.id);
      throw new PancakePushBusyError(`Đơn ${order.code} đang được đẩy sang Pancake bởi tiến trình khác — thử lại sau.`);
    }

    // Dấu gửi: ngay trước MỖI lệnh tạo đơn (kể cả lần gửi lại không thẻ) đóng dấu `pancakePushClaimedAt` bằng CAS, và trong một cửa sổ
    // SEND_SETTLE_MS chỉ một lượt thắng, bất kể hạn thuê quyền đẩy: lượt quá hạn thuê vẫn có thể đang chờ Pancake trả lời. Thua thì không gửi,
    // không tra cứu (Pancake chưa chắc đã tra được lệnh vừa gửi) và nhả quyền về PENDING. Dấu cũ đọc ở đây an toàn: ta đang giữ quyền đẩy,
    // và CAS bên dưới ghim cả `pancakeLastAttemptAt` của lượt này nên lượt khác không chen vào giữa.
    let fence = now;
    const prior = await this.prisma.order.findUnique({ where: { id: order.id }, select: { pancakePushClaimedAt: true } });
    const priorStamp = prior?.pancakePushClaimedAt ?? null;
    const stamp = new Date();
    const stamped = await this.prisma.order.updateMany({
      where: { id: order.id, pancakeOrderId: null, pancakePushStatus: PANCAKE_PUSH.PUSHING, pancakeLastAttemptAt: fence, ...sendWindowOpenWhere(stamp) },
      data: { pancakePushClaimedAt: stamp, pancakeLastAttemptAt: stamp },
    });
    if (stamped.count === 0) {
      await this.releaseSettling(order, fence);
      throw new PancakePushSettlingError(
        priorStamp ? sendSettlingMessage(order.code, priorStamp) : `Đơn ${order.code}: lượt đẩy khác đang giữ quyền gửi sang Pancake — thử lại sau.`,
      );
    }
    let sendStamp = stamp;
    fence = stamp;

    let pancakeOrderId: string | null;
    let created: PancakeCreateOrderResponse;
    const money: PancakeMoneyExpected = { total: amountDue, shippingFee: body.shipping_fee, cod: body.cod ?? null };
    try {
      // Dấu cũ đã quá cửa sổ (lệnh tạo trước chưa rõ kết quả) → tra theo mã đơn, có thì nhận đơn đó thay vì tạo thêm.
      if (priorStamp !== null) {
        const found = await this.findOnPancake(order);
        if (found) {
          const adopted = await this.adopt(order, found);
          await this.refreshNoteIfWaybillChanged(order);
          // Đơn do lần thử trước tạo có thể chưa biết khách đã trả tiền (job thanh toán lo tiếp): chỉ báo khi COD cao hơn cả đơn.
          await this.verifyPancakeMoney(order, adopted, { ...money, cod: amountDue }, { codRule: 'over', dueKnown: body.cod === amountDue });
          return adopted;
        }
      }
      created = await this.withTagFallback(
        body,
        (b) => this.client.createOrder(b),
        // Gửi lại không thẻ là lệnh tạo thứ hai: CAS theo dấu của chính lượt này, dấu đã sang lượt khác thì không gửi.
        async () => {
          const restamp = new Date();
          const again = await this.prisma.order.updateMany({
            where: { id: order.id, pancakeOrderId: null, pancakePushStatus: PANCAKE_PUSH.PUSHING, pancakeLastAttemptAt: fence, pancakePushClaimedAt: sendStamp },
            data: { pancakePushClaimedAt: restamp, pancakeLastAttemptAt: restamp },
          });
          if (again.count === 0) throw new PancakePushSettlingError(`Đơn ${order.code}: dấu gửi đã sang lượt khác — không gửi lại không thẻ.`);
          sendStamp = restamp;
          fence = restamp;
        },
      );
      pancakeOrderId = extractPancakeOrderId(created);
    } catch (err) {
      if (err instanceof PancakePushSettlingError) throw err;
      // Từ chối dứt khoát → Pancake chắc chắn chưa tạo: gỡ dấu của chính lượt này để lần sau không phải tra cứu. Dấu cũ chưa rõ kết quả (đã phải tra
      // theo mã trước khi tạo) thì giữ. Mọi câu ghi cuối lượt ghim token `fence`: lượt đã mất quyền (quá hạn thuê, lượt khác claim) không ghi gì.
      const definite = err instanceof PancakeApiError && !err.transient;
      if (definite && priorStamp === null) await this.clearSendStamp(order.id, sendStamp, fence);
      await this.writeAttemptError(order.id, err, { pancakePushStatus: PANCAKE_PUSH.PENDING }, fence);
      throw err;
    }
    if (!pancakeOrderId) {
      // Không rõ đơn đã tạo chưa — giữ mốc, lần thử sau tra theo mã đơn (không tạo mù thêm đơn).
      const err = new PancakeApiError(`Pancake không trả mã đơn khi tạo đơn ${order.code}.`, true);
      await this.writeAttemptError(order.id, err, { pancakePushStatus: PANCAKE_PUSH.PENDING }, fence);
      throw err;
    }
    await this.saveCreated(order, pancakeOrderId, paymentSynced);
    await this.followUpStaffNote(order, staffNote);
    await this.refreshNoteIfWaybillChanged(order);
    await this.verifyPancakeMoney(order, pancakeOrderId, money, { fallback: created.data ?? created });
    return pancakeOrderId;
  }

  /**
   * Đọc lại đơn Pancake ngay sau lệnh tạo/sửa của ta, so tổng và COD với số khách phải trả. Lệch thì báo nhân viên ngay kèm số phải thu, khớp thì
   * gỡ lời nhắc lệch tổng cũ. Webhook cũng so, nhưng chỉ khi có webhook tới: đơn tạo xong mà kho chưa đụng vào thì không ai so.
   * Không bao giờ ném: đơn đã nằm trên Pancake, ném là job chạy lại. Công tắc `pancake.total_mismatch_check` tắt cả hai chỗ.
   * `read`: bản đọc sau PUT có sẵn, khỏi gọi thêm. `fallback`: phản hồi lệnh tạo, dùng khi không đọc lại được. `dueKnown` false: không ghi số phải thu.
   */
  private async verifyPancakeMoney(
    order: Pick<Order, 'id' | 'code' | 'paymentMethod'>,
    pancakeOrderId: string,
    expected: PancakeMoneyExpected,
    opts: { codRule?: 'exact' | 'over'; read?: PancakeOrderDTO | null; fallback?: PancakeOrderDTO; dueKnown?: boolean } = {},
  ): Promise<void> {
    try {
      if (!(await pancakeTotalCheckEnabled(this.systemConfig))) return;
      // null = Pancake trả 404. Đơn vừa tạo có thể chưa tra được ngay nên cũng đọc lại như khi lỗi.
      let found: PancakeOrderDTO | null | undefined = opts.read;
      let readError: unknown = null;
      for (let attempt = 1; !found && attempt <= MONEY_READ_ATTEMPTS; attempt += 1) {
        try {
          found = (await this.client.getOrder(pancakeOrderId)) ?? null;
        } catch (err) {
          readError = err;
        }
        if (!found && attempt < MONEY_READ_ATTEMPTS) await new Promise((r) => setTimeout(r, MONEY_READ_RETRY_MS));
      }
      const missing = found === null;
      // Đơn không còn trên Pancake thì số tiền trong phản hồi lệnh tạo không nói lên gì.
      const readable = missing ? undefined : [found, opts.fallback].map((o) => (o ?? {}) as Record<string, unknown>).find(hasPancakeMoney);
      // Đơn trả trước chưa nhận tiền: khách trả xong thì phải thu 0đ, nên lúc này chưa có số phải thu để ghi.
      const awaitingPayment = isPrepaidMethod(order.paymentMethod) && expected.cod !== 0;
      const dueUnknown = opts.dueKnown === false || awaitingPayment;
      const dueCod = dueUnknown || expected.cod === null ? null : pancakeCodLeft(readable ?? {}, expected.cod);
      let reason: string;
      let mismatch: PancakeMoneyMismatch | null = null;
      if (readable) {
        mismatch = pancakeMoneyMismatch(readable, dueUnknown ? expected : { ...expected, cod: dueCod }, opts.codRule ?? 'exact');
        if (!mismatch) {
          if (!pancakeMoneySettled(readable, expected)) return;
          if (this.alerts) forgetMoneyAlerts(this.alerts, order.id);
          await removeAttentionReasonsByPrefix(this.prisma, order.id, [ATTENTION_TOTAL_MISMATCH]);
          return;
        }
        reason = pancakeMoneyMismatchReason(mismatch, { ...expected, cod: dueCod }, pancakeOrderId);
      } else if (!found && !awaitingPayment) {
        const lead = dueCod === null ? '' : `${pancakeDueText(dueCod)}, `;
        reason = missing
          ? `${ATTENTION_TOTAL_MISMATCH} hoặc chưa kiểm được: ${lead}không tìm thấy đơn #${pancakeOrderId} trên Pancake. Tìm đơn theo mã ${order.code} trên Pancake, so số tiền trước khi giao.`
          : `${ATTENTION_TOTAL_MISMATCH} hoặc chưa kiểm được: ${lead}không đọc lại được đơn. Mở đơn Pancake #${pancakeOrderId} so số tiền trước khi giao (${pancakeErrorText(readError)}).`;
      } else {
        // Đơn chờ chuyển khoản không ghi vào ô "Cần xử lý" chỉ vì đọc hỏng: ô có chữ thì đơn Giờ vàng quá hạn không tự huỷ, giữ suất và tồn.
        // Khách trả tiền hoặc đổi sang COD thì lần báo sang Pancake đó so lại.
        this.logger.warn(`Đơn ${order.code}: chưa so được số phải thu với đơn Pancake #${pancakeOrderId}: ${missing ? 'không tìm thấy đơn (404)' : readError ? pancakeErrorText(readError) : 'không có ô tiền nào'}`);
        return;
      }
      const now = await this.prisma.order.findUnique({ where: { id: order.id }, select: { status: true, pancakeOrderId: true, pancakeAttention: true } });
      if (!now || now.pancakeOrderId !== pancakeOrderId || now.status === 'CANCELLED' || now.status === 'RETURNED') return;
      if (now.pancakeAttention?.includes(reason)) return;
      if (mismatch && underpaidAlreadyTellsDue(now.pancakeAttention, mismatch, expected.cod, dueCod)) {
        await removeAttentionReasonsByPrefix(this.prisma, order.id, [ATTENTION_TOTAL_MISMATCH]);
        return;
      }
      const written = await writePancakeAttention(this.prisma, order.id, reason, ATTENTION_TOTAL_MISMATCH, true);
      const first = this.alerts ? firstMoneyAlert(this.alerts, order.id, reason) : true;
      if (!written && !first) return;
      this.logger.warn(`Đơn ${order.code} cần xử lý (Pancake): ${reason}`);
      await this.alerts?.alert(order.code, reason, PANCAKE_ALERT_TEMPLATE);
    } catch (err) {
      this.logger.error(`Đơn ${order.code}: không so được tiền với đơn Pancake #${pancakeOrderId}: ${pancakeErrorText(err)}`);
    }
  }

  /**
   * Lỗi tạm (mạng/5xx/429) trong chừng này phút kể từ lúc đơn được phép lên kho (đặt COD / nhận tiền) chưa đưa vào
   * "Cần xử lý Pancake": cron 15 phút tự đẩy lại, còn chập kéo dài thì báo động tổng pancake.stuck (30 phút) lo.
   * Không có ân hạn này thì Pancake chập nửa phút sinh một thông báo cho mỗi đơn × mỗi admin.
   */
  static readonly PUSH_ATTENTION_GRACE_MINUTES = 60;

  /**
   * Ghi kết cục một lần đẩy lỗi, gọi từ job push (hết lượt hoặc lỗi dứt khoát) và từ `syncPayment` khi job thanh toán đẩy hộ đơn
   * gặp 401/403. `final` chốt FAILED. Lỗi tạm hoặc dứt khoát: đưa vào hàng đợi "Cần xử lý Pancake" (cron vẫn thử tiếp, lỗi tạm
   * có ân hạn). Lỗi CONFIG: hoàn lượt đã đốt, không báo từng đơn. 401/403 của đơn đã được thả khỏi nhóm CONFIG
   * (CONFIG_RECHECK) hay đã REJECTED tính là REJECTED (`kindAfterFailure`): khoá đã đẩy được đơn khác thì lỗi là của riêng đơn.
   */
  async markPushFailure(orderId: string, err: unknown, final: boolean): Promise<void> {
    // Thua tranh chấp quyền đẩy: kết cục do tiến trình kia ghi, ghi TRANSIENT lúc này sẽ đè loại lỗi nó vừa đặt (vd REJECTED).
    if (err instanceof PancakePushBusyError) return;
    const order = await this.recordFailure(orderId, err, final ? { pancakePushStatus: PANCAKE_PUSH.FAILED } : {}, true);
    // Đơn đã lên Pancake giữa chừng, hoặc câu ghi bị chặn (tiến trình khác đang PUSHING): không còn gì để báo hay hoàn/đốt lượt.
    if (!order || !order.written) return;
    const { kind } = order;
    if (order.kept) {
      this.logger.warn(`Đơn ${order.code}: lỗi tạm khi đẩy Pancake, giữ loại lỗi ${kind} và lời lỗi cũ: ${pancakeErrorText(err)}`);
      // CONFIG và REJECTED đã được báo (hoặc cố ý không báo từng đơn) khi định loại: không báo lại.
      if (kind !== PUSH_ERROR_KIND.CONFIG_RECHECK) return;
    } else if (kind === PUSH_ERROR_KIND.CONFIG) {
      return; // báo động tổng `pancake.config` (ops-alerts) lo việc báo một lần, không báo từng đơn
    }
    // CONFIG_RECHECK coi như lỗi tạm: khoá đã đẩy được đơn khác, cron thử lại bình thường.
    const transientLike = kind === PUSH_ERROR_KIND.TRANSIENT || kind === PUSH_ERROR_KIND.CONFIG_RECHECK;
    if (!transientLike || (final && !this.inTransientGrace(order, err))) {
      const reason = await this.failureReminder(order, err, transientLike);
      if (reason) await flagPancakeAttention(this.prisma, this.alerts, order, reason, this.logger);
    }
  }

  /**
   * Lời gắn lên "Cần xử lý Pancake" khi một lượt đẩy lỗi. Đơn STALE (lượt đang bay lỗi sau khi markOverdue đánh STALE) không được nhận câu
   * "hệ thống vẫn tự thử lại": không đường tự động nào đẩy đơn STALE, câu đó đè lời nhắc đúng và không ai sửa lại (markOverdue bỏ qua STALE).
   * Đọc trạng thái SAU khi đã ghi lỗi. null = không gắn gì (đơn đã lên Pancake giữa chừng, hoặc STALE mà admin không đẩy lại được).
   */
  private async failureReminder(order: { id: string; code: string }, err: unknown, transientLike: boolean): Promise<string | null> {
    const now = await this.prisma.order.findUnique({ where: { id: order.id }, include: { items: { select: { backorderedQty: true } } } });
    if (!now || now.pancakeOrderId) return null;
    const cause = pancakeErrorText(err);
    if (now.pancakePushStatus === PANCAKE_PUSH.STALE) return staleReminder(this.retryDecision(now), `lượt đẩy đang bay vừa lỗi «${cause}»`);
    const hint = transientLike
      ? 'Hệ thống tự thử lại mỗi 15 phút; sửa nguyên nhân rồi bấm "Đẩy lại Pancake".'
      : `Thử lại không tự hết lỗi: sửa nguyên nhân rồi bấm "Đẩy lại Pancake" (hệ thống chỉ hỏi lại mỗi ${PUSH_RETRY.SLOW_MINUTES} phút). Không tạo tay đơn này trên Pancake: hệ thống vẫn tự hỏi lại, làm vậy sẽ thành hai đơn kho.`;
    return `${ATTENTION_PUSH_RETRYING}: ${cause}. ${hint}`;
  }

  /**
   * Ghi lỗi của một lượt đẩy ngay trong pushOrder (trạng thái PENDING, lời lỗi, loại lỗi). `fence` = `pancakeLastAttemptAt` lần ghi cuối của lượt:
   * lượt đã mất quyền (hạn thuê qua, lượt khác claim và đổi mốc) thì câu ghi hụt, không đè kết cục của lượt đang giữ quyền.
   */
  private async writeAttemptError(orderId: string, err: unknown, extra: Record<string, unknown>, fence: Date): Promise<void> {
    const r = await this.recordFailure(orderId, err, extra, false, fence);
    if (r && !r.written) this.logger.warn(`Đơn ${r.code}: lượt đẩy đã mất quyền (mốc lượt đã đổi), không ghi kết cục lỗi: ${pancakeErrorText(err)}`);
  }

  /** Gỡ dấu gửi của chính lượt này (Pancake từ chối dứt khoát: lệnh chắc chắn chưa tạo). Ghim dấu và token: dấu/lượt khác không bị gỡ. */
  private async clearSendStamp(orderId: string, sendStamp: Date, fence: Date): Promise<void> {
    await this.prisma.order.updateMany({
      where: { id: orderId, pancakeOrderId: null, pancakePushClaimedAt: sendStamp, pancakeLastAttemptAt: fence },
      data: { pancakePushClaimedAt: null },
    });
  }

  /**
   * Ghi lời lỗi + loại lỗi cho một đơn chưa lên Pancake. Loại ghi ra phụ thuộc loại lỗi TRƯỚC của đơn (`kindAfterFailure`), nên đọc ngay
   * trước khi ghi và ghi có điều kiện `pancakeErrorKind` còn nguyên: một đơn vừa được thả sang CONFIG_RECHECK (đơn khác lên Pancake giữa
   * chừng) không bị ghi đè bằng loại tính từ bản đọc cũ. Điều kiện hụt thì đọc lại (kể cả `pancakeOrderId`) và tính lại (tối đa 3 vòng).
   * `fromJob` (markPushFailure): chỉ ghi khi không có tiến trình nào đang PUSHING, và lỗi CONFIG hoàn lượt đã đốt trong CÙNG câu ghi
   * (không có trạng thái trung gian FAILED mà lượt thử chưa hoàn). Gọi từ pushOrder (đang giữ quyền đẩy, trạng thái PUSHING của chính
   * mình) thì không áp hai điều đó, mà ghim `fence` (token của lượt) vào điều kiện ghi.
   * `kept`: lỗi tạm gặp loại cũ cần giữ (`keepsPriorKind`): KHÔNG ghi lời lỗi/loại, từ job thì không ghi gì (không đổi trạng thái, không
   * đốt/hoàn lượt), từ pushOrder chỉ ghi `extra` (rời trạng thái PUSHING).
   * `written` false: không ghi được (tiến trình khác đang PUSHING): người gọi không báo hay hoàn/đốt lượt.
   * Trả null khi đơn không còn hoặc đã lên Pancake.
   */
  private async recordFailure(
    orderId: string,
    err: unknown,
    extra: Record<string, unknown>,
    fromJob: boolean,
    fence?: Date,
  ): Promise<{ id: string; code: string; createdAt: Date; paidAt: Date | null; kind: PushErrorKind; kept: boolean; written: boolean } | null> {
    for (let attempt = 0; ; attempt++) {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: { id: true, code: true, pancakeOrderId: true, createdAt: true, paidAt: true, pancakeErrorKind: true, pancakeSyncError: true },
      });
      if (!order || order.pancakeOrderId) return null;
      const kind = kindAfterFailure(err, order);
      const kept = keepsPriorKind(err, order);
      if (kept && fromJob) return { ...order, kind, kept, written: true };
      // Đang PUSHING trong hạn thuê = tiến trình khác giữ quyền đẩy (lần này thua tranh chấp): không ghi đè, kẻo mở khoá cho lần tạo thứ
      // hai. PUSHING quá hạn thuê là tiến trình đã chết: ghi được, cùng luật với claim (không thì lỗi DATA ném trước claim kẹt PUSHING mãi).
      // Từ pushOrder (fromJob false) chính lượt này giữ lease PUSHING nên ghi PENDING không đè ai.
      const where: Prisma.OrderWhereInput = {
        id: order.id,
        pancakeOrderId: null,
        pancakeErrorKind: order.pancakeErrorKind,
        ...(fromJob ? pushLeaseFreeWhere() : {}),
        ...(fence ? { pancakeLastAttemptAt: fence } : {}),
      };
      const data = kept ? extra : { ...extra, pancakeSyncError: storedErrorText(err, kind), pancakeErrorKind: kind };
      // Khoá API sai làm hỏng mọi đơn như nhau: không đốt lượt từng đơn (cron chỉ dò bằng một đơn mỗi giờ).
      const refunded =
        fromJob && kind === PUSH_ERROR_KIND.CONFIG
          ? await this.updateManyKeepingStale({ ...where, pancakePushAttempts: { gt: 0 } }, { ...data, pancakePushAttempts: { increment: -1 } })
          : { count: 0 };
      const done = refunded.count > 0 ? refunded : await this.updateManyKeepingStale(where, data);
      if (done.count > 0) return { ...order, kind, kept, written: true };
      const again = await this.prisma.order.findUnique({ where: { id: orderId }, select: { pancakeOrderId: true, pancakeErrorKind: true } });
      if (!again || again.pancakeOrderId) return null;
      if (again.pancakeErrorKind === order.pancakeErrorKind || attempt >= 2) return { ...order, kind, kept, written: false };
    }
  }

  /**
   * Gỡ job push lỗi của những đơn đã có kết cục (lên Pancake, huỷ, giao): lệnh đẩy chạy lại thành công qua đường khác (job thanh
   * toán, cron, admin) hay đơn bị huỷ giữa chừng đều để lại dấu lỗi. Trả số job đã gỡ.
   */
  async sweepSettledFailedJobs(limit = 100): Promise<number> {
    const failed = await withQueueTimeout(this.pushQueue.getFailed(0, limit - 1), `${QUEUE_PANCAKE_PUSH} liệt kê job lỗi`);
    const pushJobs = failed.filter((j) => j.name === PANCAKE_JOB_PUSH && typeof j.data?.orderId === 'string');
    if (pushJobs.length === 0) return 0;
    const rows = await this.prisma.order.findMany({
      where: { id: { in: pushJobs.map((j) => j.data.orderId as string) } },
      select: { id: true, status: true, pancakeOrderId: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    let removed = 0;
    for (const job of pushJobs) {
      if (!isPushFailureSettled(byId.get(job.data.orderId as string))) continue;
      await job.remove().then(() => (removed += 1)).catch(() => undefined);
    }
    return removed;
  }

  private inTransientGrace(order: { createdAt?: Date | null; paidAt?: Date | null }, err: unknown): boolean {
    if (!(err instanceof PancakeApiError) || !err.transient) return false;
    const since = Math.max(order.createdAt?.getTime() ?? 0, order.paidAt?.getTime() ?? 0);
    return Date.now() - since < PancakeOrderService.PUSH_ATTENTION_GRACE_MINUTES * 60_000;
  }

  /** `pushRetryGateDecision` cộng điều kiện môi trường lúc này (đã cấu hình Pancake, không có lượt đẩy đang bay): "nhận ngay bây giờ". */
  private retryDecision(order: Parameters<typeof pushRetryGateDecision>[0] & Pick<Order, 'pancakePushStatus' | 'pancakeLastAttemptAt'>): PushRetryDecision {
    const byOrder = pushRetryGateDecision(order);
    if (byOrder.kind !== 'NOW') return byOrder;
    if (!this.client.isConfigured()) {
      return { kind: 'WAIT', waitingFor: 'cấu hình Pancake (PANCAKE_API_KEY/SHOP_ID)', refusal: 'Pancake chưa được cấu hình (PANCAKE_API_KEY/SHOP_ID).' };
    }
    if (this.pushInFlight(order)) {
      return { kind: 'WAIT', waitingFor: 'lượt đẩy đang chạy xong', refusal: pushInFlightMessage(order.code) };
    }
    return byOrder;
  }

  /**
   * "Đẩy lại Pancake" của admin: đơn còn trong kho (chưa rời kho, chưa huỷ) và chưa lên Pancake — kể cả quá cửa sổ
   * tự đẩy. Đơn ĐÃ rời kho/đã giao thì không đẩy (kho sẽ giao lần hai).
   * `bulk`: lối "Đẩy lại đơn tạm lỗi" của Sức khoẻ hệ thống — chỉ thêm điều kiện (`bulkRetryRefusal`, cả ở câu ghi có điều kiện), không bớt.
   */
  async retryPushByAdmin(adminId: string, idOrCode: string, opts: { bulk?: boolean } = {}): Promise<{ ok: true; message: string }> {
    const order = await this.prisma.order.findFirst({
      where: { OR: [{ id: idOrCode }, { code: idOrCode }] },
      include: { items: { select: { backorderedQty: true } } },
    });
    if (!order) throw new NotFoundException('Không tìm thấy đơn hàng.');
    const decision = this.retryDecision(order);
    if (decision.kind !== 'NOW') throw new BadRequestException(decision.refusal);
    const bulkRefusal = opts.bulk ? bulkRetryRefusal(order) : null;
    if (bulkRefusal) throw new BadRequestException(bulkRefusal);
    // Lệnh tạo vừa gửi trong cửa sổ chờ (chưa rõ kết quả): đẩy lại lúc này chỉ để job gặp lỗi chờ. Nói rõ giờ thử lại thay vì xếp job vô ích.
    if (this.sendSettling(order.pancakePushClaimedAt)) throw new ConflictException(sendSettlingMessage(order.code, order.pancakePushClaimedAt!));
    // Quyết định ở trên đọc từ bản chụp: lượt đẩy khác có thể claim PUSHING hoặc đóng dấu gửi ngay sau đó. Đè PENDING lên claim ấy mở khoá cho lượt
    // thứ hai (job thanh toán, cron) tạo thêm một đơn kho. Nên ghi có điều kiện "chưa có trên Pancake, không lượt nào giữ quyền đẩy, cửa sổ chờ đã mở".
    const reset = await this.prisma.order.updateMany({
      where: { id: order.id, pancakeOrderId: null, AND: [pushLeaseFreeWhere(), sendWindowOpenWhere(), ...(opts.bulk ? [BULK_RETRY_WHERE] : [])] },
      data: { pancakePushStatus: PANCAKE_PUSH.PENDING, pancakePushAttempts: 0 },
    });
    if (reset.count === 0) {
      const current = await this.prisma.order.findUnique({
        where: { id: order.id },
        select: { pancakeOrderId: true, pancakePushClaimedAt: true, pancakePushStatus: true, pancakeErrorKind: true },
      });
      if (current?.pancakeOrderId) throw new ConflictException(`Đơn ${order.code} vừa lên Pancake (#${current.pancakeOrderId}), tải lại danh sách.`);
      if (this.sendSettling(current?.pancakePushClaimedAt)) throw new ConflictException(sendSettlingMessage(order.code, current!.pancakePushClaimedAt!));
      const nowRefused = opts.bulk && current ? bulkRetryRefusal({ code: order.code, ...current }) : null;
      if (nowRefused) throw new ConflictException(nowRefused);
      throw new ConflictException(pushInFlightMessage(order.code));
    }
    // enqueuePush gỡ job push đã lỗi cùng jobId trước khi add: BullMQ bỏ qua `add` khi jobId còn nằm ở tập failed.
    await this.enqueuePush(order.id);
    this.logger.warn(`Admin ${adminId} đẩy lại đơn ${order.code} sang Pancake.`);
    return { ok: true, message: `Đã xếp lệnh đẩy đơn ${order.code} sang Pancake.` };
  }

  /**
   * "Đẩy lại đơn tạm lỗi" (một chạm hoặc hàng loạt) ở Sức khoẻ hệ thống: lần lượt từng đơn qua `retryPushByAdmin(…, { bulk: true })`, nên mỗi
   * đơn qua đủ cổng đẩy, cửa sổ chờ lệnh tạo và câu ghi có điều kiện như khi bấm ở chi tiết đơn. Đơn bị từ chối không chặn đơn sau.
   */
  async retryManyByAdmin(adminId: string, ids: readonly string[]): Promise<BulkRetryResult> {
    const results: BulkRetryResult['results'] = [];
    // Cùng một đơn gửi lên hai lần (id và mã đơn) chỉ xét một lần, để câu tổng không đếm "2/2".
    const known = await this.prisma.order.findMany({ where: { OR: [{ id: { in: [...ids] } }, { code: { in: [...ids] } }], ...INCLUDE_DELETED }, select: { id: true, code: true } });
    const resolve = (ref: string) => known.find((o) => o.id === ref || o.code === ref)?.id ?? ref;
    const seen = new Set<string>();
    const startedAt = Date.now();
    for (const id of ids) {
      const key = resolve(id);
      if (seen.has(key)) continue;
      seen.add(key);
      // Trần xét giữa hai đơn (BULK_RETRY_BUDGET_MS): đơn đang xét dở không bị cắt ngang.
      if (Date.now() - startedAt >= BULK_RETRY_BUDGET_MS) {
        results.push({ id, ok: false, unchecked: true, message: bulkRetryUncheckedMessage(known.find((o) => o.id === key)?.code ?? id) });
        continue;
      }
      try {
        results.push({ id, ok: true, message: (await this.retryPushByAdmin(adminId, id, { bulk: true })).message });
      } catch (err) {
        if (err instanceof NotFoundException) {
          results.push({ id, ok: false, message: `Không tìm thấy đơn ${id}.` });
        } else if (err instanceof HttpException) {
          results.push({ id, ok: false, message: err.message });
        } else {
          this.logger.error(`Đẩy lại hàng loạt: lỗi khi xếp lệnh đơn ${id}: ${safeErrorText(err)}`);
          results.push({ id, ok: false, message: `Đơn ${id}: lỗi hệ thống khi xếp lệnh, thử lại sau ít phút.` });
        }
      }
    }
    const queued = results.filter((r) => r.ok).length;
    this.logger.warn(`Admin ${adminId} đẩy lại hàng loạt ${queued}/${results.length} đơn tạm lỗi sang Pancake.`);
    return { ok: true, queued, skipped: results.length - queued, results, message: bulkRetryMessage(results) };
  }

  /**
   * Đơn đã lên Pancake khi chưa thanh toán (chờ chuyển khoản) nay đã PAID: báo Pancake số đã trả để không thu COD.
   * Chưa lên Pancake thì đẩy luôn (body mới đã mang thông tin thanh toán).
   */
  async syncPayment(orderId: string, final = false): Promise<void> {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    if (order.pancakePaymentSynced || order.status === 'CANCELLED' || order.status === 'RETURNED') return;
    if (isMerchantFulfilledOrder(order)) return;
    if (!order.pancakeOrderId && order.pancakePushStatus === PANCAKE_PUSH.STALE) {
      // Chỉ bảo "bấm Đẩy lại" khi retryPushByAdmin nhận đơn NGAY lúc này (cùng quyết định). Đơn đang chờ việc khác thì nói rõ chờ gì, chưa bấm;
      // đơn đã huỷ/rời kho/đối tác tự giao thì không nhắc (admin không đẩy lại được, đẩy là kho giao lần hai).
      const reason = staleReminder(this.retryDecision(order), 'khách vừa thanh toán');
      if (reason) await flagPancakeAttention(this.prisma, this.alerts, order, reason, this.logger);
      return;
    }
    if (!order.pancakeOrderId) {
      try {
        await this.pushOrder(order.id);
      } catch (err) {
        // Job thanh toán không qua markPushFailure của job push: khoá API sai (401/403) cũng không được đốt lượt đơn này.
        if (classifyPushError(err) === PUSH_ERROR_KIND.CONFIG) {
          await this.markPushFailure(order.id, err, true).catch((e) => this.logger.error(`Không ghi được lỗi đẩy Pancake cho đơn ${order.code}: ${pancakeErrorText(e)}`));
        }
        throw err;
      }
      return;
    }
    const onCredit = await this.isOnDealerCredit(order);
    const state = pancakePaymentState(order, onCredit);
    if (!isPancakePrepaid(state)) return;
    if (!this.client.isConfigured()) return;
    const { payload, amountDue, staffNote, money } = await this.orderUpdate(order, onCredit);
    try {
      await this.putOrder(order.pancakeOrderId, payload);
    } catch (err) {
      await this.setPushError(order.id, err);
      // 401/403 là lỗi cấu hình: job thanh toán dừng ngay (không còn lượt cuối để báo), mà đơn đã lên kho có thể bị thu COD lần nữa.
      if (final || classifyPushError(err) === PUSH_ERROR_KIND.CONFIG) {
        await flagPancakeAttention(
          this.prisma,
          this.alerts,
          order,
          `${ATTENTION_PAYMENT_PENDING} cho đơn Pancake #${order.pancakeOrderId} (đã thu ${amountDue.toLocaleString('vi-VN')}đ): ${pancakeErrorText(err)}. Sửa tay trên Pancake để shipper không thu tiền lần nữa.`,
          this.logger,
        );
      }
      throw err;
    }
    await this.prisma.order.update({ where: { id: order.id }, data: { pancakePaymentSynced: true, pancakeSyncError: null } });
    await clearPancakeAttention(this.prisma, order.id, ATTENTION_PAYMENT_PENDING);
    await this.followUpStaffNote(order, staffNote);
    await this.refreshNoteIfWaybillChanged(order);
    await this.verifyPancakeMoney(order, order.pancakeOrderId, money);
  }

  /**
   * Khách đã đổi đơn chuyển khoản chưa trả sang COD: PUT ghi chú + thẻ dựng lại từ đơn hiện tại ("[THU COD …]" thay cho "[CHỜ CHUYỂN KHOẢN … CHƯA GIAO]").
   * Số thu hộ không cần gửi: đơn chờ chuyển khoản lên Pancake đã mang cod = tổng phải thu (không có phần trả trước). Đơn chưa lên Pancake thì lần đẩy
   * sau dựng thân mới; lệnh tạo đang bay thì saveCreated xếp lại job này. Đã trả tiền (khách vẫn chuyển khoản sau khi đổi) thì job thanh toán ghi
   * "không thu COD", ghi chú COD không còn đúng nên bỏ. Lần cuối vẫn lỗi: đưa đơn vào "Cần xử lý Pancake" để sửa tay, kẻo kho giữ đơn mãi không giao.
   */
  async syncCodSwitch(orderId: string, final = false): Promise<void> {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    if (order.status === 'CANCELLED' || order.status === 'RETURNED' || isMerchantFulfilledOrder(order)) return;
    if (order.paymentMethod !== 'COD' || order.paymentStatus !== 'UNPAID') return;
    if (!order.pancakeOrderId) {
      // Lệnh tạo đơn có thể đang bay với thân "chờ chuyển khoản" (dấu gửi còn mới). Nó tạo xong thì saveCreated xếp lại job này, nhưng nếu chính job
      // này còn đang chạy thì BullMQ bỏ lần thêm trùng: ném để BullMQ thử lại sau, khi đơn đã gắn mã Pancake.
      if (!final && order.pancakePushClaimedAt && Date.now() - order.pancakePushClaimedAt.getTime() < PancakeOrderService.SEND_SETTLE_MS) {
        throw new Error(`Đơn ${order.code} đang được tạo trên Pancake: chờ có mã đơn rồi mới sửa ghi chú COD.`);
      }
      return;
    }
    if (!this.client.isConfigured()) return;
    const { payload, staffNote, money } = await this.orderUpdate(order, false);
    try {
      await this.putOrder(order.pancakeOrderId, payload);
    } catch (err) {
      await this.setPushError(order.id, err);
      if (final || classifyPushError(err) === PUSH_ERROR_KIND.CONFIG) {
        await flagPancakeAttention(
          this.prisma,
          this.alerts,
          order,
          `${ATTENTION_COD_SWITCH_PENDING} (#${order.pancakeOrderId}): ${pancakeErrorText(err)}. Sửa tay ghi chú thành thu COD ${order.total.toLocaleString('vi-VN')}đ rồi giao.`,
          this.logger,
        );
      }
      throw err;
    }
    await this.prisma.order.updateMany({ where: { id: order.id, pancakeSyncError: { not: null } }, data: { pancakeSyncError: null } });
    await clearPancakeAttention(this.prisma, order.id, ATTENTION_COD_SWITCH_PENDING);
    await this.followUpStaffNote(order, staffNote);
    await this.verifyPancakeMoney(order, order.pancakeOrderId, money, { codRule: 'over' });
    this.logger.log(`Đã báo Pancake đơn ${order.code} (#${order.pancakeOrderId}) đổi sang thu COD.`);
  }

  /**
   * Khách vừa tự sửa người nhận/SĐT/phường/số nhà/ghi chú (OrderCustomerEditService): PUT địa chỉ giao + tên/SĐT người nhận + ghi chú dựng lại từ đơn
   * hiện tại (giữ dấu thanh toán, thu gom, quà; `mergedTags` giữ thẻ tay). KHÔNG gửi `shipping_fee` / `items`: sửa địa chỉ cùng tỉnh không đổi tiền.
   * Sau PUT đọc lại đơn Pancake để đối chiếu (Pancake bỏ qua trường thì ops thấy ngay, không âm thầm giao sai), rồi đọc lại đơn Tubu: khách sửa thêm
   * trong lúc job chạy (BullMQ bỏ lần thêm trùng khi job đang active) thì ném để chạy lại với dữ liệu mới. Lần cuối vẫn lỗi: "Cần xử lý Pancake".
   */
  async syncCustomerEdit(orderId: string, final = false): Promise<void> {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    if (order.status === 'CANCELLED' || order.status === 'RETURNED' || isMerchantFulfilledOrder(order)) return;
    if (!order.pancakeOrderId) {
      // Lệnh tạo đơn còn bay (dấu gửi còn mới): saveCreated sẽ xếp lại job này, nhưng nếu chính job này đang chạy thì BullMQ bỏ lần thêm trùng —
      // ném để thử lại khi đơn đã gắn mã. Không có lệnh nào bay: lần đẩy sau dựng thân mới từ đơn đã sửa.
      if (!final && order.pancakePushClaimedAt && Date.now() - order.pancakePushClaimedAt.getTime() < PancakeOrderService.SEND_SETTLE_MS) {
        throw new Error(`Đơn ${order.code} đang được tạo trên Pancake: chờ có mã đơn rồi mới sửa địa chỉ/ghi chú.`);
      }
      return;
    }
    if (!this.client.isConfigured()) return;
    const fp = editFingerprint(order);
    const pancakeOrderId = order.pancakeOrderId;
    // Phần kiểm tiền đang có trên ô được writePancakeAttention giữ lại ngay trong câu ghi (stickyMoneyCheckParts).
    const flag = (reason: string) => flagPancakeAttention(this.prisma, this.alerts, order, reason, this.logger);
    const fail = async (err: unknown) => {
      await this.setPushError(order.id, err);
      if (final || classifyPushError(err) === PUSH_ERROR_KIND.CONFIG) {
        await flag(`${ATTENTION_CUSTOMER_EDIT_PENDING} (#${pancakeOrderId}): ${pancakeErrorText(err)}. Sửa tay trên Pancake theo đơn Tubu rồi giao.`);
      }
      throw err;
    };
    // Lần hỏi Pancake lúc khách bấm lưu đã cũ (job chờ hàng đợi, thử lại nhiều lượt): kho đã vào đóng gói thì không PUT nữa vì nhãn có thể đã in theo
    // địa chỉ cũ, báo người đổi nhãn tay.
    let current: PancakeOrderDTO | null;
    try {
      current = await this.client.getOrder(pancakeOrderId);
    } catch (err) {
      return fail(err);
    }
    if (!isPancakeBeforePacking(current?.status)) {
      await flag(
        `${ATTENTION_CUSTOMER_EDIT_PENDING} (#${pancakeOrderId}): kho đã vào đóng gói (trạng thái Pancake ${current?.status ?? 'không đọc được'}) trước khi kịp sửa. Đổi nhãn và địa chỉ tay theo đơn Tubu rồi giao.`,
      );
      return;
    }
    let sentStaffNote: string | null;
    let money: PancakeMoneyExpected;
    try {
      // Không gửi tiền (transfer_money/cod) ở PUT này với mọi loại thanh toán: kho có thể đã chỉnh tay, lần sửa địa chỉ không được ghi đè.
      const update = await this.orderUpdate(order, await this.isOnDealerCredit(order), { money: false });
      await this.putOrder(pancakeOrderId, { ...update.payload, ...update.address });
      sentStaffNote = update.staffNote;
      money = update.money;
    } catch (err) {
      return fail(err);
    }
    // Ngay sau PUT, trước mọi lối ra sớm bên dưới (so tiền, đọc lại lệch, khách sửa thêm).
    await this.followUpStaffNote(order, sentStaffNote);
    // PUT đã tới Pancake: lượt chạy lại sẽ lấy tiền sau PUT làm mốc và không còn thấy lệch, nên việc so tiền phải xong (hoặc được báo) ngay lượt này.
    let found: PancakeOrderDTO | null;
    try {
      found = await this.client.getOrder(pancakeOrderId);
    } catch (err) {
      await flag(
        `${ATTENTION_CUSTOMER_EDIT_MONEY_CHECK} (#${pancakeOrderId}): không đọc lại được đơn sau khi gửi địa chỉ mới (${pancakeErrorText(err)}). Mở đơn Pancake, so COD và phí ship với đơn Tubu rồi giao.`,
      );
      return fail(err);
    }
    // Pancake có thể tự tính lại phí ship/COD khi đổi địa chỉ: shipper thu sai tiền nếu không ai sửa tay trước khi giao.
    const drift = customerEditMoneyDrift(current, found);
    const driftReason = drift ? `${ATTENTION_CUSTOMER_EDIT_MONEY_CHECK} (#${pancakeOrderId}): ${drift}. Sửa tay tiền theo đơn Tubu rồi giao.` : null;
    // Khách sửa thêm trong lúc job chạy: PUT vừa rồi đã cũ.
    const now = await this.prisma.order.findUniqueOrThrow({ where: { id: order.id }, select: { shippingAddress: true, note: true } });
    if (editFingerprint(now) !== fp) {
      if (driftReason) await flag(driftReason);
      const stale = new Error(`Đơn ${order.code}: khách vừa sửa thêm trong lúc gửi Pancake, gửi lại với dữ liệu mới.`);
      if (final) return fail(stale);
      throw stale;
    }
    const mismatch = customerEditMismatch(found, order);
    if (mismatch || driftReason) {
      // Pancake nhận lệnh mà không giữ đúng địa chỉ mới hay giữ tiền cũ: thử lại không chắc giúp gì, báo ngay để kho sửa tay trước khi in nhãn.
      const mismatchReason = mismatch ? `${ATTENTION_CUSTOMER_EDIT_PENDING} (#${pancakeOrderId}): ${mismatch}. Sửa tay trên Pancake theo đơn Tubu rồi giao.` : null;
      await flag([mismatchReason, driftReason].filter(Boolean).join(ATTENTION_SEPARATOR));
      if (mismatch) return;
    }
    await this.prisma.order.updateMany({ where: { id: order.id, pancakeSyncError: { not: null } }, data: { pancakeSyncError: null } });
    // Gỡ phần ATTENTION_CUSTOMER_EDIT_PENDING (lý do đầu), giữ phần kiểm tiền chờ người sửa tay.
    await clearPancakeAttention(this.prisma, order.id, ATTENTION_CUSTOMER_EDIT_PENDING);
    // PUT này không gửi tiền và kho có thể đã ghi nhận khách chuyển trước một phần: chỉ báo khi COD cao hơn. Đơn trả trước chưa kịp báo sang Pancake
    // thì job thanh toán lo, nên mốc COD là cả đơn.
    const codKnown = money.cod !== 0 || order.pancakePaymentSynced;
    await this.verifyPancakeMoney(order, pancakeOrderId, codKnown ? money : { ...money, cod: money.total }, { read: found, codRule: 'over', dueKnown: codKnown });
    this.logger.log(`Đã sửa địa chỉ/ghi chú đơn Pancake #${pancakeOrderId} (${order.code}) theo lần khách tự sửa.`);
  }

  /**
   * Vận đơn Gomdon vừa gắn cho đơn đã có trên Pancake: PUT lại ghi chú + tag (mã vận đơn, "KHÔNG TẠO VẬN ĐƠN KHÁC",
   * tag GOMDON, lời dặn khách, dấu thanh toán) — cùng đường với job thanh toán. Đơn đã trả trước thì kèm luôn số đã
   * trả (cod 0). Ném lỗi khi Pancake từ chối để người gọi báo "ghi mã vào Pancake".
   */
  async syncWaybillNote(orderId: string): Promise<void> {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    if (!order.pancakeOrderId || isMerchantFulfilledOrder(order) || order.status === 'CANCELLED' || order.status === 'RETURNED') return;
    if (!this.client.isConfigured()) throw new PancakeApiError('Pancake chưa cấu hình (PANCAKE_API_KEY/SHOP_ID).', false);
    const onCredit = await this.isOnDealerCredit(order);
    const update = await this.orderUpdate(order, onCredit);
    await this.putOrder(order.pancakeOrderId, update.payload);
    await this.followUpStaffNote(order, update.staffNote);
    if (isPancakePrepaid(pancakePaymentState(order, onCredit)) && !order.pancakePaymentSynced) {
      await this.prisma.order.update({ where: { id: order.id }, data: { pancakePaymentSynced: true, pancakeSyncError: null } });
      await clearPancakeAttention(this.prisma, order.id, ATTENTION_PAYMENT_PENDING);
    }
    await this.verifyPancakeMoney(order, order.pancakeOrderId, update.money, { codRule: 'over' });
    await this.alerts?.resolveKinds(order.id, [GOMDON_ALERT_KIND.WAYBILL_NOTE]);
    this.logger.log(`Đã ghi mã vận đơn Gomdon ${order.gomdonPartnerCode ?? '(chưa có)'} vào đơn Pancake #${order.pancakeOrderId} (${order.code}).`);
  }

  /**
   * CSKH/Admin vừa sửa ghi chú nội bộ cho kho (cờ pancake.staff_note_enabled): PUT lại ghi chú + thẻ dựng từ đơn hiện tại, không gửi tiền
   * (như job khách tự sửa). Đơn chưa lên Pancake thì lần đẩy sau dựng thân có sẵn ghi chú; lệnh tạo đang bay thì ném để thử lại khi đã có mã.
   * Người khác lưu ghi chú mới trong lúc PUT thì ném để chạy lại với chữ mới. Lần cuối vẫn lỗi chỉ ghi log: ghi chú vẫn in trên phiếu soạn hàng
   * của Tubu, không chặn giao. Lệnh tạo đơn và job PUT khác (thanh toán, đổi COD, khách sửa, vận đơn) mang chữ cũ thì tự xếp lại job này sau khi
   * gửi (followUpStaffNote).
   */
  async syncStaffNote(orderId: string, final = false): Promise<void> {
    if (!(await pancakeStaffNoteEnabled(this.systemConfig))) return;
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true } });
    if (order.status === 'CANCELLED' || order.status === 'RETURNED' || order.status === 'DELIVERED' || isMerchantFulfilledOrder(order)) return;
    if (!order.pancakeOrderId) {
      if (order.pancakePushClaimedAt && Date.now() - order.pancakePushClaimedAt.getTime() < PancakeOrderService.SEND_SETTLE_MS) {
        if (!final) throw new Error(`Đơn ${order.code} đang được tạo trên Pancake: chờ có mã đơn rồi mới gửi ghi chú kho.`);
        this.logger.warn(`Đơn ${order.code}: lệnh tạo trên Pancake chưa xong sau mọi lần thử, ghi chú kho chưa lên Pancake (tạo xong sẽ tự gửi).`);
      }
      return;
    }
    if (!this.client.isConfigured()) return;
    const noteAt = async () => (await this.prisma.orderStaffNote.findUnique({ where: { orderId }, select: { updatedAt: true } }))?.updatedAt.getTime() ?? null;
    const before = await noteAt();
    try {
      const { payload } = await this.orderUpdate(order, await this.isOnDealerCredit(order), { money: false });
      await this.putOrder(order.pancakeOrderId, payload);
    } catch (err) {
      if (final) this.logger.error(`Không gửi được ghi chú kho của đơn ${order.code} sang Pancake #${order.pancakeOrderId}: ${pancakeErrorText(err)}`);
      throw err;
    }
    if ((await noteAt()) !== before) {
      const stale = new Error(`Đơn ${order.code}: ghi chú kho vừa đổi trong lúc gửi Pancake, gửi lại với chữ mới.`);
      if (final) this.logger.error(stale.message);
      throw stale;
    }
    this.logger.log(`Đã gửi ghi chú kho của đơn ${order.code} sang Pancake #${order.pancakeOrderId}.`);
  }

  /**
   * Nội dung PUT: note/tag (và số đã trả khi trả trước, trừ khi `money: false`) dựng từ đơn hiện tại; amountDue = phần giao qua Pancake. `address`
   * (địa chỉ giao, tên/SĐT người nhận) chỉ job khách tự sửa gửi kèm, và job đó không gửi tiền.
   */
  private async orderUpdate(order: OrderWithItems, onCredit: boolean, { money = true }: { money?: boolean } = {}) {
    const variations = await this.variationsOf(order);
    const staffNote = await this.buildStaffNote(order);
    const { body, amountDue, paymentState, tagNames } = buildPancakeOrderBody(order, {
      recipient: await this.recipientOf(order),
      variations,
      onDealerCredit: onCredit,
      recyclingNote: await this.buildRecyclingNote(order),
      giftNote: await this.buildGiftNote(order),
      staffNote,
      isPancakeLine: this.pancakeLinesOf(variations),
    });
    const tags = await this.mergedTags(order, tagNames);
    const payload = {
      ...(money && isPancakePrepaid(paymentState) ? { transfer_money: body.transfer_money, cod: body.cod } : {}),
      ...(tags ? { tags } : {}),
      note: body.note,
    };
    const address = { shipping_address: body.shipping_address, bill_full_name: body.bill_full_name, bill_phone_number: body.bill_phone_number };
    const expected: PancakeMoneyExpected = { total: amountDue, shippingFee: body.shipping_fee, cod: body.cod ?? null };
    return { payload, amountDue, address, staffNote, money: expected };
  }

  /**
   * Thẻ cho PUT: PUT thay cả danh sách nên giữ thẻ nhân viên gắn tay trên Pancake (đọc đơn hiện tại), chỉ gỡ thẻ
   * trạng thái thanh toán của ta khi không còn đúng. Không đọc được đơn thì bỏ hẳn `tags` — thà không đổi thẻ còn hơn xoá thẻ tay.
   */
  private async mergedTags(order: OrderWithItems, tagNames: string[]): Promise<PancakeOrderTagRef[] | undefined> {
    // Một lần gọi cho cả hai nhóm: hai lần gọi có thể cho kết quả lệch nhau khi lần đọc danh sách thẻ đầu lỗi (trả [] không cache).
    const paymentNames = Object.values(PANCAKE_PAYMENT_TAG);
    const resolved = await this.client.resolveOrderTags([...new Set([...tagNames, ...paymentNames])]);
    const norm = (n: string | undefined) => (n ?? '').trim().toLowerCase();
    const wantedKeys = new Set(tagNames.map(norm));
    const paymentKeys = new Set(paymentNames.map(norm));
    const wanted = resolved.filter((t) => wantedKeys.has(norm(t.name)));
    const ownPaymentIds = new Set(resolved.filter((t) => paymentKeys.has(norm(t.name))).map((t) => t.id));
    if (wanted.length === 0 && ownPaymentIds.size === 0) return undefined;
    let current: PancakeOrderDTO | null;
    try {
      current = await this.client.getOrder(order.pancakeOrderId!);
    } catch {
      return undefined;
    }
    if (!current) return undefined;
    const existing = current.tags ?? [];
    if (!Array.isArray(existing)) return undefined;
    // Thẻ không đọc được dạng {id: số} thì không dựng lại danh sách được: PUT sẽ xoá nhầm thẻ tay.
    if (!existing.every((t): t is PancakeOrderTagRef => typeof t === 'object' && t !== null && typeof t.id === 'number')) return undefined;
    const wantedIds = new Set(wanted.map((t) => t.id));
    const kept = existing.filter((t) => !ownPaymentIds.has(t.id) || wantedIds.has(t.id));
    if (wanted.length === 0 && kept.length === existing.length) return undefined;
    const merged = new Map<number, PancakeOrderTagRef>();
    for (const t of [...kept, ...wanted]) merged.set(t.id, { id: t.id, ...(t.name ? { name: t.name } : {}) });
    return [...merged.values()];
  }

  /**
   * Thẻ lấy từ cache có thể đã bị xoá trên Pancake: 4xx nhắc tới `tags` thì bỏ cache và gửi lại MỘT lần không kèm thẻ,
   * để thẻ không làm hỏng đẩy đơn / ghi nhận thanh toán.
   */
  private async withTagFallback<T extends { tags?: PancakeOrderTagRef[] }, R>(
    payload: T,
    send: (p: T) => Promise<R>,
    /** Chạy ngay trước lần gửi lại; ném thì không gửi (đường tạo đơn dùng nó để đóng dấu gửi bằng CAS). */
    beforeResend?: () => Promise<void>,
  ): Promise<R> {
    try {
      return await send(payload);
    } catch (err) {
      if (!payload.tags || !isTagsRejection(err)) throw err;
      this.client.invalidateOrderTags();
      this.logger.warn(`Pancake từ chối thẻ đơn, gửi lại không kèm thẻ: ${pancakeErrorText(err)}`);
      await beforeResend?.();
      const { tags: _dropped, ...rest } = payload;
      return send(rest as T);
    }
  }

  private putOrder(pancakeOrderId: string, payload: PancakeUpdateOrderBody): Promise<PancakeOrderDTO | null> {
    return this.withTagFallback(payload, (p) => this.client.updateOrder(pancakeOrderId, p));
  }

  /**
   * Ghi chú vừa gửi Pancake dựng từ ảnh chụp `sent`; Gomdon gắn vận đơn chen giữa (job thanh toán và job vận đơn chạy
   * song song) thì Pancake đang giữ ghi chú cũ — PUT lại theo đơn mới nhất. Lỗi → báo "ghi mã vào Pancake".
   */
  private async refreshNoteIfWaybillChanged(sent: Pick<Order, 'id' | 'code' | 'hasRecyclingPickup' | 'gomdonPartnerCode'>): Promise<void> {
    if (!sent.hasRecyclingPickup) return;
    const now = await this.prisma.order.findUnique({
      where: { id: sent.id },
      select: { gomdonPartnerCode: true, pancakeOrderId: true },
    });
    if (!now?.pancakeOrderId || !now.gomdonPartnerCode || now.gomdonPartnerCode === sent.gomdonPartnerCode) return;
    try {
      await this.syncWaybillNote(sent.id);
    } catch (err) {
      await this.alerts?.alert(
        sent.code,
        waybillNoteAlert(now.gomdonPartnerCode, now.pancakeOrderId, err),
        undefined,
        GOMDON_ALERT_KIND.WAYBILL_NOTE,
      );
    }
  }

  /**
   * Huỷ đơn Pancake của đơn đã huỷ ở Tubu (job 'cancel', cron cứu hộ). Pancake đã gửi hàng → TOO_LATE + báo admin
   * chặn giao; không thấy đơn → NOT_FOUND. Lỗi kết nối → ném để retry; lần cuối → FAILED + báo admin huỷ tay.
   */
  async cancelOnPancake(orderId: string, final = false): Promise<void> {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    if (order.status !== 'CANCELLED') return;
    if (order.deletedAt) return; // đã có lệnh xoá trên Pancake; gửi "huỷ" sau đó sẽ kéo đơn xoá về trạng thái huỷ
    if (isMerchantFulfilledOrder(order)) return; // D4: chưa từng lên Pancake, không gọi Pancake
    const settled: string[] = [PANCAKE_CANCEL.CANCELLED, PANCAKE_CANCEL.NOT_FOUND, PANCAKE_CANCEL.TOO_LATE];
    if (order.pancakeCancelStatus && settled.includes(order.pancakeCancelStatus)) return;
    if (!mayExistOnPancake(order)) {
      await this.setCancelStatus(order.id, PANCAKE_CANCEL.NOT_FOUND);
      await clearPancakeAttention(this.prisma, order.id, ATTENTION_SETTLED_BY_CANCEL);
      return;
    }
    if (!this.client.isConfigured()) return; // giữ PENDING, cron thử lại khi có cấu hình
    try {
      let pancakeId = order.pancakeOrderId;
      if (!pancakeId) {
        // Lần đẩy đang chạy dở: tra lúc này có thể chưa thấy đơn sắp được tạo → đợi nó xong rồi thử lại.
        if (this.pushInFlight(order)) throw new PancakeApiError(`Đơn ${order.code} đang được đẩy sang Pancake — huỷ sau.`, true);
        const found = await this.findOnPancake(order, true);
        const foundId = pancakeOrderIdOf(found);
        if (!foundId) {
          const r = await this.prisma.order.updateMany({
            where: { id: order.id, pancakeOrderId: null },
            data: { pancakeCancelStatus: PANCAKE_CANCEL.NOT_FOUND, pancakePushClaimedAt: null, pancakeSyncError: null },
          });
          if (r.count === 0) throw new PancakeApiError(`Đơn ${order.code} vừa lên Pancake — huỷ lại theo mã đơn Pancake.`, true);
          await clearPancakeAttention(this.prisma, order.id, ATTENTION_SETTLED_BY_CANCEL);
          return;
        }
        pancakeId = foundId;
        await this.prisma.order.updateMany({ where: { id: order.id, pancakeOrderId: null }, data: { pancakeOrderId: pancakeId } });
        await touchOrderMirror(order.id);
      }
      const outcome = await cancelPancakeOrder(this.client, pancakeId);
      if (outcome.kind === 'HANDED_OVER') {
        await this.setCancelStatus(order.id, PANCAKE_CANCEL.TOO_LATE);
        await flagPancakeAttention(
          this.prisma,
          this.alerts,
          order,
          `Đơn đã huỷ ở Tubu nhưng Pancake báo đã bàn giao vận chuyển (mã ${outcome.status}) — liên hệ đơn vị vận chuyển chặn giao/hoàn hàng và đối soát tiền.`,
          this.logger,
        );
        return;
      }
      await this.setCancelStatus(order.id, outcome.kind === 'NOT_FOUND' ? PANCAKE_CANCEL.NOT_FOUND : PANCAKE_CANCEL.CANCELLED);
      await clearPancakeAttention(this.prisma, order.id, ATTENTION_SETTLED_BY_CANCEL);
    } catch (err) {
      // Pancake đã trả lời và từ chối lệnh huỷ đơn chưa bàn giao: thử lại ngay không đổi được kết quả → chốt luôn, báo huỷ tay.
      const refused = err instanceof PancakeCancelRefusedError;
      const terminal = final || refused;
      await this.prisma.order.update({
        where: { id: order.id },
        data: {
          pancakeSyncError: refused ? `${PANCAKE_CANCEL_REFUSED_PREFIX}${pancakeErrorText(err)}` : pancakeErrorText(err),
          ...(terminal ? { pancakeCancelStatus: PANCAKE_CANCEL.FAILED } : {}),
        },
      });
      if (terminal) {
        await flagPancakeAttention(
          this.prisma,
          this.alerts,
          order,
          `${ATTENTION_CANCEL_PENDING} (đơn Pancake #${order.pancakeOrderId ?? 'chưa rõ'}): ${pancakeErrorText(err)}. HUỶ TAY trên Pancake để kho không giao.`,
          this.logger,
        );
      }
      throw err;
    }
  }

  /**
   * Xoá đơn trên Pancake cho đơn đã xoá ở Tubu (job 'delete'). Tài liệu Open API không có lệnh DELETE; chỉ liệt kê trạng thái
   * 7 (đã xoá) là giá trị ghi được của PUT — CHƯA thử với Pancake thật, nên đọc lại đơn sau PUT rồi mới ghi "đã xoá".
   * Đọc trước khi ghi: đơn đã xoá thì không gửi lần hai, đơn Pancake đã giao vận chuyển thì không xoá.
   */
  async deleteOnPancake(orderId: string, final = false): Promise<void> {
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    if (!order.deletedAt || order.pancakeDeleteStatus === PANCAKE_DELETE.DELETED) return; // đã khôi phục, hay đã xoá xong
    const mark = (pancakeDeleteStatus: string, pancakeDeleteError: string | null) =>
      this.prisma.order.updateMany({ where: { id: orderId, deletedAt: { not: null } }, data: { pancakeDeleteStatus, pancakeDeleteError } });
    if (!this.client.isConfigured()) {
      await mark(PANCAKE_DELETE.FAILED, 'Chưa cấu hình Pancake.');
      return;
    }
    try {
      const pancakeId = order.pancakeOrderId ?? pancakeOrderIdOf(await this.findOnPancake(order, true));
      const before = pancakeId ? await this.client.getOrder(pancakeId) : null;
      if (pancakeId && before && Number(before.status) !== PANCAKE_ORDER_STATUS.DELETED) {
        if (isPancakeHandedOver(before.status)) {
          await mark(PANCAKE_DELETE.FAILED, 'Pancake báo đơn đã giao vận chuyển.');
          return;
        }
        if (pancakePaidAmount({ ...before }) > 0) {
          await mark(PANCAKE_DELETE.FAILED, 'Đơn trên Pancake đã ghi nhận tiền khách trả.');
          return;
        }
        await this.client.updateOrder(pancakeId, { status: PANCAKE_ORDER_STATUS.DELETED });
        const after = await this.client.getOrder(pancakeId);
        if (after && Number(after.status) !== PANCAKE_ORDER_STATUS.DELETED) {
          await mark(PANCAKE_DELETE.FAILED, `Pancake không nhận lệnh xoá (đơn còn trạng thái ${String(after.status)}).`);
          return;
        }
      }
      await mark(PANCAKE_DELETE.DELETED, null);
    } catch (err) {
      await mark(final ? PANCAKE_DELETE.FAILED : PANCAKE_DELETE.PENDING, pancakeErrorText(err));
      throw err;
    }
  }

  /**
   * Đơn Pancake mang đúng mã đơn này (ưu tiên đơn còn sống, cũ nhất). Có nhiều đơn sống → báo admin đơn trùng.
   * Đơn khớp mã mà mã đơn Pancake không đọc được là đơn CÓ THẬT chưa biết là đơn nào: ném lỗi tạm thay vì coi như "không có đơn"
   * (đường đẩy sẽ tạo đơn trùng mỗi lần thử lại, đường huỷ sẽ chốt NOT_FOUND khi đơn Pancake còn sống). Đường huỷ bỏ qua đơn
   * không đọc được mã mà Pancake đã huỷ rồi: không còn gì để huỷ.
   */
  private async findOnPancake(order: Pick<Order, 'id' | 'code'>, forCancel = false): Promise<PancakeOrderDTO | null> {
    const matches = (await this.client.searchOrders(order.code)).filter((o) => pancakeOrderHasCode(o, order.code));
    const alive = matches.filter((o) => !isPancakeCancelled(o.status));
    const candidates = alive.length > 0 ? alive : forCancel ? matches.filter((o) => pancakeOrderIdOf(o) !== null) : matches;
    if (candidates.length === 0) return null;
    if (candidates.some((o) => pancakeOrderIdOf(o) === null)) {
      throw new PancakeApiError(
        `Pancake có đơn mang mã ${order.code} nhưng mã đơn Pancake không đọc được — chưa ${forCancel ? 'chốt huỷ' : 'tạo đơn mới'} để khỏi ${forCancel ? 'bỏ sót đơn còn sống' : 'tạo trùng'}, thử lại sau.`,
        true,
      );
    }
    const pool = candidates.sort((a, b) => String(a.inserted_at ?? '').localeCompare(String(b.inserted_at ?? '')));
    if (alive.length > 1) {
      await flagPancakeAttention(
        this.prisma,
        this.alerts,
        order,
        `Pancake có ${alive.length} đơn mang mã ${order.code} (${alive.map((o) => `#${o.id}`).join(', ')}). Đã gắn #${pool[0]!.id}; HUỶ các đơn trùng còn lại trên Pancake.`,
        this.logger,
      );
    }
    return pool[0]!;
  }

  private async adopt(order: OrderWithItems, found: PancakeOrderDTO): Promise<string> {
    // findOnPancake chỉ trả đơn có mã đọc được; không có thì không gắn gì (String(object) sẽ thành mã đơn Pancake "[object Object]").
    const pancakeOrderId = pancakeOrderIdOf(found);
    if (!pancakeOrderId) throw new PancakeApiError(`Đơn Pancake tìm thấy cho ${order.code} không có mã đọc được.`, true);
    this.logger.warn(`Đơn ${order.code} đã có trên Pancake (#${pancakeOrderId}) từ lần đẩy trước — gắn lại, không tạo đơn mới.`);
    // Đơn tìm thấy được tạo bởi lần thử trước, có thể trước khi khách trả tiền: để job thanh toán tự kiểm.
    await this.saveCreated(order, pancakeOrderId, false, true);
    // Không biết lần thử trước gửi ghi chú kho nào: đơn đang có ghi chú thì gửi lại.
    await this.followUpStaffNote(order, null);
    return pancakeOrderId;
  }

  /** `adopted`: gắn lại đơn Pancake do lần thử trước tạo (không biết thân lúc đó), khác với đơn vừa tạo từ chính `order`. */
  private async saveCreated(order: OrderWithItems, pancakeOrderId: string, paymentSynced: boolean, adopted = false): Promise<void> {
    const saved = await this.prisma.order.updateMany({
      where: { id: order.id, pancakeOrderId: null },
      data: {
        pancakeOrderId,
        pancakePushStatus: PANCAKE_PUSH.SYNCED,
        pancakePushClaimedAt: null,
        pancakeSyncError: null,
        pancakeErrorKind: null,
        pancakePaymentSynced: paymentSynced,
      },
    });
    if (saved.count === 0) {
      await this.flagDuplicateCreate(order, pancakeOrderId);
      return;
    }
    // Đơn vừa có pancakeOrderId: bản sao MSS (gửi trước đó với pancake_order_id null) cần số mới.
    await touchOrderMirror(order.id);
    await clearPancakeAttention(this.prisma, order.id, ATTENTION_PUSH_FAILED);
    await removeFailedPancakePush(this.pushQueue, order.id);
    // Một lần đẩy thành công (đơn nào cũng được) nghĩa là khoá API đã đúng lại: cả nhóm CONFIG quay lại lô thử lại của cron, đánh dấu
    // CONFIG_RECHECK để lần thử kế tiếp mà vẫn 401/403 thì biết đó là lỗi riêng của đơn (kindAfterFailure), không rơi lại nhóm CONFIG mãi.
    await this.prisma.order.updateMany({ where: { pancakeOrderId: null, pancakeErrorKind: PUSH_ERROR_KIND.CONFIG }, data: { pancakeErrorKind: PUSH_ERROR_KIND.CONFIG_RECHECK } });
    // Đơn đổi trạng thái trong lúc đang tạo: huỷ ngay bên Pancake / báo đã thanh toán.
    const now = await this.prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    if (now.status === 'CANCELLED') {
      await this.requestCancel(now);
    } else if (now.paymentStatus === 'PAID' && !now.pancakePaymentSynced && isPrepaidMethod(now.paymentMethod)) {
      await this.enqueuePayment(now.id).catch((e) => this.logger.error(`Enqueue cập nhật thanh toán Pancake lỗi cho ${now.code}: ${pancakeErrorText(e)}`));
    } else if (
      now.paymentStatus === 'UNPAID' &&
      now.paymentMethod === 'COD' &&
      (order.paymentMethod === 'BANK_TRANSFER' || (adopted && (await switchedFromTransfer(this.prisma, now))))
    ) {
      // Khách đổi sang COD trong lúc lệnh tạo đơn đang bay (thân vừa gửi dựng khi còn chuyển khoản), hoặc đơn vừa gắn do lần thử trước tạo lúc còn
      // chuyển khoản: ghi chú trên Pancake còn "chờ chuyển khoản". Sửa lại một lần (PUT cùng nội dung nếu thân đã đúng).
      await enqueuePancakeCodSwitch(this.pushQueue, now.id).catch((e) =>
        flagPancakeAttention(this.prisma, this.alerts, now, `${ATTENTION_COD_SWITCH_PENDING} (#${pancakeOrderId}): ${pancakeErrorText(e)}. Sửa tay ghi chú thành thu COD rồi giao.`, this.logger),
      );
    }
    // Khối riêng (không nối chuỗi trên): khách tự sửa địa chỉ/ghi chú giữa lúc dựng thân và lúc lưu mã (thân vừa gửi mang địa chỉ cũ), hoặc đơn vừa
    // gắn do lần thử trước tạo (không biết thân lúc đó) mà khách từng sửa: PUT lại địa chỉ/ghi chú một lần (cùng nội dung nếu thân đã đúng).
    if (now.status !== 'CANCELLED' && (editFingerprint(now) !== editFingerprint(order) || (adopted && (await this.customerEdited(now.id))))) {
      await enqueuePancakeCustomerEdit(this.pushQueue, now.id).catch((e) =>
        flagPancakeAttention(
          this.prisma,
          this.alerts,
          now,
          `${ATTENTION_CUSTOMER_EDIT_PENDING} (#${pancakeOrderId}): ${pancakeErrorText(e)}. Sửa tay địa chỉ/ghi chú theo đơn Tubu.`,
          this.logger,
        ),
      );
    }
  }

  /** Khách từng tự sửa địa chỉ/ghi chú đơn này (dòng lịch sử của lần sửa). */
  private async customerEdited(orderId: string): Promise<boolean> {
    const row = await this.prisma.orderStatusHistory.findFirst({ where: orderEditHistoryWhere(orderId), select: { id: true } });
    return row !== null;
  }

  /**
   * `saveCreated` không gắn được vì đơn đã có mã Pancake. Mã đó khác mã ta vừa tạo/tìm thấy nghĩa là kho có HAI đơn cho một đơn Tubu (ngoài cửa sổ chờ
   * gửi, tới đây là việc Pancake trả lời quá chậm): không đè mã đã lưu, gắn "Cần xử lý" bảo huỷ đơn mới và báo ops. Cùng mã thì lượt khác đã lưu hộ.
   */
  private async flagDuplicateCreate(order: Pick<Order, 'id' | 'code'>, createdId: string): Promise<void> {
    const current = await this.prisma.order.findUnique({ where: { id: order.id }, select: { pancakeOrderId: true } });
    const savedId = current?.pancakeOrderId;
    if (!savedId || savedId === createdId) return;
    const reason = `Pancake có 2 đơn cho đơn ${order.code}: #${savedId} và #${createdId}. Huỷ #${createdId} trên Pancake trước khi kho giao.`;
    this.logger.error(`Đơn ${order.code}: ${reason}`);
    await flagPancakeAttention(this.prisma, this.alerts, order, reason, this.logger);
  }

  private async requestCancel(order: Pick<Order, 'id' | 'code'>): Promise<void> {
    await this.setCancelStatus(order.id, PANCAKE_CANCEL.PENDING);
    await this.enqueueCancel(order.id).catch((e) =>
      this.logger.error(`Enqueue huỷ Pancake lỗi cho đơn ${order.code}: ${pancakeErrorText(e)} — cron cứu hộ thử lại.`),
    );
  }

  /** Không cần pushLeaseFreeWhere: STALE chặn mọi claim (NOT_STALE_WHERE) nên ghi đè PUSHING không mở khoá cho lượt thứ hai; lượt đang bay thành công vẫn về SYNCED. */
  private async markStale(order: Pick<Order, 'id' | 'code' | 'status'>, why: string): Promise<void> {
    const r = await this.prisma.order.updateMany({
      where: { id: order.id, pancakeOrderId: null, AND: [NOT_STALE_WHERE] },
      data: { pancakePushStatus: PANCAKE_PUSH.STALE },
    });
    if (r.count === 0) return;
    this.logger.warn(`Không tự đẩy đơn ${order.code} sang Pancake: ${why}.`);
  }

  /** Còn trong cửa sổ chờ kể từ lúc gửi lệnh tạo đơn gần nhất (cùng ranh giới với `sendWindowOpenWhere`: dấu đúng cuối cửa sổ vẫn chờ). */
  private sendSettling(stamp: Date | null | undefined): boolean {
    return stamp != null && Date.now() - stamp.getTime() <= PancakeOrderService.SEND_SETTLE_MS;
  }

  private pushInFlight(order: Pick<Order, 'pancakePushStatus' | 'pancakeLastAttemptAt'>): boolean {
    return (
      order.pancakePushStatus === PANCAKE_PUSH.PUSHING &&
      order.pancakeLastAttemptAt != null &&
      Date.now() - order.pancakeLastAttemptAt.getTime() < PancakeOrderService.PUSH_LEASE_MS
    );
  }

  /**
   * Lượt này thua CAS dấu gửi: nhả quyền về PENDING mà KHÔNG đổi loại lỗi/lời lỗi, không đốt hay hoàn lượt (lượt claim đã tính một), không báo.
   * Ghi ghim `pancakeLastAttemptAt` của lượt và trạng thái PUSHING: lượt khác đã claim tiếp, hoặc markOverdue đã đánh STALE, thì không ghi gì.
   */
  private async releaseSettling(order: Pick<Order, 'id' | 'code'>, fence: Date): Promise<void> {
    const released = await this.prisma.order.updateMany({
      where: { id: order.id, pancakeOrderId: null, pancakePushStatus: PANCAKE_PUSH.PUSHING, pancakeLastAttemptAt: fence },
      data: { pancakePushStatus: PANCAKE_PUSH.PENDING },
    });
    if (released.count === 0) this.logger.warn(`Đơn ${order.code}: lượt đẩy đã mất quyền, không nhả về PENDING (trạng thái do lượt khác quyết).`);
  }

  /**
   * Ghi trạng thái của cổng (SKIPPED/WAITING_*). Cổng đọc từ bản chụp: khách vừa trả tiền và job thanh toán đã claim PUSHING giữa lúc đọc và
   * ghi thì không được đè (xem pushLeaseFreeWhere); hụt thì không ghi gì, lượt đang bay tự quyết kết cục.
   */
  private setPushStatus(orderId: string, status: string) {
    return this.prisma.order.updateMany({
      where: { id: orderId, pancakeOrderId: null, AND: [NOT_STALE_WHERE, pushLeaseFreeWhere()] },
      data: { pancakePushStatus: status },
    });
  }

  /**
   * `updateMany` không bao giờ ghi `pancakePushStatus` lên đơn STALE (xem NOT_STALE_WHERE). Câu ghi đầu mang điều kiện "chưa STALE"; hụt
   * VÌ đơn STALE thì ghi lại BỎ trường trạng thái, nên loại lỗi, lời lỗi, mốc và hoàn lượt vẫn được ghi. Câu thứ hai mang đúng điều kiện
   * "đang STALE": câu đầu có thể hụt vì lý do khác (lượt khác đang giữ quyền đẩy, loại lỗi vừa đổi), và lý do đó có thể hết ngay sau đó;
   * khi ấy ghi bỏ trạng thái sẽ để lại đơn chưa FAILED mà vẫn báo như đã ghi. Dữ liệu không có trạng thái thì ghi thẳng.
   */
  private async updateManyKeepingStale(where: Prisma.OrderWhereInput, data: Record<string, unknown>): Promise<{ count: number }> {
    if (!('pancakePushStatus' in data)) return this.prisma.order.updateMany({ where, data });
    const withStatus = await this.prisma.order.updateMany({ where: { AND: [where, NOT_STALE_WHERE] }, data });
    if (withStatus.count > 0) return withStatus;
    const rest = { ...data };
    delete rest.pancakePushStatus;
    return this.prisma.order.updateMany({ where: { AND: [where, { pancakePushStatus: PANCAKE_PUSH.STALE }] }, data: rest });
  }

  private setPushError(orderId: string, err: unknown) {
    return this.prisma.order.update({ where: { id: orderId }, data: { pancakeSyncError: pancakeErrorText(err) } });
  }

  private setCancelStatus(orderId: string, status: string) {
    return this.prisma.order.update({
      where: { id: orderId },
      data: { pancakeCancelStatus: status, ...(status === PANCAKE_CANCEL.PENDING ? {} : { pancakeSyncError: null }) },
    });
  }

  /** Người nhận: snapshot địa chỉ của đơn; đơn đại lý cũ chỉ có ghi chú → lấy từ sổ địa chỉ / hồ sơ đại lý. */
  private async recipientOf(order: Pick<Order, 'code' | 'type' | 'userId' | 'shippingAddress'>): Promise<PancakeRecipient> {
    const snap = (order.shippingAddress ?? {}) as Record<string, unknown>;
    const s = (k: string) => (typeof snap[k] === 'string' ? (snap[k] as string).trim() : '');
    let r: PancakeRecipient = {
      name: s('recipient'),
      phone: s('phone'),
      street: s('street'),
      ward: s('ward'),
      district: s('district'),
      province: s('province'),
      provinceCode: s('provinceCode'),
      districtCode: s('districtCode'),
      wardCode: s('wardCode'),
    };
    if ((!r.phone || !r.name) && order.type === 'DEALER') {
      const d = await resolveDealerRecipient(this.prisma, order.userId);
      if (d) r = { ...d, name: d.recipient };
    }
    if (!r.phone || !r.name || ![r.street, r.ward, r.province].some(Boolean)) {
      throw new PancakeOrderDataError(`Đơn ${order.code} thiếu tên, SĐT hoặc địa chỉ người nhận — bổ sung rồi đẩy lại.`);
    }
    return r;
  }

  private async variationsOf(order: OrderWithItems) {
    const variations = await this.prisma.variation.findMany({
      where: { id: { in: order.items.map((i) => i.variationId) } },
      select: { id: true, pancakeId: true, retailPrice: true, product: { select: { fulfilment: true } } },
    });
    return new Map(
      variations.map((v) => [v.id, { pancakeId: v.pancakeId, retailPrice: v.retailPrice, fulfilment: v.product?.fulfilment ?? null }]),
    );
  }

  /** Dòng do kho Tubu giao (isPancakeFulfilledLine): có mã biến thể Pancake thật, sản phẩm không phải đối tác tự giao. */
  private pancakeLinesOf(variations: Map<string, { pancakeId: string | null; fulfilment: string | null }>): PancakeLinePredicate {
    return (line) => {
      const v = variations.get(line.variationId);
      return v != null && isPancakeFulfilledLine(v);
    };
  }

  /** Dòng không có mã Pancake trên đơn kho Tubu (đơn cũ lẫn hàng đối tác, dữ liệu lỗi): admin xử lý tay qua hàng đợi Pancake. */
  private async flagUnpushableLines(orderId: string, code: string, count: number, none: boolean): Promise<void> {
    const reason = none
      ? `Đơn không có dòng nào có mã Pancake hợp lệ (${count} dòng) — chưa gửi kho, cần xử lý tay.`
      : `${count} dòng không có mã Pancake (hàng đối tác tự giao hoặc dữ liệu lỗi) — chỉ gửi kho phần còn lại, xử lý tay phần này.`;
    this.logger.warn(`Đơn ${code}: ${reason}`);
    await writePancakeAttention(this.prisma, orderId, reason);
  }

  /** Đơn đại lý ghi công nợ — cùng điều kiện DealerService.confirmDealerOrderPayment dùng để nhận diện. */
  private async isOnDealerCredit(order: Pick<Order, 'id' | 'type'>): Promise<boolean> {
    if (order.type !== 'DEALER') return false;
    const debit = await this.prisma.dealerCreditLedger.findFirst({ where: { refType: 'ORDER', refId: order.id }, select: { id: true } });
    return debit !== null;
  }

  /**
   * Ghi chú thu gom cho kho (người đọc): tình trạng vận đơn Gomdon để kho biết có được tự đặt hãng vận chuyển hay
   * không — tag RECYCLING/GOMDON là bản máy đọc được của cùng thông tin.
   */
  private async buildRecyclingNote(order: OrderWithItems): Promise<string | null> {
    if (!order.hasRecyclingPickup) return null;
    const variations = await this.prisma.variation.findMany({
      where: { id: { in: order.items.map((i) => i.variationId) } },
      select: { id: true, weight: true },
    });
    const fallback = await this.recyclingWeightFallback();
    const { maxKg } = recyclingWeight(order.items, new Map(variations.map((v) => [v.id, v.weight])), fallback);
    const noteDetail = recyclingNoteDetail(order.recyclingNote);
    const recyclingTag = `[ĐƠN ĐỔI HÀNG - THU GOM RÁC TÁI CHẾ TỐI ĐA ${maxKg}kg${noteDetail}]`;

    if (order.gomdonPartnerCode) {
      return `${recyclingTag} Mã VĐ Gomdon: ${order.gomdonPartnerCode} [ĐÃ CÓ VẬN ĐƠN - KHÔNG TẠO VẬN ĐƠN KHÁC]`;
    }
    if (order.gomdonStatus === GOMDON_STATE.AWAITING_PAYMENT) {
      return `${recyclingTag} [CHỜ THANH TOÁN - VẬN ĐƠN GOMDON TỰ TẠO SAU KHI KHÁCH THANH TOÁN, KHÔNG TẠO VẬN ĐƠN KHÁC]`;
    }
    if (
      order.gomdonStatus === GOMDON_STATE.NEEDS_MANUAL_CHECK ||
      order.gomdonStatus === GOMDON_STATE.CREATING ||
      order.gomdonStatus == null
    ) {
      return `${recyclingTag} [KIỂM TRA GOMDON (mã đơn ${order.code}) TRƯỚC KHI TẠO VẬN ĐƠN TAY]`;
    }
    return `${recyclingTag} [LỖI TẠO GOMDON - CẦN TẠO VẬN ĐƠN BẰNG TAY]`;
  }

  /** Quà hiện vật 0đ đã gắn vào đơn này (chỉ đơn kiện Tubu có), theo thứ tự khách đổi. */
  private async buildGiftNote(order: Pick<Order, 'id'>): Promise<string | null> {
    const gifts = await this.prisma.wasteGiftRedemption.findMany({
      where: { attachedOrderId: order.id },
      select: { code: true, giftName: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return giftNoteSegment(gifts);
  }

  /**
   * Đoạn "Ghi chú kho: …" khi cờ pancake.staff_note_enabled bật và đơn có ghi chú nội bộ; còn lại null (ghi chú Pancake như trước). Tên, SĐT, địa
   * chỉ của người nhận và chủ tài khoản đọc lại từ DB mỗi lần để che: followUpStaffNote so chữ dựng lại với chữ đã gửi.
   */
  private async buildStaffNote(order: Pick<Order, 'id'>): Promise<string | null> {
    if (!(await pancakeStaffNoteEnabled(this.systemConfig))) return null;
    const row = await this.prisma.orderStaffNote.findUnique({ where: { orderId: order.id }, select: { note: true } });
    if (!row?.note) return null;
    const owner = await this.prisma.order.findUnique({
      where: { id: order.id },
      select: { shippingAddress: true, user: { select: { fullName: true, phone: true } } },
    });
    return pancakeStaffNoteSegment(row.note, staffNoteCustomerOf(owner));
  }

  /**
   * Gọi sau khi Pancake đã nhận thân mang đoạn ghi chú kho `sent`. CSKH lưu chữ khác trong lúc đó (lệnh tạo đơn đang bay, job khác dựng thân trước
   * khi lưu) thì Pancake đang giữ chữ cũ: xếp job ghi chú kho. Cờ tắt thì không đọc bảng ghi chú và không xếp gì. Lỗi xếp hàng chỉ ghi log: lệnh vừa
   * gửi đã xong, ghi chú vẫn in trên phiếu soạn hàng.
   */
  private async followUpStaffNote(order: Pick<Order, 'id' | 'code'>, sent: string | null): Promise<void> {
    try {
      if ((await this.buildStaffNote(order)) === sent) return;
      await enqueuePancakeStaffNote(this.pushQueue, order.id);
    } catch (err) {
      this.logger.error(`Không xếp được job gửi lại ghi chú kho của đơn ${order.code} sang Pancake: ${pancakeErrorText(err)}`);
    }
  }

  private async recyclingWeightFallback(): Promise<number> {
    if (!this.systemConfig) return DEFAULT_GOMDON_WEIGHT_FALLBACK;
    try {
      return (await loadGomdonConfig(this.systemConfig)).defaultWeightFallback;
    } catch {
      return DEFAULT_GOMDON_WEIGHT_FALLBACK;
    }
  }
}

/** Báo động khi chưa ghi được mã vận đơn Gomdon vào đơn Pancake (cả đơn COD lẫn trả trước). */
export function waybillNoteAlert(partnerCode: string, pancakeOrderId: string, err: unknown): string {
  return (
    `Đã có vận đơn Gomdon ${partnerCode} nhưng chưa ghi được mã vào đơn Pancake #${pancakeOrderId} (${pancakeErrorText(err)}) — ` +
    'ghi mã vào ghi chú Pancake, KHÔNG tạo vận đơn khác.'
  );
}

export type PancakeCancelOutcome =
  | { kind: 'CANCELLED'; status: number | string | null }
  | { kind: 'NOT_FOUND' }
  | { kind: 'HANDED_OVER'; status: number | string };

/**
 * Huỷ một đơn Pancake theo D1: đọc trạng thái trước — đã bàn giao vận chuyển (Đã gửi hàng trở đi) thì KHÔNG huỷ;
 * đã huỷ/xoá thì coi như xong; còn lại PUT status=6. Pancake từ chối lệnh huỷ thì đọc lại trạng thái một lần: đã
 * bàn giao → HANDED_OVER, không thì ném để người gọi thử lại / báo huỷ tay.
 */
export async function cancelPancakeOrder(
  client: PancakeClient,
  pancakeOrderId: string,
  opts: { timeoutMs?: number } = {},
): Promise<PancakeCancelOutcome> {
  const current = await client.getOrder(pancakeOrderId, opts);
  if (!current) return { kind: 'NOT_FOUND' };
  if (isPancakeHandedOver(current.status)) return { kind: 'HANDED_OVER', status: current.status! };
  if (isPancakeCancelled(current.status)) return { kind: 'CANCELLED', status: current.status ?? null };
  try {
    const res = await client.updateOrder(pancakeOrderId, { status: PANCAKE_ORDER_STATUS.CANCELLED }, opts);
    return { kind: 'CANCELLED', status: res?.status ?? PANCAKE_ORDER_STATUS.CANCELLED };
  } catch (err) {
    if (err instanceof PancakeApiError && err.notFound) return { kind: 'NOT_FOUND' };
    if (err instanceof PancakeApiError && !err.transient) {
      const after = await client.getOrder(pancakeOrderId, opts);
      if (!after) return { kind: 'NOT_FOUND' };
      if (isPancakeHandedOver(after.status)) return { kind: 'HANDED_OVER', status: after.status! };
      if (isPancakeCancelled(after.status)) return { kind: 'CANCELLED', status: after.status ?? null };
      throw new PancakeCancelRefusedError(err.message, after.status ?? null);
    }
    throw err;
  }
}
