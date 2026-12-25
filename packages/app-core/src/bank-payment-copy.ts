/** Câu hướng dẫn trả bằng mã QR khi mã nằm ngay trên máy của khách (điện thoại không tự quét được mã của chính mình). */
export const BANK_QR_HINT = 'Lưu mã QR, mở app ngân hàng quét từ ảnh, hoặc chép số tài khoản.';

/** Câu hạn chuyển khoản trước khi quá hạn, ghép: LEAD + ngày giờ (in đậm) + TAIL. Không hứa hoàn tiền ở đây. */
export const BANK_DEADLINE_LEAD = 'Chuyển khoản trước';
export const BANK_DEADLINE_TAIL = '— quá hạn đơn sẽ tự huỷ.';
/** Thay câu hạn và lối mở mã QR khi đã quá hạn. */
export const BANK_DEADLINE_EXPIRED = 'Đơn đã quá hạn chuyển khoản. Nếu bạn chuyển đúng hạn, Tubu đang kiểm tra và sẽ nhận lại đơn; nếu không, Tubu hoàn tiền cho bạn.';

/** Thay chỗ ảnh QR khi ảnh không tải được (mạng yếu, dịch vụ VietQR chậm): khách vẫn chuyển khoản được bằng số tài khoản hiển thị bên dưới. */
export const BANK_QR_LOAD_FAILED = 'Chưa tải được mã QR. Bạn chép số tài khoản bên dưới nhé.';

export const BANK_QR_SAVED = 'Đã lưu ảnh QR vào máy.';
export const BANK_QR_SAVE_FAILED = 'Chưa lưu được. Bạn nhấn giữ ảnh QR để lưu, hoặc chụp màn hình.';

/**
 * Đổi đơn chuyển khoản chưa trả sang trả tiền khi nhận (COD): nút phụ ở trang mã QR và chi tiết đơn (Mini App, web, trang theo dõi của khách
 * vãng lai), luôn qua một tấm xác nhận. Câu xác nhận nhắc khách đã chuyển rồi thì không đổi, để không trả hai lần.
 */
export const COD_SWITCH_CTA = 'Đổi sang trả tiền khi nhận (COD)';
export const COD_SWITCH_CONFIRM_TITLE = 'Đổi sang trả tiền khi nhận?';
export const codSwitchConfirmBody = (total: string) =>
  `Trả ${total} khi nhận hàng. Đã chuyển khoản thì đừng đổi, tiền về Tubu tự xác nhận.`;
export const COD_SWITCH_CONFIRM = 'Đổi sang COD';
export const COD_SWITCH_KEEP = 'Giữ chuyển khoản';
export const COD_SWITCH_DONE = 'Đã đổi sang trả tiền khi nhận. Đơn đã được xác nhận.';
