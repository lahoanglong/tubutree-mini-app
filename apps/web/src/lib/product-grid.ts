/**
 * Lưới sản phẩm dùng chung (trang chủ, thương hiệu, yêu thích, gian hàng CTV): 2 cột điện thoại, 3 cột từ md (640–767px vẫn là khổ điện thoại), 5 cột từ lg, 6 cột từ xl.
 * Trang danh mục có cột lọc bên trái nên bớt một cột để thẻ không hẹp lại.
 */
export const GRID_PRODUCTS = 'grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 lg:grid-cols-5 xl:grid-cols-6';
export const GRID_PRODUCTS_WITH_FILTER = 'grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-5 lg:grid-cols-4 xl:grid-cols-5';
/** Bốn món bán chạy của một thương hiệu ở Trang chủ: hai hàng 2 cột tới dưới lg (máy tính bảng 768 cũng 2 cột như mọi lưới), một hàng 4 cột từ lg. */
/** Dòng gọn (ảnh nhỏ bên trái, tên và giá bên phải): 1 cột điện thoại, 2 cột từ md. Dùng cho khối sản phẩm gắn kèm cuối bài Cẩm nang. */
export const GRID_LINE = 'grid grid-cols-1 gap-3 md:grid-cols-2';
export const GRID_BRAND = 'grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4';

/**
 * `sizes` của ảnh thẻ trong lưới, khớp các lớp cột ở trên (lề trang 16/24px, khe 12/16/20px; khung trang tối đa 1200px). Trình duyệt chọn bản srcset
 * theo bề rộng ô thật thay vì đoán 100vw. Lưới lạ (lớp cột riêng) dùng bản của `GRID_PRODUCTS`.
 */
import { GRID_BRAND_IMAGE_SIZES, GRID_IMAGE_SIZES, GRID_IMAGE_SIZES_WITH_FILTER, GRID_RANK_IMAGE_SIZES } from './image-sizes';
export { GRID_BRAND_IMAGE_SIZES, GRID_IMAGE_SIZES, GRID_IMAGE_SIZES_WITH_FILTER, GRID_RANK_IMAGE_SIZES };

export function gridImageSizes(className: string): string {
  if (className === GRID_PRODUCTS_WITH_FILTER) return GRID_IMAGE_SIZES_WITH_FILTER;
  if (className === GRID_BRAND) return GRID_BRAND_IMAGE_SIZES;
  if (!className.includes('xl:grid-cols-6') && className.includes('lg:grid-cols-5')) return GRID_RANK_IMAGE_SIZES;
  return GRID_IMAGE_SIZES;
}
