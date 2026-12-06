/**
 * Chữ khách đọc ở lý do thu hồi điểm: dùng cho tin "Lý do: ..." (WASTE_POINTS_REVERSED) và cho `reversalReason` trong DTO chi tiết yêu cầu
 * của khách. Lý do admin gõ tay (tên, SĐT, nghi ngờ gian lận) chỉ nằm trong DB, sổ kiểm toán và DTO admin.
 * CHỮ ĐỀ XUẤT, CHƯA DUYỆT: chủ chọn chữ rồi đổi một chỗ này. Ghép sau "Lý do: " và trước dấu chấm của mẫu tin.
 */
export const WASTE_REVERSED_CUSTOMER_REASON = 'Tubu kiểm tra lại và điều chỉnh điểm cho đúng số lượng thực nhận, bạn cần biết thêm thì liên hệ CSKH';
