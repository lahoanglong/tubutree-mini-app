/**
 * Thẻ dữ liệu `payload.card` của tin điểm và tin đơn (TB-53 sinh ở API, TB-54 vẽ ở web và Mini App).
 * Hàm thuần: nhận giá trị chưa tin cậy, kiểm từng khoá theo khuôn hẹp, trả dòng để vẽ hoặc null (khi đó giao diện vẽ dòng tin như cũ).
 * Chỉ đọc khoá cố định, không bao giờ vẽ chuỗi ngoài khuôn; không có ảnh, không có request.
 */

export type NotificationCard = {
  kind: 'points' | 'order';
  state: string;
  title: string;
  points?: string;
  days?: string;
  date?: string;
  expectedDate?: string;
  orderCode?: string;
};

export type NotificationCardLines = {
  kind: NotificationCard['kind'];
  state: string;
  title: string;
  /** Con số lớn của thẻ: "1.200 điểm" hoặc "Đơn TT1234". */
  figure: string;
  detail: string | null;
};

const POINTS = /^\d{1,3}(\.\d{3})*$|^\d{1,12}$/;
const DAYS = /^\d{1,3}$/;
const DATE = /^\d{1,2}\/\d{1,2}\/\d{4}$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ORDER_CODE = /^[A-Za-z0-9_-]{1,32}$/;

const str = (v: unknown, re?: RegExp): string | undefined => (typeof v === 'string' && v.length > 0 && v.length <= 80 && (!re || re.test(v)) ? v : undefined);

function pendingDetail(c: Record<string, unknown>): string | null {
  const days = str(c.days, DAYS);
  const date = str(c.date, DATE);
  const expected = str(c.expectedDate, ISO_DATE)?.match(ISO_DATE);
  // `days` là cửa sổ nhắc (không phải số ngày còn lại) và `date` là mốc hết hạn SỚM NHẤT của một lô điểm, không phải của toàn bộ điểm.
  if (days && date) return `Trong ${days} ngày tới, sớm nhất hết hạn ${date}`;
  if (days) return `Trong ${days} ngày tới`;
  if (date) return `Sớm nhất hết hạn ${date}`;
  if (expected) return `Dự kiến cộng ngày ${expected[3]}/${expected[2]}/${expected[1]}`;
  return null;
}

export function notificationCardView(raw: unknown): NotificationCardLines | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const c = raw as Record<string, unknown>;
  const kind = c.kind;
  const state = str(c.state);
  const title = str(c.title);
  if ((kind !== 'points' && kind !== 'order') || !state || !title) return null;
  if (kind === 'points') {
    const points = str(c.points, POINTS);
    if (!points) return null;
    return { kind, state, title, figure: `${points} điểm`, detail: pendingDetail(c) };
  }
  const code = str(c.orderCode, ORDER_CODE);
  if (!code) return null;
  return { kind, state, title, figure: `Đơn ${code}`, detail: null };
}
