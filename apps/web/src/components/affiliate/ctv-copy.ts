
/** Máy chủ lưu `version` cùng thời điểm đồng ý: đổi chữ điều khoản thì đổi version, và giữ khớp `vi.ctvTerms` của Mini App. */
export const CTV_TERMS = {
  version: '2026-10',
  heading: 'Điều khoản hoa hồng & thuế',
  items: [
    'Hoa hồng tính theo tỷ lệ của từng sản phẩm, hiển thị trong ứng dụng.',
    'Hoa hồng chỉ được chốt khi đơn đã giao và hết thời gian đổi/trả. Đơn bị huỷ, hoàn hoặc trả hàng thì hoa hồng của đơn đó bị thu hồi.',
    'Không tự mua, lên đơn ảo hoặc dùng số điện thoại của chính mình để hưởng hoa hồng. Tubu Tree có quyền từ chối hoặc thu hồi hoa hồng khi phát hiện gian lận.',
    'Hoa hồng là thu nhập của bạn: bạn tự kê khai và nộp thuế theo quy định. Khi pháp luật yêu cầu, Tubu Tree có thể khấu trừ thuế trước khi chi trả.',
  ],
  agree: 'Tôi đã đọc và đồng ý với điều khoản hoa hồng & thuế của CTV Tubu Tree',
  mustAgree: 'Chọn ô đồng ý điều khoản để đăng ký',
} as const;

export { COMMISSION_META, PAYOUT_META, PAYOUT_METHOD, WITHDRAWING_META } from '@tubutree/app-core/commerce/ctv-status-copy';

/** Trạng thái đơn hiện cạnh dòng hoa hồng: chữ của Mini App ("Giao thành công"), khác nhãn "Đã giao" của danh sách đơn. */
export const COMMISSION_ORDER_STATUS: Record<string, string> = {
  PENDING_PAYMENT: 'Chờ thanh toán',
  CONFIRMED: 'Đã xác nhận',
  PACKED: 'Đang đóng gói',
  SHIPPING: 'Đang giao',
  DELIVERED: 'Giao thành công',
  RETURNED: 'Đã hoàn',
  CANCELLED: 'Đã huỷ',
};
