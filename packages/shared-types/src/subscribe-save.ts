/**
 * Gói định kỳ của gian hàng đối tác (Giỏ Thực Phẩm Tươi, Hoa Tươi Định Kỳ), chủ chốt 18/12 (OWNER-DECISIONS mục 1, U3):
 * đơn đầu tính nguyên giá và tặng Điểm Xanh theo nhịp giao; từ đơn thứ hai mới giảm thẳng theo % gian hàng.
 * Một nguồn cho máy chủ (ghi `pointsEarned` của đơn đầu) và hai app (chữ trên phiếu đăng ký, thẻ gói).
 */

/** % Điểm Xanh tặng ở đơn đầu: giao mỗi tháng (4 tuần) 8%, nhịp ngắn hơn 5%. */
export function programWelcomePointsPct(intervalWeeks: number): number {
  return intervalWeeks >= 4 ? 0.08 : 0.05;
}

/** % giảm từ đơn thứ hai chủ đặt được cho gian hàng đối tác: 3% đến 5%. */
export const PROGRAM_PCT_MIN = 0.03;
export const PROGRAM_PCT_MAX = 0.05;
