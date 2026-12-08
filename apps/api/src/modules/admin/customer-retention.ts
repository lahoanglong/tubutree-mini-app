import {
  RETENTION_DEFAULT_DAYS,
  RETENTION_WINDOW_DAYS,
  type RetentionOrderStats,
  type RetentionWindowDays,
} from '@tubutree/shared-types';

/** `?days=` hợp lệ là đúng 7, 30 hoặc 90; thiếu hoặc rỗng là mặc định. Số lạ trả null để controller báo 400 thay vì lặng lẽ đổi sang khung khác. */
export function parseRetentionDays(raw: unknown): RetentionWindowDays | null {
  if (raw === undefined || raw === null || raw === '') return RETENTION_DEFAULT_DAYS;
  const hit = RETENTION_WINDOW_DAYS.find((d) => String(d) === raw);
  return hit ?? null;
}

export interface WindowOrder {
  userId: string;
  couponDiscount: number;
}

/** Gom đơn trong khung ngày thành số đếm; `returning` là tập khách đã có đơn không huỷ trước khung ngày. */
export function summarizeOrders(rows: readonly WindowOrder[], returning: ReadonlySet<string>, truncated: boolean): RetentionOrderStats {
  const customers = new Set<string>();
  const returningSeen = new Set<string>();
  const out: RetentionOrderStats = {
    orders: rows.length,
    customers: 0,
    returningCustomers: 0,
    returningOrders: 0,
    returningOrdersWithVoucher: 0,
    newOrders: 0,
    newOrdersWithVoucher: 0,
    couponDiscountTotal: 0,
    truncated,
  };
  for (const r of rows) {
    customers.add(r.userId);
    const discount = Number.isFinite(r.couponDiscount) && r.couponDiscount > 0 ? r.couponDiscount : 0;
    out.couponDiscountTotal += discount;
    if (returning.has(r.userId)) {
      returningSeen.add(r.userId);
      out.returningOrders += 1;
      if (discount > 0) out.returningOrdersWithVoucher += 1;
    } else {
      out.newOrders += 1;
      if (discount > 0) out.newOrdersWithVoucher += 1;
    }
  }
  out.customers = customers.size;
  out.returningCustomers = returningSeen.size;
  return out;
}
