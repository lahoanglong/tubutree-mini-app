import type { LoyaltyOverview } from './api/loyalty';
import { moneyShort } from './home-layout';

type OverviewNext = Pick<LoyaltyOverview, 'nextTier'>;

/** Quyền lợi của một hạng (cột `perks` là JSON): chỉ lấy chuỗi không rỗng, dữ liệu lạ thì không có dòng nào. */
export function tierPerksOf(perks: unknown): string[] {
  if (!Array.isArray(perks)) return [];
  return perks.filter((p): p is string => typeof p === 'string').map((p) => p.trim()).filter(Boolean);
}

/**
 * Dòng tiến độ ở trang tài khoản: theo tiền mua 12 tháng khi hạng kế có mốc chi tiêu (số của máy chủ, cùng số xét hạng), theo điểm xét hạng khi không.
 * null khi đã ở hạng cao nhất hoặc chưa có số liệu.
 */
export function tierAccountLine(overview: OverviewNext | null | undefined): string | null {
  const next = overview?.nextTier;
  if (!next) return null;
  if (next.spendingToGo != null) return `Còn ${moneyShort(next.spendingToGo)} mua hàng để lên hạng ${next.name}`;
  return `Còn ${next.pointsToGo.toLocaleString('vi-VN')} điểm tích từ mua hàng để lên hạng ${next.name}`;
}

/**
 * Dòng ở màn đặt đơn thành công: đơn này vào tiền mua xét hạng khi GIAO XONG (hạng chỉ tính đơn đã giao, trừ phần hoàn), nên nói "giao xong".
 * Chỉ ước khi chắc: hạng kế xét theo tiền, tổng đơn dương và không trả bằng XU (đơn XU không tính hạng). Đơn của đại lý/CTV lên hộ không vào màn này.
 * Đủ lấp phần còn thiếu thì nói sẽ lên hạng, không in số 0đ hay số âm.
 */
export function tierAfterOrderLine(overview: OverviewNext | null | undefined, orderTotal: number, paymentMethod: string | null | undefined): string | null {
  const next = overview?.nextTier;
  if (!next || next.spendingToGo == null) return null;
  if (!Number.isFinite(orderTotal) || orderTotal <= 0 || paymentMethod === 'XU') return null;
  const left = next.spendingToGo - orderTotal;
  if (left <= 0) return `Giao xong đơn này, bạn lên hạng ${next.name}`;
  return `Giao xong đơn này, bạn còn ${moneyShort(left)} mua hàng để lên hạng ${next.name}`;
}
