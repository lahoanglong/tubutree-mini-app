import { formatDate, formatNumber } from './format';

import { expiringPointsNote as coreExpiringPointsNote } from '@tubutree/app-core/points-lots';

export { convertedPointsNote, marketplaceExcludedNote, marketplacePointsNote, pointsSummary } from '@tubutree/app-core/points-lots';

/**
 * "70 Điểm Xanh sẽ hết hạn ngày 20/10/2026": lô điểm thường hết hạn gần nhất để khách dùng trước. Trong 30 ngày
 * tới thêm "(còn N ngày)" và `urgent` để trang tô màu cảnh báo. Thiếu dữ liệu/ngày hỏng/0 điểm → null.
 */
export function expiringPointsNote(
  expiring: { amount: number; expiresAt: string } | null | undefined,
  now: Date = new Date(),
): { text: string; urgent: boolean } | null {
  return coreExpiringPointsNote(expiring, { count: formatNumber, date: formatDate }, now);
}

/** Chính sách hạn điểm thường theo cấu hình; API cũ chưa trả số tháng → null (không tự bịa con số). */
export function pointExpiryPolicyNote(months: number | null | undefined): string | null {
  const n = Number(months ?? 0);
  return Number.isFinite(n) && n >= 1 ? `Điểm Xanh thường có hạn ${Math.floor(n)} tháng kể từ ngày nhận, điểm cũ được dùng trước.` : null;
}
