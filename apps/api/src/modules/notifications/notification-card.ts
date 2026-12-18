/**
 * Thẻ dữ liệu (`payload.card`) cho tin điểm và tin đơn, để app vẽ thẻ thay vì đọc số từ câu chữ (TB-53).
 * Hàm thuần: chỉ nhận chuỗi đã định dạng mà tin đã dùng (cùng giá trị với {{points}} trong thân tin), chép theo danh sách khoá cố định,
 * mỗi giá trị phải khớp một khuôn hẹp. Thẻ chỉ là tập con của `data` (đã gửi cho app cùng tin), không thêm dữ liệu nào; khoá lạ như tên, địa chỉ, email không bao giờ được chép. Không khớp thì
 * bỏ khoá đó; thiếu khoá bắt buộc thì không có thẻ (tin vẫn đi như cũ).
 */

export const NOTIFY_CARDS_ENABLED_KEY = 'notify.cards_enabled';

export type NotificationCard = {
  kind: 'points' | 'order';
  state: string;
  title: string;
  points?: string;
  days?: string;
  date?: string;
  /** Ngày dự kiến cộng điểm (lịch Việt Nam, YYYY-MM-DD), chỉ cho tin điểm đang chờ, lấy từ `hints`, không từ `data`. */
  expectedDate?: string;
  orderCode?: string;
};

type Spec = { kind: NotificationCard['kind']; state: string; title: string; fields: ReadonlyArray<'points' | 'days' | 'date' | 'order_code'>; required: ReadonlyArray<'points' | 'order_code'>; expectedDate?: true };

const POINTS_CREDITED = { kind: 'points', title: 'Điểm Xanh đã vào tài khoản', fields: ['points'], required: ['points'] } as const;
const order = (state: string, title: string): Spec => ({ kind: 'order', state, title, fields: ['order_code'], required: ['order_code'] });

const SPECS: Record<string, Spec> = {
  POINTS_EXPIRING: { kind: 'points', state: 'expiring', title: 'Điểm Xanh sắp hết hạn', fields: ['points', 'days', 'date'], required: ['points'] },
  EXTERNAL_POINTS_PENDING: { kind: 'points', state: 'pending', title: 'Điểm Xanh đang chờ cộng', fields: ['points'], required: ['points'], expectedDate: true },
  CHAT_ORDER_POINTS_LINKED: { kind: 'points', state: 'pending', title: 'Điểm Xanh đang chờ cộng', fields: ['points'], required: ['points'], expectedDate: true },
  EXTERNAL_POINTS_CREDITED: { ...POINTS_CREDITED, state: 'credited' },
  CHAT_ORDER_POINTS_CREDITED: { ...POINTS_CREDITED, state: 'credited' },
  GOODWILL_POINTS_CREDITED: { ...POINTS_CREDITED, state: 'credited' },
  RETURN_APPROVED_POINTS: { ...POINTS_CREDITED, state: 'refunded', title: 'Điểm Xanh đã hoàn lại' },
  RETURN_APPROVED_WALLET_POINTS: { ...POINTS_CREDITED, state: 'refunded', title: 'Điểm Xanh đã hoàn lại' },
  XU_CONVERTED: { ...POINTS_CREDITED, state: 'converted', title: 'Xu cũ đã đổi thành Điểm Xanh' },
  WASTE_POINTS_REVERSED: { kind: 'points', state: 'reversed', title: 'Điểm Xanh đã thu hồi', fields: ['points'], required: ['points'] },
  ORDER_CONFIRMED: order('confirmed', 'Đơn đã được xác nhận'),
  ORDER_PACKED: order('packed', 'Đơn đã đóng gói'),
  ORDER_SHIPPING: order('shipping', 'Đơn đang được giao'),
  ORDER_DELIVERED: order('delivered', 'Đơn đã giao thành công'),
  ORDER_DELIVERED_REVIEW: order('delivered', 'Đơn đã giao thành công'),
  ORDER_CANCELLED: order('cancelled', 'Đơn đã huỷ'),
  ORDER_RETURNED: order('returned', 'Đơn đã hoàn trả'),
  ORDER_AWAITING_PAYMENT: order('awaiting_payment', 'Đơn đang chờ thanh toán'),
  ORDER_PAYMENT_REMINDER: order('payment_reminder', 'Nhắc thanh toán đơn'),
  ORDER_PAYMENT_EXPIRED: order('payment_expired', 'Đơn đã huỷ vì quá hạn thanh toán'),
  ORDER_UNDERPAID: order('underpaid', 'Đơn còn thiếu tiền'),
};

export const CARD_TEMPLATE_CODES: readonly string[] = Object.keys(SPECS);

// Khuôn hẹp cho từng khoá: số điểm kiểu vi-VN (formatPoints), số ngày, ngày dd/mm/yyyy, mã đơn chữ-số.
const PATTERNS: Record<'points' | 'days' | 'date' | 'order_code', RegExp> = {
  points: /^\d{1,3}(\.\d{3})*$|^\d{1,12}$/,
  days: /^\d{1,3}$/,
  date: /^\d{1,2}\/\d{1,2}\/\d{4}$/,
  order_code: /^[A-Za-z0-9_-]{1,32}$/,
};

const VN_DAY = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });

function vnDay(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  const part = (type: string) => VN_DAY.formatToParts(d).find((p) => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function buildNotificationCard(templateCode: string, data: Record<string, string>, hints: { expectedDate?: Date | string | null } = {}): NotificationCard | null {
  const spec = Object.hasOwn(SPECS, templateCode) ? SPECS[templateCode] : undefined;
  if (!spec) return null;
  const pick = (key: 'points' | 'days' | 'date' | 'order_code'): string | undefined => {
    if (!spec.fields.includes(key)) return undefined;
    const value = data?.[key];
    return typeof value === 'string' && PATTERNS[key].test(value) ? value : undefined;
  };
  const values = { points: pick('points'), days: pick('days'), date: pick('date'), order_code: pick('order_code') };
  if (spec.required.some((key) => values[key] === undefined)) return null;
  const expectedDate = spec.expectedDate ? vnDay(hints.expectedDate) : null;
  return {
    kind: spec.kind,
    state: spec.state,
    title: spec.title,
    ...(values.points !== undefined ? { points: values.points } : {}),
    ...(values.days !== undefined ? { days: values.days } : {}),
    ...(values.date !== undefined ? { date: values.date } : {}),
    ...(expectedDate ? { expectedDate } : {}),
    ...(values.order_code !== undefined ? { orderCode: values.order_code } : {}),
  };
}

/** Cờ `notify.cards_enabled` (mặc định TẮT): không có config hoặc đọc lỗi là tắt, không bao giờ ném. */
export async function loadCardsEnabled(config?: { get<T>(key: string, fallback?: T): Promise<T> } | null): Promise<boolean> {
  if (!config) return false;
  try {
    return (await config.get<unknown>(NOTIFY_CARDS_ENABLED_KEY, false)) === true;
  } catch {
    return false;
  }
}
