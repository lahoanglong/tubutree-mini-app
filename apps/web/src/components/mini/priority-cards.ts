/**
 * Số thẻ đầu trên màn hình đầu (hai hàng trên mobile, một hàng từ md): ảnh của chúng là ứng viên LCP nên tải ngay.
 * Nằm ở mô-đun thường, không ở `product-card.tsx` (`'use client'`): component máy chủ import hằng từ mô-đun client chỉ nhận một tham chiếu client,
 * nên `i < PRIORITY_CARDS` luôn sai và cả lưới tải lười (/thuc-pham, /mua-le: LCP 7,5 giây ở 4G chậm).
 */
export const PRIORITY_CARDS = 4;
