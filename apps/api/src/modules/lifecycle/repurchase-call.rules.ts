import { volumeMlOf } from '../notifications/refill-cycle';
import { classifyReorderItem, REORDER_CYCLE_CAP_DAYS, reorderCycleDays, reorderCycleTiming, type ReorderCycleConfig } from './reorder-cycle.rules';

const DAY_MS = 864e5;

/** Khách ở lại danh sách thêm ngần này ngày sau ngày dự kiến dùng hết: gọi tay trễ vài tuần vẫn có ích, khác tin nhắc tự động chỉ bù vài ngày. */
export const CALL_KEEP_DAYS = 30;

export interface CallLine {
  productName: string;
  variationName: string | null;
  storefrontId: string | null;
  quantity: number;
  deliveredAt: Date;
}

/** Ngày dự kiến dùng hết khi món đang trong khoảng nên gọi (từ mốc nhắc của chu kỳ tới CALL_KEEP_DAYS sau khi hết); ngoài khoảng thì null. */
export function callRunsOutAt(line: CallLine, cfg: ReorderCycleConfig, foodStorefrontId: string | null, now: Date): Date | null {
  const kind = classifyReorderItem(line, foodStorefrontId);
  const days = reorderCycleDays(kind, cfg, { volumeMl: volumeMlOf(line.variationName ?? '', line.productName), quantity: line.quantity });
  if (now.getTime() < reorderCycleTiming(line.deliveredAt, days, cfg.ratio).remindAt.getTime()) return null;
  const runsOutAt = new Date(line.deliveredAt.getTime() + days * DAY_MS);
  return now.getTime() > runsOutAt.getTime() + CALL_KEEP_DAYS * DAY_MS ? null : runsOutAt;
}

/** Cửa sổ thô của ngày giao cho truy vấn; từng dòng lọc lại bằng callRunsOutAt. */
export function callWindow(now: Date, cfg: ReorderCycleConfig): { from: Date; to: Date } {
  const days = [cfg.foodDays, cfg.dishDays, cfg.laundryDays, cfg.defaultDays];
  return {
    from: new Date(now.getTime() - (Math.max(REORDER_CYCLE_CAP_DAYS, ...days) + CALL_KEEP_DAYS) * DAY_MS),
    to: new Date(now.getTime() - Math.min(...days) * cfg.ratio * DAY_MS),
  };
}

export interface CallCandidate {
  orderId: string;
  checkoutGroup: string | null;
  createdAt: Date;
  userId: string;
  phone: string;
}

export interface CallOrderRef {
  orderId: string;
  checkoutGroup: string | null;
  createdAt: Date;
  /** null khi người đứng đơn không phải người mua (đơn CTV lên hộ): chỉ so theo SĐT. */
  userId: string | null;
  phones: readonly string[];
}

/** Khách đã đặt đơn khác sau đơn này: cùng tài khoản hoặc cùng SĐT. Đơn tách từ cùng một lần đặt không phải mua lại. */
export function boughtAgain(c: CallCandidate, orders: readonly CallOrderRef[]): boolean {
  return orders.some(
    (o) =>
      o.orderId !== c.orderId &&
      o.createdAt.getTime() > c.createdAt.getTime() &&
      (c.checkoutGroup === null || o.checkoutGroup !== c.checkoutGroup) &&
      (o.userId === c.userId || o.phones.includes(c.phone)),
  );
}
