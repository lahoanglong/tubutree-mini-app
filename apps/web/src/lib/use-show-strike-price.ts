/**
 * Giá gạch + nhãn "-x%" của giá bán thường trực hiện cho mọi khách, kể cả chưa đăng nhập (chủ chốt 29/12, thay UX-01 ngày 07/12): thẻ, giỏ và
 * trang sản phẩm phải cùng một giá gốc. Mọi chỗ gạch giá bán thường trực đi qua đây để quy tắc chỉ có một nơi.
 */
export function useShowStrikePrice(): boolean {
  return true;
}
