/**
 * Ước lượng chu kỳ dùng hết của một chai/can nước rửa (cờ `retention.smart_reorder_cycle_enabled`). Hàm thuần: file không nhập service nào để
 * job nhắc, admin-config-rules và spec dùng chung.
 *
 * Hai mốc đã chốt: chai 500ml ~ 21 ngày, can 3,8L ~ 45 ngày. Lượng ở giữa nội suy tuyến tính theo dung tích (dùng hết nhanh hơn tỉ lệ thuận
 * vì can lớn đổ ra chai nhỏ dùng dần), dưới 500ml giữ 21 ngày thấp nhất, trên 3,8L chạm trần 60 ngày.
 */
import { measureOf } from '../catalog/product-compare.unit';

export const SMART_REORDER_CYCLE_ENABLED_KEY = 'retention.smart_reorder_cycle_enabled';

export const CYCLE_SMALL_ML = 500;
export const CYCLE_SMALL_DAYS = 21;
export const CYCLE_LARGE_ML = 3800;
export const CYCLE_LARGE_DAYS = 45;
/** Chu kỳ ngoài khoảng này không có nghĩa: dưới 14 ngày là nhắc dồn, trên 60 ngày khách đã quên mất chai. */
export const CYCLE_MIN_DAYS = 14;
export const CYCLE_MAX_DAYS = 60;
/** Dung tích không đọc được từ tên: dùng mốc 21 ngày như trước khi có cờ. */
export const CYCLE_FALLBACK_DAYS = 21;
/** Số ngày sau hạn dự kiến còn được nhắc; quá thì thôi (cron lỡ vài ngày vẫn bù được, đơn cũ không bị nhắc lại). */
export const CYCLE_GRACE_DAYS = 7;

const DAY_MS = 864e5;

/** Dung tích lít/ml của chai trong tên biến thể hay sản phẩm, quy về ml; chỉ chất lỏng. */
export function volumeMlOf(variationName: string, productName: string): number | null {
  const m = measureOf(variationName ?? '', productName ?? '');
  return m && m.unit === 'ml' && m.qty > 0 ? m.qty : null;
}

/**
 * Số ngày một đơn vị dùng hết theo dung tích (làm tròn ngày). Mỗi đơn vị thêm kéo dài chu kỳ thêm một nửa chu kỳ đơn vị đầu: mua hai chai không
 * dùng hết sau 42 ngày vì thường dùng chai này xong mới tới chai kia, nhưng cũng không nhanh gấp đôi.
 */
export function estimateCycleDays(input: { volumeMl: number | null; quantity?: number }): number {
  const ml = input.volumeMl;
  if (ml === null || !Number.isFinite(ml) || ml <= 0) return CYCLE_FALLBACK_DAYS;
  const t = Math.min(1, Math.max(0, (ml - CYCLE_SMALL_ML) / (CYCLE_LARGE_ML - CYCLE_SMALL_ML)));
  const base = CYCLE_SMALL_DAYS + t * (CYCLE_LARGE_DAYS - CYCLE_SMALL_DAYS);
  const qty = Number.isFinite(input.quantity) && (input.quantity ?? 1) >= 1 ? Math.floor(input.quantity!) : 1;
  const days = Math.round(ml > CYCLE_LARGE_ML ? base + (ml - CYCLE_LARGE_ML) / 1000 : base);
  const total = days + (qty - 1) * Math.round(days / 2);
  return Math.min(CYCLE_MAX_DAYS, Math.max(CYCLE_MIN_DAYS, total));
}

export interface CycleWindow {
  /** Ngày dự kiến hết hàng. */
  dueAt: Date;
  /** Hết ngày này thì thôi không nhắc nữa. */
  lapsesAt: Date;
}

export function cycleWindow(deliveredAt: Date, cycleDays: number): CycleWindow {
  const dueAt = new Date(deliveredAt.getTime() + cycleDays * DAY_MS);
  return { dueAt, lapsesAt: new Date(dueAt.getTime() + CYCLE_GRACE_DAYS * DAY_MS) };
}

export type CycleState = 'NOT_YET' | 'DUE' | 'LAPSED';

export function cycleState(deliveredAt: Date, cycleDays: number, now: Date): CycleState {
  const w = cycleWindow(deliveredAt, cycleDays);
  if (now.getTime() < w.dueAt.getTime()) return 'NOT_YET';
  return now.getTime() > w.lapsesAt.getTime() ? 'LAPSED' : 'DUE';
}

/** Khoảng giao của một đơn nhiều dòng: dòng dùng hết SỚM nhất quyết định lúc nhắc (khách hết chai đó trước). */
export function earliestCycleDays(lines: readonly { volumeMl: number | null; quantity: number }[]): number {
  if (lines.length === 0) return CYCLE_FALLBACK_DAYS;
  return Math.min(...lines.map((l) => estimateCycleDays(l)));
}

/** Cửa sổ thô cho truy vấn: đơn giao trong khoảng [oldest, dueBefore] mới có khả năng tới hạn (mỗi dòng lọc lại bằng `cycleState`). */
export function cycleQueryWindow(now: Date): { dueBefore: Date; oldest: Date } {
  const t = now.getTime();
  return { dueBefore: new Date(t - CYCLE_MIN_DAYS * DAY_MS), oldest: new Date(t - (CYCLE_MAX_DAYS + CYCLE_GRACE_DAYS) * DAY_MS) };
}
