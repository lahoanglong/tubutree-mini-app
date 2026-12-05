/**
 * Mốc thời gian theo lịch giờ Việt Nam (UTC+7, không có DST), tính thuần bằng số học UTC nên KHÔNG
 * phụ thuộc biến TZ của host/container. Dùng thay cho `setHours(0,0,0,0)` / `getMonth()` / `getDate()`
 * trên Date local — những hàm đó cho ra mốc lệch 7 tiếng khi process chạy UTC.
 */
export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Thành phần lịch (năm, tháng 1-12, ngày) của thời điểm `d` theo giờ VN. */
export function vnDateParts(d: Date = new Date()): { year: number; month: number; day: number } {
  const vn = new Date(d.getTime() + VN_OFFSET_MS);
  return { year: vn.getUTCFullYear(), month: vn.getUTCMonth() + 1, day: vn.getUTCDate() };
}

/** 00:00 giờ VN của ngày chứa `d` (trả về thời điểm UTC tương ứng). */
export function startOfVnDay(d: Date = new Date()): Date {
  const { year, month, day } = vnDateParts(d);
  return new Date(Date.UTC(year, month - 1, day) - VN_OFFSET_MS);
}

/** 23:59:59.999 giờ VN của ngày chứa `d`: mốc "hết ngày" mà `formatVnDate` vẫn in đúng ngày đó. */
export function endOfVnDay(d: Date = new Date()): Date {
  const { year, month, day } = vnDateParts(d);
  return new Date(Date.UTC(year, month - 1, day + 1) - VN_OFFSET_MS - 1);
}

/**
 * Hạn "hết ngày" của ngày VN thứ `days` kể từ ngày VN chứa `from`: dùng được tới 23:59:59 ngày đó, từ 00:00:00 ngày kế là hết.
 * Ngày in trong tin cho khách (`formatVnDate`) là chính ngày này.
 */
export function endOfVnDayAfterDays(from: Date, days: number): Date {
  const { year, month, day } = vnDateParts(from);
  return new Date(Date.UTC(year, month - 1, day + days + 1) - VN_OFFSET_MS - 1);
}

/** Như `endOfVnDayAfterDays` nhưng cộng `months` tháng lịch (tràn ngày cuối tháng theo `setMonth`, như công thức cũ). */
export function endOfVnDayAfterMonths(from: Date, months: number): Date {
  const shifted = new Date(from.getTime() + VN_OFFSET_MS);
  shifted.setUTCMonth(shifted.getUTCMonth() + months);
  return endOfVnDay(new Date(shifted.getTime() - VN_OFFSET_MS));
}

/** 00:00 giờ VN ngày 1 của tháng chứa `d`. */
export function startOfVnMonth(d: Date = new Date()): Date {
  const { year, month } = vnDateParts(d);
  return new Date(Date.UTC(year, month - 1, 1) - VN_OFFSET_MS);
}

/** 00:00 giờ VN ngày 1 của tháng KẾ TIẾP tháng chứa `d`: cận trên (loại trừ) của cửa sổ tháng. */
export function startOfNextVnMonth(d: Date = new Date()): Date {
  const { year, month } = vnDateParts(d);
  return new Date(Date.UTC(year, month, 1) - VN_OFFSET_MS);
}

/** 'YYYY-MM-DD' theo giờ VN. */
export function vnDateKey(d: Date = new Date()): string {
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** 'YYYY-MM' theo giờ VN. */
export function vnMonthKey(d: Date = new Date()): string {
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 7);
}

/**
 * Ngày hiển thị cho khách ('01/12/2026') theo giờ VN, luôn đủ hai chữ số như `formatVnDateTime`:
 * `toLocaleDateString('vi-VN')` bỏ số 0 đầu ('1/12/2026') và trần thì dùng TZ host.
 */
export function formatVnDate(d: Date): string {
  const vn = new Date(d.getTime() + VN_OFFSET_MS);
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${p2(vn.getUTCDate())}/${p2(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()}`;
}

/** Mốc giờ hiển thị cho khách ('00:05 14/10/2026') theo giờ VN — dùng cho hạn thanh toán. */
export function formatVnDateTime(d: Date): string {
  const vn = new Date(d.getTime() + VN_OFFSET_MS);
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${p2(vn.getUTCHours())}:${p2(vn.getUTCMinutes())} ${p2(vn.getUTCDate())}/${p2(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()}`;
}

/** 00:00 giờ VN thứ Hai của tuần (thứ Hai đến Chủ nhật) chứa `d`. */
export function startOfVnWeek(d: Date = new Date()): Date {
  const dayStart = startOfVnDay(d);
  const dow = new Date(dayStart.getTime() + VN_OFFSET_MS).getUTCDay(); // 0 = Chủ nhật
  return new Date(dayStart.getTime() - ((dow + 6) % 7) * 86_400_000);
}

/** 00:00 giờ VN thứ Hai của tuần KẾ TIẾP: cận trên (loại trừ) của cửa sổ tuần. */
export function startOfNextVnWeek(d: Date = new Date()): Date {
  return new Date(startOfVnWeek(d).getTime() + 7 * 86_400_000);
}

/** Số ngày lịch VN từ `from` tới `to` (cùng ngày = 0). */
export function vnDaysBetween(from: Date, to: Date): number {
  return Math.max(0, Math.round((Date.parse(vnDateKey(to)) - Date.parse(vnDateKey(from))) / 86_400_000));
}
