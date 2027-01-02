/**
 * Chữ hiện khi khoá `checkout.ordering_paused` bật (`orderingPaused` trong cấu hình công khai): web và Mini App
 * không mời mua, chỉ mời nhận tư vấn. Không nêu lý do và không dùng biểu tượng của cơ quan quản lý.
 */
export const ORDERING_PAUSED_CTA = 'Nhận tư vấn';
export const ORDERING_PAUSED_NOTICE = 'Tubu Tree đang nhận tư vấn, chưa nhận đặt hàng trên web.';
/** Mini App không phải web nên câu không nói "trên web". */
export const ORDERING_PAUSED_NOTICE_MINI = 'Tubu Tree đang nhận tư vấn, chưa nhận đặt hàng.';

export const BUY_ELSEWHERE_CTA = 'Chọn nơi mua';
export const BUY_ELSEWHERE_ASK_ZALO = 'Nhắn Zalo để hỏi thêm';
export const ORDER_TEST_MODE_NOTICE = 'Chế độ thử: khách chưa đặt được';
export const CART_CLOSED_NOTICE = 'Tubu Tree chưa nhận đặt hàng trên web. Bạn xem sản phẩm và chọn nơi mua nhé.';

export const CART_CLOSED_NOTICE_MINI = 'Tubu Tree chưa nhận đặt hàng. Bạn xem sản phẩm nhé.';

/** Ai được đặt thử khi khoá bật. Web chỉ dùng để hiện giao diện; máy chủ đọc vai và quyền từ DB. */
export function isOrderTester(user: { role?: string | null; canTestOrder?: boolean } | null | undefined): boolean {
  return user?.role === 'ADMIN' || user?.role === 'STAFF' || user?.canTestOrder === true;
}
