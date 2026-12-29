/**
 * Quy tắc hiện giá gạch + nhãn "-x%" của giá bán thường trực: hiện cho mọi khách, kể cả chưa đăng nhập (chủ chốt 29/12, thay UX-01 ngày 07/12),
 * để mọi nơi cùng một giá gốc. Đi qua đây: giá ở trang sản phẩm, chip phân loại, dòng giỏ đã đăng nhập và `PriceTag` có `standing`. Thẻ sản phẩm
 * và giỏ khách không gọi hàm này mà luôn gạch, nên muốn ẩn lại thì phải xử lý cả hai chỗ đó.
 */
export function useShowStrikePrice(): boolean {
  return true;
}
