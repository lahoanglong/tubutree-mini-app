/** Lý do hệ thống ghi khi quà hết hạn nhận (không do người nào gõ), an toàn để khách đọc. */
export const GIFT_EXPIRED_CANCEL_REASON = 'Quá hạn nhận';

/**
 * Chữ khách thấy ở "Đã huỷ: ..." khi nhân viên/admin huỷ tay. Lý do admin gõ tay (tên, SĐT, nghi ngờ gian lận...) chỉ nằm trong DB và
 * DTO của nhân viên, không bao giờ vào DTO khách. Chữ này PO cần duyệt.
 */
export const GIFT_CANCEL_CUSTOMER_TEXT = 'Tubu đã huỷ lượt đổi này, bạn liên hệ CSKH để biết thêm nhé';

/**
 * Lý do huỷ cho người KHÔNG phải nhân viên Tubu (khách, nhân viên điểm đối tác nơi khách đứng xem màn hình): lý do admin gõ tay
 * không ra khỏi DB. Chỉ lý do hệ thống cố định (hết hạn nhận, không có người huỷ) giữ nguyên; huỷ tay thì chữ dựng sẵn.
 */
export function customerGiftCancelReason(r: { cancelReason: string | null; cancelledByUserId: string | null }): string | null {
  if (r.cancelReason === null) return null;
  if (r.cancelledByUserId === null && r.cancelReason === GIFT_EXPIRED_CANCEL_REASON) return GIFT_EXPIRED_CANCEL_REASON;
  return GIFT_CANCEL_CUSTOMER_TEXT;
}
