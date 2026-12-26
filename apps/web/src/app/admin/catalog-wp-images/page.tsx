import { redirect } from 'next/navigation';

/** Bàn duyệt ảnh nằm ở Kiểm tra sản phẩm, tab Thiếu ảnh. Giữ đường cũ cho dấu trang và link đã gửi; quyền do trang quản trị kiểm. */
export default function CatalogWpImagesPage() {
  redirect('/admin?tab=catalogQuality#thieu-anh');
}
