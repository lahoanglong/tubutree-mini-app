/** Liên kết đơn hàng thuần chuỗi, tách khỏi order-view để trang Thanh toán không kéo cả order-tracking (JS tải lần đầu). */
export const orderDetailHref = (code: string): string => `/tai-khoan/don-hang/${encodeURIComponent(code)}`;
export const bankPaymentHref = (code: string): string => `/thanh-toan/chuyen-khoan/${encodeURIComponent(code)}`;
