import { orderCopy } from '../account-copy';
import { journeyEventLabel, journeyEvents } from '../shipping-events';
import { fillCopy } from '../shop-copy';

/**
 * Trang theo dõi đơn của khách (Mini App và web): đơn đang ở đâu, bao giờ tới, làm được gì lúc này. Mọi điều kiện lấy từ dữ liệu
 * API đã trả (trạng thái, cờ `canCancel`, `manualHandling`, mốc giao, hạn thanh toán, dòng đã đánh giá), không đoán thêm. Hai app chỉ vẽ.
 */

const DAY_MS = 86_400_000;
const VN_OFFSET_MS = 7 * 3_600_000;
const pad2 = (n: number) => String(n).padStart(2, '0');

export interface TrackItem {
  id?: string | null;
  productSlug?: string | null;
  productPublic?: boolean;
  reviewId?: string | null;
  reviewable?: boolean;
  backorderedQty?: number | null;
}

export interface TrackOrder {
  status: string;
  createdAt: string;
  updatedAt?: string | null;
  deliveredAt?: string | null;
  type?: string | null;
  paymentMethod: string;
  paymentStatus?: string | null;
  paymentDeadline?: string | null;
  manualHandling?: boolean | null;
  canCancel?: boolean | null;
  /** Lý do huỷ viết sẵn cho khách đọc (API đã lọc, ví dụ "Bạn đã huỷ: Đổi ý, không muốn mua nữa"); API cũ không trả. */
  cancelReason?: string | null;
  placedForCustomer?: boolean | null;
  referrerUserId?: string | null;
  statusTimes?: Partial<Record<string, string>>;
  shippingCode?: string | null;
  gomdonOrderId?: string | null;
  gomdonPartnerCode?: string | null;
  gomdonStatus?: string | null;
  hasRecyclingPickup?: boolean | null;
  shippingHistory?: readonly ({ at?: string | null; status?: string | null; code?: string | null } | null | undefined)[] | null;
  items?: readonly TrackItem[] | null;
}

export interface TrackCtx {
  /** Giờ hiện tại (ms); thiếu thì `Date.now()`. */
  now?: number;
  userId?: string | null;
  /** Khoảng ngày giao dự kiến đã ghép ("30/10 – 01/11"). */
  etaLabel?: string | null;
  /** Số ngày được đổi/trả kể từ khi giao; thiếu thì 7 như cấu hình mặc định. */
  returnDays?: number;
  /** Chữ đếm ngược tới hạn thanh toán ("2 giờ 05 phút"), do hook đếm ngược của app tính (giờ máy chủ). */
  deadlineLeft?: string;
  /** Đang ở Mini App: nút chính của đơn chờ mở Checkout SDK của Zalo (mặc định là trang chuyển khoản của web). */
  zaloCheckout?: boolean;
  /** Đơn đã có yêu cầu đổi/trả đang chờ duyệt. */
  pendingReturn?: boolean;
  /** Còn dòng nào chưa trả hết số lượng. Chưa biết (chưa tải) thì để trống: coi như còn. */
  returnableLeft?: boolean;
}

export type OrderStage =
  | 'PAY_WAIT'
  | 'PAY_MANUAL'
  | 'PAY_OVERDUE'
  | 'CONFIRMED'
  | 'PACKED'
  | 'CARRIER_BOOKED'
  | 'SHIPPING'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'RETURNED'
  | 'OTHER';

/** Kho đã đặt hãng cho đơn (Pancake gắn mã vận đơn hãng lúc in phiếu) dù đơn chưa chuyển "Đang giao". Mã thu gom của Gomdon không tính. */
function carrierBooked(o: TrackOrder): boolean {
  if (o.status !== 'CONFIRMED' && o.status !== 'PACKED') return false;
  return !!o.shippingCode && o.shippingCode !== o.gomdonOrderId && o.shippingCode !== o.gomdonPartnerCode;
}

/** Bưu tá Gomdon đã cầm hàng (mã số khác 1/2/10): luật dự phòng khi API chưa trả `canCancel`. */
function recyclingPickedUp(status: string | null | undefined): boolean {
  if (!status || !/^\d+$/.test(status)) return false;
  return !['1', '2', '10'].includes(status);
}

const deadlineMs = (o: TrackOrder): number => (o.paymentDeadline ? Date.parse(o.paymentDeadline) : Number.NaN);

/** Đơn COD đặt trong Mini App mà khách chưa xác nhận ở Checkout SDK của Zalo. */
export const awaitsZaloCod = (o: Pick<TrackOrder, 'status' | 'paymentMethod'>): boolean => o.status === 'PENDING_PAYMENT' && o.paymentMethod === 'COD';

/**
 * Đơn còn chờ khách trả tiền hoặc xác nhận, Tubu chưa nhận xử lý tay và chưa quá hạn. Không có hạn (hoặc hạn không đọc được) thì còn trả được.
 * Web trả bằng chuyển khoản; Mini App (`zaloCheckout`) chỉ mở Checkout SDK nên đơn chuyển khoản đặt trên web không có nút ở đó.
 */
export function canPayOrder(o: TrackOrder, now: number = Date.now(), zaloCheckout = false): boolean {
  const payable = zaloCheckout ? o.paymentMethod === 'COD' || o.paymentMethod === 'ZALOPAY' : o.paymentMethod === 'BANK_TRANSFER';
  if (o.status !== 'PENDING_PAYMENT' || !payable || o.manualHandling) return false;
  const deadline = deadlineMs(o);
  return Number.isNaN(deadline) || deadline > now;
}

/**
 * Khách tự huỷ được không, chỉ để không bày nút chắc chắn bị từ chối; máy chủ vẫn quyết. API trả `canCancel` thì theo đó; API cũ thì
 * tự xét: tới trước khi bàn giao vận chuyển (đơn đại lý chỉ tới Đã xác nhận), kho chưa đặt hãng, Tubu không xử lý tay, bưu tá thu gom
 * chưa lấy hàng, đơn CTV lên hộ khách đã trả tiền chỉ quản trị huỷ.
 */
export function canCancelOrder(o: TrackOrder, userId?: string | null): boolean {
  const cancellable = o.type === 'DEALER' ? ['PENDING_PAYMENT', 'CONFIRMED'] : ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED'];
  if (!cancellable.includes(o.status)) return false;
  if (typeof o.canCancel === 'boolean') return o.canCancel;
  if (o.manualHandling) return false;
  if (o.placedForCustomer && o.paymentStatus === 'PAID' && !!userId && o.referrerUserId === userId) return false;
  if (o.hasRecyclingPickup && recyclingPickedUp(o.gomdonStatus)) return false;
  return !carrierBooked(o);
}

/**
 * Mốc tính hạn đổi/trả, cùng thứ tự với máy chủ (OrderReturnsService.request): ngày giao, thiếu thì lần lật DELIVERED trong sổ,
 * thiếu nữa mới `updatedAt`. `updatedAt` trôi theo mọi lần ghi sau khi giao nên chỉ là mốc cuối cùng.
 */
export function deliveredBaseAt(o: Pick<TrackOrder, 'deliveredAt' | 'statusTimes' | 'updatedAt'>): string | null {
  return o.deliveredAt ?? o.statusTimes?.DELIVERED ?? o.updatedAt ?? null;
}

/** Hạn đổi/trả còn mở không, theo `deliveredBaseAt`. Không có mốc nào thì để máy chủ quyết (coi như còn). */
export function returnWindowOpen(o: TrackOrder, days: number, now: number = Date.now()): boolean {
  const base = deliveredBaseAt(o);
  if (!base) return true;
  return Date.parse(base) + days * DAY_MS > now;
}

export function orderStage(o: TrackOrder, now: number = Date.now()): OrderStage {
  switch (o.status) {
    case 'PENDING_PAYMENT': {
      if (o.manualHandling) return 'PAY_MANUAL';
      const deadline = deadlineMs(o);
      return !Number.isNaN(deadline) && deadline <= now ? 'PAY_OVERDUE' : 'PAY_WAIT';
    }
    case 'CONFIRMED':
    case 'PACKED':
      return carrierBooked(o) ? 'CARRIER_BOOKED' : o.status === 'CONFIRMED' ? 'CONFIRMED' : 'PACKED';
    case 'SHIPPING':
    case 'DELIVERED':
    case 'CANCELLED':
    case 'RETURNED':
      return o.status;
    default:
      return 'OTHER';
  }
}

/** "18:48 05/11" theo giờ Việt Nam (UTC+7 quanh năm), không phụ thuộc múi giờ máy; khác năm với `now` thì thêm năm ("18:48 05/11/2025"). */
export function shortDateTime(iso: string, now: number = Date.now()): string {
  const d = new Date(Date.parse(iso) + VN_OFFSET_MS);
  const year = d.getUTCFullYear() === new Date(now + VN_OFFSET_MS).getUTCFullYear() ? '' : `/${d.getUTCFullYear()}`;
  return `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} ${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}${year}`;
}

const dayMonth = (ms: number): string => {
  const d = new Date(ms + VN_OFFSET_MS);
  return `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;
};

/** Dòng đầu tiên chưa có đánh giá mà khách viết được: còn trang sản phẩm, mua lẻ cho chính mình (API cũ chưa trả `reviewable` thì coi là viết được). */
export function pendingReviewItem(o: TrackOrder): TrackItem | null {
  if (o.status !== 'DELIVERED') return null;
  return (o.items ?? []).find((it) => !!it.productSlug && it.productPublic !== false && !it.reviewId && it.reviewable !== false) ?? null;
}

export interface OrderHeadline {
  stage: OrderStage;
  /** Một câu nói đơn đang ở đâu. */
  sentence: string;
  /** Lý do huỷ của đơn đã huỷ, nguyên văn từ API; null khi đơn không huỷ hoặc API không trả. */
  reason: string | null;
  /** Mốc cần biết: ngày giao dự kiến, hạn thanh toán, hạn đổi/trả. */
  milestone: string | null;
  /** Bước kế tiếp của khách (hoặc của Tubu). */
  next: string | null;
}

const SENTENCE: Record<OrderStage, (() => string) | null> = {
  PAY_WAIT: () => fillCopy('order.sentence.payWait'),
  PAY_MANUAL: () => fillCopy('order.sentence.payManual'),
  PAY_OVERDUE: () => fillCopy('order.sentence.payOverdue'),
  CONFIRMED: () => fillCopy('order.sentence.confirmed'),
  PACKED: () => fillCopy('order.sentence.packed'),
  CARRIER_BOOKED: () => fillCopy('order.sentence.carrierBooked'),
  SHIPPING: () => fillCopy('order.sentence.shipping'),
  DELIVERED: () => fillCopy('order.sentence.delivered'),
  CANCELLED: () => fillCopy('order.sentence.cancelled'),
  RETURNED: () => fillCopy('order.sentence.returned'),
  OTHER: null,
};

const COD_SENTENCE: Partial<Record<OrderStage, () => string>> = {
  PAY_WAIT: () => fillCopy('order.sentence.codWait'),
  PAY_OVERDUE: () => fillCopy('order.sentence.codOverdue'),
};

export function orderHeadline(o: TrackOrder, ctx: TrackCtx = {}): OrderHeadline {
  const now = ctx.now ?? Date.now();
  const stage = orderStage(o, now);
  const cod = awaitsZaloCod(o);
  const sentence = ((cod ? COD_SENTENCE[stage] : undefined) ?? SENTENCE[stage])?.() ?? '';
  const days = ctx.returnDays ?? 7;
  const eta = ctx.etaLabel ? orderCopy.etaLine(ctx.etaLabel) : null;

  let milestone: string | null = null;
  let next: string | null = null;
  let reason: string | null = null;
  switch (stage) {
    case 'PAY_WAIT': {
      if (o.paymentDeadline && !Number.isNaN(deadlineMs(o))) {
        const at = shortDateTime(o.paymentDeadline, now);
        milestone = ctx.deadlineLeft
          ? fillCopy(cod ? 'order.confirmByLeft' : 'order.payByLeft', { at, t: ctx.deadlineLeft })
          : fillCopy(cod ? 'order.confirmBy' : 'order.payBy', { at });
      }
      next = fillCopy(cod ? 'order.next.codWait' : 'order.next.payWait');
      break;
    }
    case 'PAY_OVERDUE':
      next = fillCopy('order.next.payOverdue');
      break;
    case 'CONFIRMED':
    case 'PACKED':
      milestone = eta;
      next = canCancelOrder(o, ctx.userId) ? fillCopy('order.next.cancelable') : null;
      break;
    case 'CARRIER_BOOKED':
      milestone = eta;
      // Hãng mới gắn mã vận đơn, hàng chưa tới tay bưu tá: không nói "đã giao cho đơn vị vận chuyển" (trái với "hàng sắp được lấy").
      // API đã trả `canCancel` thì theo API: báo huỷ được thì không ghi "không huỷ được".
      next = canCancelOrder(o, ctx.userId) ? fillCopy('order.next.cancelable') : fillCopy('order.next.carrierBooked');
      break;
    case 'SHIPPING':
      milestone = eta;
      next = `${fillCopy('order.next.handed')} ${fillCopy('order.next.shipping', { n: days })}`;
      break;
    case 'DELIVERED': {
      const base = deliveredBaseAt(o);
      if (base && !Number.isNaN(Date.parse(base))) {
        milestone = returnWindowOpen(o, days, now) ? fillCopy('order.returnUntil', { date: dayMonth(Date.parse(base) + days * DAY_MS) }) : fillCopy('order.returnClosed');
      }
      next = pendingReviewItem(o) ? fillCopy('order.next.review') : null;
      break;
    }
    case 'CANCELLED':
      reason = typeof o.cancelReason === 'string' ? o.cancelReason.trim() || null : null;
      next = o.paymentStatus === 'PAID' || o.paymentStatus === 'REFUNDED' ? fillCopy('order.next.refund') : fillCopy('order.next.rebuy');
      break;
    case 'RETURNED':
      next = fillCopy('order.next.refund');
      break;
    default:
      break;
  }
  return { stage, sentence, reason, milestone, next };
}

export type OrderHeroLineKind = 'reason' | 'milestone' | 'next' | 'sentence';

/**
 * Câu duy nhất của thẻ trạng thái Chi tiết đơn (W47: tối đa ba phần tử là mốc ngày, trạng thái và một câu). Ưu tiên điều khách cần biết tiếp theo:
 * lý do huỷ (nguyên văn) → mốc (hạn thanh toán, ngày giao dự kiến, hạn đổi/trả) → bước kế (còn huỷ được, vì sao không huỷ được, hoàn tiền, mua lại)
 * → câu đơn đang ở đâu (thường chỉ lặp nhãn trạng thái nên đứng cuối). Riêng đơn quá hạn thanh toán, câu "sắp tự huỷ" là điều nhãn "Chờ thanh toán" không
 * nói được nên đứng trước bước kế.
 */
export function orderHeroLine(h: OrderHeadline): { kind: OrderHeroLineKind; text: string } | null {
  if (h.reason) {
    // Đơn huỷ đã trả tiền: mục Hoàn tiền nằm cuối trang, nên câu tiền đi đâu đi cùng lý do ngay ở đầu trang.
    const refund = h.next === fillCopy('order.next.refund') ? h.next : null;
    if (!refund) return { kind: 'reason', text: h.reason };
    return { kind: 'reason', text: `${/[.!?…]$/.test(h.reason) ? h.reason : `${h.reason}.`} ${refund}` };
  }
  if (h.milestone) return { kind: 'milestone', text: h.milestone };
  if (h.stage === 'PAY_OVERDUE' && h.sentence) return { kind: 'sentence', text: h.sentence };
  if (h.next) return { kind: 'next', text: h.next };
  return h.sentence ? { kind: 'sentence', text: h.sentence } : null;
}

export interface TrackEvent {
  label: string;
  at: string | null;
  /** Mốc mới nhất (đứng đầu danh sách). */
  latest: boolean;
}

/**
 * Hãng báo trễ thì mốc ghi sau lại có giờ sớm hơn: xếp lại theo giờ thật, mới nhất trên cùng. Mốc thiếu giờ hoặc giờ không đọc được giữ
 * nguyên chỗ, giờ trùng giữ thứ tự ghi (sắp ổn định) nên mốc ghi sau vẫn nằm trên.
 */
function byTimeDescending<T extends { at?: string | null }>(list: T[]): T[] {
  const time = (e: T) => (e.at ? Date.parse(e.at) : Number.NaN);
  const slots: number[] = [];
  list.forEach((e, i) => {
    if (!Number.isNaN(time(e))) slots.push(i);
  });
  const sorted = slots.map((i) => list[i]!).sort((a, b) => time(b) - time(a));
  const out = [...list];
  slots.forEach((slot, k) => {
    out[slot] = sorted[k]!;
  });
  return out;
}

/**
 * Các mốc vận chuyển hãng ghi vào đơn (Pancake, Gomdon), mới nhất trên cùng. Hãng hay bắn lại cùng một trạng thái: các mốc liền
 * nhau cùng chữ gộp thành một, giữ giờ lúc trạng thái bắt đầu (mốc sớm nhất trong cụm), vì khách muốn biết hàng tới chặng đó khi nào.
 */
export function shippingEvents(history: TrackOrder['shippingHistory']): TrackEvent[] {
  const newestFirst = byTimeDescending(journeyEvents((history ?? []).map((e) => e ?? null) as { at?: string | null; status?: string | null; code?: string | null }[]));
  const out: Omit<TrackEvent, 'latest'>[] = [];
  for (const ev of newestFirst) {
    const label = journeyEventLabel(ev);
    const prev = out[out.length - 1];
    if (prev && prev.label === label) {
      prev.at = ev.at ?? prev.at;
      continue;
    }
    out.push({ label, at: ev.at ?? null });
  }
  return out.map((e, i) => ({ ...e, latest: i === 0 }));
}

const STEPS = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING', 'DELIVERED'] as const;
const STEP_LABEL: Record<(typeof STEPS)[number], () => string> = {
  PENDING_PAYMENT: () => fillCopy('order.step.PENDING_PAYMENT'),
  CONFIRMED: () => fillCopy('order.step.CONFIRMED'),
  PACKED: () => fillCopy('order.step.PACKED'),
  SHIPPING: () => fillCopy('order.step.SHIPPING'),
  DELIVERED: () => fillCopy('order.step.DELIVERED'),
};
/** COD và Ví Tubu không bao giờ chờ thanh toán (trả khi nhận hàng, hoặc trừ ví ngay lúc đặt), nên bỏ bước đầu. */
export const NO_PAYMENT_WAIT = new Set(['COD', 'WALLET']);

export type TrackState = 'done' | 'current' | 'upcoming';

export interface TrackStep {
  key: string;
  label: string;
  state: TrackState;
  /** Giờ bước đã tới; bước chưa tới thì null. Bước đầu thiếu dòng lịch sử thì lấy giờ đặt. */
  at: string | null;
  /** Ngày giao dự kiến, chỉ ở bước cuối khi chưa có giờ giao. */
  eta: string | null;
  /** Mốc vận chuyển, mới nhất trên cùng; chỉ có ở bước "Đang giao" (hoặc bước hiện tại khi hãng đã nhận mà đơn chưa chuyển Đang giao). */
  events: TrackEvent[];
}

export interface OrderTrackView {
  steps: TrackStep[];
  /** Chỉ số bước đang diễn ra; bằng `steps.length` khi đơn đã giao, lúc đó mọi bước đã xong. */
  current: number;
}

/** Hành trình 5 bước chuẩn; đơn đã huỷ hoặc hoàn nằm ngoài đường này nên trả null (trạng thái đã có ở đầu trang). */
export function orderTrack(o: TrackOrder, ctx: Pick<TrackCtx, 'etaLabel'> = {}): OrderTrackView | null {
  const keys = NO_PAYMENT_WAIT.has(o.paymentMethod) ? STEPS.filter((s) => s !== 'PENDING_PAYMENT') : [...STEPS];
  const statusIdx = (keys as readonly string[]).indexOf(o.status);
  if (statusIdx < 0) return null;
  // Giao xong là điểm cuối: bước "Giao thành công" đã xong chứ không còn "đang diễn ra".
  const current = o.status === 'DELIVERED' ? keys.length : statusIdx;
  const events = shippingEvents(o.shippingHistory);
  const shipIdx = keys.indexOf('SHIPPING');
  const eventsAt = statusIdx >= shipIdx ? shipIdx : statusIdx;
  const steps = keys.map<TrackStep>((key, i) => {
    const state: TrackState = i < current ? 'done' : i === current ? 'current' : 'upcoming';
    const at = i > current ? null : (o.statusTimes?.[key] ?? (i === 0 ? o.createdAt : null));
    return {
      key,
      label: STEP_LABEL[key](),
      state,
      at,
      eta: ctx.etaLabel && i === keys.length - 1 && !at ? orderCopy.etaLine(ctx.etaLabel) : null,
      events: i === eventsAt ? events : [],
    };
  });
  return { steps, current };
}

/**
 * Hành trình 5 bước chỉ đáng vẽ khi nó thêm điều mà thanh 4 bước ở trên không nói: đơn còn đang đi (bước hiện tại, mốc hãng, ngày giao dự kiến)
 * hoặc đơn đã giao mà hãng còn để lại mốc vận chuyển. Đơn giao xong và không có mốc hãng thì chỉ lặp lại thanh 4 bước, nên ẩn.
 */
export function trackAddsDetail(view: OrderTrackView): boolean {
  return view.current < view.steps.length || view.steps.some((s) => s.events.length > 0);
}

export type OrderActionKind = 'pay' | 'cancel' | 'contact' | 'review' | 'reorder' | 'return';

export interface OrderActionPlan {
  stage: OrderStage;
  /** Một nút chính của trạng thái. */
  primary: OrderActionKind | null;
  /** Nút phụ, vào menu "Thêm thao tác". */
  more: OrderActionKind[];
  /** Đơn đã giao: dòng đầu tiên còn chờ đánh giá (lối đánh giá nằm trên từng món, không phải nút của thanh). */
  reviewItemId: string | null;
}

/**
 * Nút nào hiện ở trạng thái nào. Nút chính:
 * chờ thanh toán là Thanh toán ngay; trước bàn giao vận chuyển là Huỷ đơn; đang giao là Liên hệ; đã giao, đã huỷ hoặc hoàn là Mua lại
 * (đổi/trả của đơn đã giao ở menu). Mọi nút cấm (huỷ khi hàng đã giao hãng, trả tiền khi Tubu xử lý tay, đổi/trả
 * quá hạn hoặc đã có yêu cầu chờ) không bao giờ có trong kế hoạch.
 */
export function orderActionPlan(o: TrackOrder, ctx: TrackCtx = {}): OrderActionPlan {
  const now = ctx.now ?? Date.now();
  const stage = orderStage(o, now);
  const cancel = canCancelOrder(o, ctx.userId);
  const more: OrderActionKind[] = [];
  let primary: OrderActionKind | null = null;
  let reviewItemId: string | null = null;

  switch (stage) {
    case 'PAY_WAIT':
      primary = canPayOrder(o, now, ctx.zaloCheckout) ? 'pay' : 'contact';
      if (cancel) more.push('cancel');
      if (primary !== 'contact') more.push('contact');
      break;
    case 'PAY_MANUAL':
    case 'CARRIER_BOOKED':
    case 'PAY_OVERDUE':
    case 'SHIPPING':
      primary = 'contact';
      if (cancel) more.push('cancel');
      break;
    case 'CONFIRMED':
    case 'PACKED':
      primary = cancel ? 'cancel' : 'contact';
      if (cancel) more.push('contact');
      break;
    case 'DELIVERED': {
      // "Mua lại" luôn là nút chính: đánh giá đã có lối trên từng món của đơn, nên không chiếm nút chính hay đẩy "Mua lại" vào menu.
      primary = 'reorder';
      reviewItemId = pendingReviewItem(o)?.id ?? null;
      if (!ctx.pendingReturn && ctx.returnableLeft !== false && returnWindowOpen(o, ctx.returnDays ?? 7, now)) more.push('return');
      more.push('contact');
      break;
    }
    case 'CANCELLED':
    case 'RETURNED':
      primary = 'reorder';
      more.push('contact');
      break;
    default:
      primary = 'contact';
      break;
  }
  return { stage, primary, more, reviewItemId };
}

const ACTION_LABEL: Record<OrderActionKind, () => string> = {
  pay: () => fillCopy('order.action.pay'),
  cancel: () => fillCopy('order.action.cancel'),
  contact: () => fillCopy('order.action.contact'),
  review: () => fillCopy('order.action.review'),
  reorder: () => fillCopy('order.action.reorder'),
  return: () => fillCopy('order.action.return'),
};

export function orderActionLabel(kind: OrderActionKind, opts: { returnMore?: boolean; codConfirm?: boolean } = {}): string {
  if (kind === 'pay' && opts.codConfirm) return fillCopy('order.action.payCod');
  return kind === 'return' && opts.returnMore ? fillCopy('order.action.returnMore') : ACTION_LABEL[kind]();
}
