import type { DailyMissionsResponse } from '@tubutree/shared-types';

// Chấm của thanh tab chạy lúc mở app; `view.ts` (thẻ nhiệm vụ, huy hiệu) chỉ màn Vườn Xanh/Cá nhân cần nên ở gói lười của Mini.

/**
 * Chấm ở tab Vườn Xanh: hôm nay chưa làm Đố Xanh (khi Đố Xanh đang bật, máy chủ tính sẵn `quizPending`) hoặc chưa điểm danh. Chỉ khi
 * nhiệm vụ hằng ngày bật; dữ liệu chưa về thì không chấm (không nháy lên rồi tắt).
 */
export function gardenDotOn(daily: DailyMissionsResponse | undefined, checkIn: { checkedInToday: boolean } | null | undefined): boolean {
  if (!daily?.enabled) return false;
  return daily.quizPending || checkIn?.checkedInToday === false;
}

/** Nhiệm vụ hằng ngày bật thì lý do "chưa điểm danh" chuyển sang chấm Vườn Xanh, tab Ưu đãi chỉ còn lý do mã sắp hết hạn. */
export const checkInDotMovesToGarden = (daily: DailyMissionsResponse | undefined): boolean => daily?.enabled === true;

/** Chấm ở tab Cá nhân: có thông báo chưa đọc. Tab đã mang số đơn đang xử lý thì số thắng, không vẽ cả hai. */
export function profileDotOn(daily: DailyMissionsResponse | undefined, unread: number | undefined, activeOrders: number): boolean {
  return daily?.enabled === true && (unread ?? 0) > 0 && activeOrders <= 0;
}
