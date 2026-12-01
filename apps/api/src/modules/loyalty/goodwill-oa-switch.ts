/**
 * Công tắc tin Zalo OA báo tặng thiện chí. Mặc định trong mã là bật; dòng nạp sẵn (`config-selection.ts`, chỉ tạo khi chưa có) cũng là `true`. Chỉ
 * đúng boolean `false` mới tắt: giá trị lạ, thiếu dịch vụ cấu hình hay đọc cấu hình lỗi đều vẫn gửi. Tắt thì tin trong app vẫn gửi. Tệp riêng,
 * không phụ thuộc gì, để luật ghi cấu hình của admin nhập được mà không kéo theo dịch vụ báo tin.
 */
export const GOODWILL_OA_ENABLED_KEY = 'loyalty.goodwill_oa_enabled';
