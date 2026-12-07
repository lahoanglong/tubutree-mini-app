/**
 * Nguồn của ô mã giỏ (`carts.couponSource`, cột TEXT, không ràng buộc giá trị):
 * NULL = khách tự chọn hoặc chưa có; 'AUTO' = thanh toán web tự chọn mã; 'MEMBER_AUTO' = móc giá thành viên của máy chủ tự áp;
 * 'OFF' = khách đã gỡ mã tự áp, không tự áp lại tới đơn sau.
 */
export const COUPON_SOURCE_AUTO = 'AUTO';
export const COUPON_SOURCE_MEMBER_AUTO = 'MEMBER_AUTO';
export const COUPON_SOURCE_OFF = 'OFF';
