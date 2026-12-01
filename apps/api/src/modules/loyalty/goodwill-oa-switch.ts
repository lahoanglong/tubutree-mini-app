/**
 * Công tắc tin Zalo OA báo tặng thiện chí (w81-06). Mặc định trong mã là bật (hành vi từ w76-03) và không có dòng DB. Chỉ đúng boolean `false` mới
 * tắt: giá trị lạ, thiếu dịch vụ cấu hình hay đọc cấu hình lỗi đều giữ hành vi cũ. Tắt thì tin trong app vẫn gửi. Tệp riêng, không phụ thuộc gì,
 * để luật ghi cấu hình của admin nhập được mà không kéo theo dịch vụ báo tin.
 */
export const GOODWILL_OA_ENABLED_KEY = 'loyalty.goodwill_oa_enabled';
