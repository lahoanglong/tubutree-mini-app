/** Lý do nhân viên phải chọn khi huỷ đơn ở trang quản trị. Mã nội bộ: khách chỉ đọc lời nhắn nhân viên gõ, không thấy mã này. */
export type StaffCancelReasonCode =
  | 'OUT_OF_STOCK'
  | 'CUSTOMER_ASKED'
  | 'UNREACHABLE'
  | 'DUPLICATE'
  | 'WRONG_INFO'
  | 'CANNOT_DELIVER'
  | 'SUSPECTED_FAKE'
  | 'TEST'
  | 'OTHER';

/** Mã do hệ thống tự ghi khi không có người chọn lý do. */
export type SystemCancelReasonCode = 'PAYMENT_TIMEOUT' | 'ZALO_COD_UNCONFIRMED' | 'RETURNED_TO_SENDER' | 'SELLER';
