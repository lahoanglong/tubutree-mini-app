/**
 * Thân tin thay cho mẫu khi `checkout.ordering_paused` bật: tin về việc đã xảy ra vẫn phải tới khách, nhưng mẫu (kể cả bản quản trị
 * đã sửa) còn mời đặt hoặc mua. Khác `BUY_INVITE_CODES` là tin bỏ hẳn.
 */
type Data = Record<string, string>;

export const PAUSED_BODIES: Readonly<Record<string, (d: Data) => string>> = {
  GROUP_BUY_FAILED: (d) => `Nhóm mua chung "${d.product ?? ''}" chưa đủ người trước hạn nên đã đóng.`,
  GROUP_BUY_SUCCESS: (d) =>
    `Nhóm mua chung${d.product ? ` "${d.product}"` : ''} đã đủ người. Bạn nhận mã giảm ${d.discount ?? ''}: ${d.code ?? ''}. Mã có hạn đến ${d.expires ?? ''}.`,
  DEALER_APPLICATION_APPROVED: (d) => `🎉 Hồ sơ đại lý của bạn đã được duyệt, bậc ${d.tier ?? ''}. Vào mục Đại lý để xem bảng giá sỉ.`,
  ORDER_PAYMENT_EXPIRED: (d) =>
    `Đơn ${d.order_code ?? ''} đã tự huỷ vì quá hạn thanh toán. Nếu bạn đã chuyển khoản, Tubu Tree sẽ báo bạn cách nhận lại tiền.`,
  COMMISSION_WALLET_CREDITED: (d) => `💰 Tubu Tree đã chuyển ${d.amount ?? ''} hoa hồng (${d.count ?? ''} đơn) vào Ví của bạn${d.tax_note ?? ''}.`,
  GOODWILL_POINTS_CREDITED: (d) =>
    `Tubu Tree tặng bạn ${d.points ?? ''} Điểm Xanh${d.order_note ?? ''}. Điểm đã vào tài khoản. Cảm ơn bạn đã thông cảm 🌿`,
  GOODWILL_WALLET_CREDITED: (d) => `Tubu Tree tặng bạn ${d.amount ?? ''} vào Ví Tubu${d.order_note ?? ''}. Cảm ơn bạn đã thông cảm 🌿`,
};
