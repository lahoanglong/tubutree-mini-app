/**
 * Cờ hiện nút Vào ca/Ra ca trên web (TB-87). Chỉ có nghĩa khi máy chủ đang nhận toạ độ thô, tức là kiểm IP văn phòng bật và có IP
 * (`rawCoordsAllowed`): cờ không nới điều kiện IP nào. Tắt/thiếu/không phải boolean `true`: web giữ chữ cũ, chỉ xem trạng thái.
 */
export const ATTENDANCE_WEB_CHECKIN_KEY = 'attendance.web_checkin_enabled';
