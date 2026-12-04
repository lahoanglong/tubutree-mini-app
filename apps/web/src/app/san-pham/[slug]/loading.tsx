/**
 * Chi tiết sản phẩm KHÔNG dùng khung chờ của Danh mục (`../loading.tsx` bao cả trang con): trang này đã có khung chờ riêng lúc bấm thẻ (PdpNavSkeleton) và là
 * trang ISR dựng xong mới trả, nên không cần thêm khung. Trả null để khung Danh mục không nháy ra rồi đổi hình.
 */
export default function Loading() {
  return null;
}
