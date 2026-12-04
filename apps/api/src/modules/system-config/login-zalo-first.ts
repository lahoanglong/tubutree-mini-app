/**
 * Cờ "Zalo đứng đầu" ở trang /dang-nhap (tubu-w299). Mặc định trong mã là tắt và không có dòng DB: Zalo chưa duyệt đăng nhập web (-14029),
 * nên Email vẫn là nút chính. Bật (đúng boolean true) thì web xếp Zalo (nút chính) > Google > liên kết "Dùng email", nhưng chỉ khi Zalo đang
 * sẵn sàng; Zalo chưa sẵn sàng thì web giữ thứ tự cũ dù cờ bật. Admin bật ở thẻ Bật/tắt tính năng sau khi Zalo duyệt.
 */
export const LOGIN_ZALO_FIRST_KEY = 'auth.login_zalo_first';
