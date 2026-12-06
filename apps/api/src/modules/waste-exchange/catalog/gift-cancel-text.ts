/** Lý do hệ thống ghi khi quà hết hạn nhận (không do người nào gõ), an toàn để khách đọc. */
export const GIFT_EXPIRED_CANCEL_REASON = 'Quá hạn nhận';

/**
 * Chữ khách thấy ở "Đã huỷ: ..." khi nhân viên/admin huỷ tay. Lý do admin gõ tay (tên, SĐT, nghi ngờ gian lận...) chỉ nằm trong DB và
 * DTO của nhân viên, không bao giờ vào DTO khách. Chữ này PO cần duyệt.
 */
export const GIFT_CANCEL_CUSTOMER_TEXT = 'Tubu đã huỷ lượt đổi này, bạn liên hệ CSKH để biết thêm nhé';
