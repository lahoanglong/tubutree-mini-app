/**
 * Hợp đồng màn "Giữ chân khách" ở trang Tổng quan chỉ số của admin. Chỉ kiểu; logic ở apps/api.
 *
 * - `GET /admin/customer-retention?days=7|30|90` → `CustomerRetentionDto` (ADMIN; chỉ đọc, chỉ số đếm và mã voucher, không SĐT, tên hay id khách)
 */

export const RETENTION_WINDOW_DAYS = [7, 30, 90] as const;
export type RetentionWindowDays = (typeof RETENTION_WINDOW_DAYS)[number];
export const RETENTION_DEFAULT_DAYS: RetentionWindowDays = 30;

/** Số đơn đọc tối đa mỗi lần xem; quá ngưỡng thì `truncated` và các tỷ lệ chỉ tính trên phần đã đọc. */
export const RETENTION_ORDER_SCAN_MAX = 20000;

export interface RetentionOrderStats {
  /** Đơn không huỷ tạo trong khung ngày. */
  orders: number;
  customers: number;
  /** Khách đã có đơn không huỷ TRƯỚC khung ngày (khách cũ, nhóm được hưởng giá thành viên). */
  returningCustomers: number;
  returningOrders: number;
  /** Đơn của khách cũ có mã giảm (`couponDiscount` > 0). */
  returningOrdersWithVoucher: number;
  newOrders: number;
  newOrdersWithVoucher: number;
  /** Tổng tiền mã giảm đã cho ở các đơn trên (đ). */
  couponDiscountTotal: number;
  /** Đọc quá `RETENTION_ORDER_SCAN_MAX` đơn: các số trên chỉ là phần đã đọc. */
  truncated: boolean;
}

export interface RetentionMemberPricing {
  /** Cờ `pricing.member_price_enabled`. */
  enabled: boolean;
  /** Giỏ đang giữ mã do móc giá thành viên tự áp (MEMBER_AUTO), tại thời điểm xem. */
  cartsWithAutoCoupon: number;
}

export interface RetentionRefill {
  /** Tin nhắc đặt lại gói Refill trong khung ngày. */
  remindersSent: number;
  /** Trong số đó khách đã đặt lại gói (outcome REORDERED). */
  remindersReordered: number;
  /** Yêu cầu Đổi rác lấy quà hoàn tất trong khung ngày. */
  wasteCompleted: number;
  wasteCompletedCustomers: number;
  /** Điểm Xanh đã thưởng ở các yêu cầu hoàn tất. */
  pointsAwarded: number;
}

export interface RetentionVoucherRow {
  code: string;
  title: string | null;
  /** Lượt dùng trong khung ngày. */
  uses: number;
}

export interface CustomerRetentionDto {
  generatedAt: string;
  days: RetentionWindowDays;
  orders: RetentionOrderStats;
  memberPricing: RetentionMemberPricing;
  refill: RetentionRefill;
  /** Tối đa 5 mã dùng nhiều nhất. */
  topVouchers: RetentionVoucherRow[];
}
