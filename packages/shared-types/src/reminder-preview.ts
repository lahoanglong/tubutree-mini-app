/**
 * Xem trước tin nhắc khách quay lại cho trang quản trị `/admin/xem-truoc-tin-nhac` (`GET /admin/notifications/reminder-previews`). Chỉ có kiểu:
 * gói này nằm trọn trong chunk khởi động của web. Chỉ số đếm khách, không tên, số điện thoại hay id khách.
 */
export type ReminderPreviewKey = 'cart' | 'reorder_cycle' | 'refill_21d' | 'refill_smart' | 'refill_zalo' | 'viewed_price';

/**
 * QUIET_HOURS ngoài giờ gửi, dời tới giờ mở; CAP đủ trần tin hoặc vừa nhận tin cùng loại; ALREADY_REMINDED đã được nhắc cho lần này;
 * OPTED_OUT tắt tin khuyến mãi, từ chối Zalo, bị khoá hay chờ xoá tài khoản; NO_CONSENT chưa có mốc đồng ý; UNVERIFIED_PHONE số chưa xác minh.
 */
export type ReminderExcludeReason =
  | 'QUIET_HOURS'
  | 'CAP'
  | 'ALREADY_REMINDED'
  | 'OPTED_OUT'
  | 'NO_CONSENT'
  | 'NO_PHONE'
  | 'UNVERIFIED_PHONE'
  | 'BOUGHT_AGAIN'
  | 'OTHER';

export interface ReminderPreviewItem {
  key: ReminderPreviewKey;
  name: string;
  /** Mọi cờ phải bật thì tin mới gửi; cờ chính đứng đầu. */
  flags: { key: string; on: boolean }[];
  /** Đang gửi thật: mọi cờ đều bật. */
  on: boolean;
  channel: string;
  conditions: string[];
  /** Thân tin dựng bằng mẫu đang lưu và dữ liệu ví dụ; null khi chữ do bên khác soạn (xem `sampleNote`). */
  sampleText: string | null;
  /** Điều chủ cần biết trước khi bật cờ; có thể đi kèm `sampleText`. */
  sampleNote: string | null;
}

export interface ReminderPreviewTally {
  /** Số khách sẽ nhận tin (mỗi khách tính một lần). */
  eligible: number;
  excluded: { reason: ReminderExcludeReason; count: number }[];
}

export interface ReminderPreviewCounts {
  key: ReminderPreviewKey;
  /** ISO, lúc đếm. API giữ kết quả 10 phút. */
  countedAt: string;
  /** Nếu dịch vụ chạy ngay lúc đếm. */
  today: ReminderPreviewTally;
  /** Khách khác nhau đủ điều kiện hoặc đã nhận chính mẫu tin này trong 7 ngày gần nhất (gồm hôm nay), ước tính theo dữ liệu hiện có. */
  last7Days: ReminderPreviewTally;
  /** Phần đi thêm qua ZNS hôm nay; null khi loại tin này đang không gửi ZNS. `delayed`: đang giờ nghỉ, tin dời tới hết giờ nghỉ. */
  zns: (ReminderPreviewTally & { delayed: boolean }) | null;
  /** Phần `today` chưa đếm hết (chạm trần đọc hay hết giờ) nên số thật có thể lớn hơn; `last7Truncated` cho phần 7 ngày. */
  truncated: boolean;
  last7Truncated: boolean;
  /** Lý do tin không thể gửi dù bật cờ (cấu hình sai, MSS chưa nối); null khi không có. */
  problem: string | null;
}
