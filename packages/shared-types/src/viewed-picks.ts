/**
 * "Gợi ý theo món vừa xem" (`GET /products/viewed-picks`, cờ `home.personal_feed_enabled`): app gửi slug các món đã xem trên máy (mới nhất trước),
 * máy chủ trả món cùng danh mục, chia chỗ theo khu (Gia dụng, Thực phẩm, Hoa) theo tỉ lệ khách đã xem. Lịch sử xem chỉ nằm trên máy khách: API không
 * nhận mã khách, nên kết quả cache chung được.
 */
/** Số slug tối đa một lần hỏi: chỉ món xem gần nhất mới nói lên ý định; ít slug thì khoá cache lặp lại nhiều hơn. */
export const VIEWED_PICKS_SLUGS_MAX = 8;
/** Số món tối đa API trả: đủ lấp lưới Gợi ý Trang chủ (6 ô) khi kệ phía trên đã chiếm vài món. */
export const VIEWED_PICKS_TAKE = 10;
