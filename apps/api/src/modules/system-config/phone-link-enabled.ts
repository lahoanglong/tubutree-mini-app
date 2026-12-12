/**
 * Cờ "Gắn số điện thoại bằng mã" cho khách đăng nhập web bằng Email, Google hay Zalo (tubu-r60). Mặc định trong mã là tắt và không có dòng DB.
 * Bật thì trang Hồ sơ và Kho quà hiện ô gắn số, và `/auth/phone-link/*` nhận yêu cầu; tắt thì hai route trả 404 và ô ẩn. Chỉ boolean true mới bật.
 * Mã đi qua kênh PHONE_OTP_CHANNEL: kênh chưa sẵn sàng (thiếu biến MSS, chưa có mẫu ZNS) thì cờ bật cũng như tắt. Không phụ thuộc PHONE_OTP_ENABLED
 * (cờ đăng nhập bằng SĐT): tắt đăng nhập bằng SĐT vẫn gắn số được.
 */
export const PHONE_LINK_ENABLED_KEY = 'auth.phone_link_enabled';
