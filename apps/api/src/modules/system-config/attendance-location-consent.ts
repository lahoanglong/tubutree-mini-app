/**
 * Cờ "phải đồng ý định vị trước khi chấm công" (TB-24). Mặc định tắt và không có dòng DB: tắt thì checkin chạy như cũ, không đọc bảng đồng ý.
 * Bật (đúng boolean true) thì POST /staff/attendance/checkin trả 403 `staff_consent_required` cho tới khi nhân viên đồng ý đúng phiên bản chữ hiện hành.
 */
export const ATTENDANCE_LOCATION_CONSENT_KEY = 'attendance.location_consent_required';
