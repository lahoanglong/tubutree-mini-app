/**
 * Bảng "Enzyme tự nhiên so với hoá chất tổng hợp" ở trang sản phẩm web (cờ `catalog.pdp_nature_compare_enabled`, mặc định TẮT).
 * Chữ ở đây CHỜ PO và pháp lý duyệt (so sánh nhóm sản phẩm, không nêu nhãn hiệu nào); chỉ bật cờ sau khi duyệt.
 */
export interface NatureCompareRow {
  key: string;
  label: string;
  nature: string;
  synthetic: string;
}

export const NATURE_COMPARE_COPY = {
  title: 'Enzyme tự nhiên so với hoá chất tổng hợp',
  thisCol: 'Sản phẩm enzyme tự nhiên',
  otherCol: 'Sản phẩm hoá chất tổng hợp thông thường',
  footnote: 'So sánh theo hai nhóm sản phẩm nói chung, không nêu tên nhãn hiệu nào. Thành phần chính xác của từng món xem ở mục Thành phần.',
  rows: [
    { key: 'source', label: 'Nguồn hoạt chất', nature: 'Enzyme lên men từ nguyên liệu thực vật (vỏ dứa, bồ hòn…)', synthetic: 'Chất tẩy rửa tổng hợp từ nguyên liệu công nghiệp' },
    { key: 'scent', label: 'Mùi hương', nature: 'Nhẹ, từ nguyên liệu và tinh dầu', synthetic: 'Thường dùng hương liệu tổng hợp' },
    { key: 'use', label: 'Cách dùng', nature: 'Dùng như nước rửa thông thường', synthetic: 'Dùng như nước rửa thông thường' },
    { key: 'after', label: 'Sau khi dùng', nature: 'Thành phần có nguồn gốc thực vật', synthetic: 'Thành phần có nguồn gốc hoá dầu' },
  ] satisfies NatureCompareRow[],
} as const;

const ENZYME_HINT = /enzyme|bồ hòn|bo hon|vỏ dứa|vo dua/i;

export interface NatureCompareProduct {
  name: string;
  ingredients?: readonly { name: string }[] | null;
}

/** Sản phẩm có nói tới enzyme/bồ hòn/vỏ dứa ở tên hoặc thành phần mới đủ cơ sở để đặt cạnh nhóm hoá chất; còn lại không có bảng. */
export function natureCompareApplies(product: NatureCompareProduct): boolean {
  return ENZYME_HINT.test(product.name) || (product.ingredients ?? []).some((i) => ENZYME_HINT.test(i.name));
}

/** Bảng chỉ hiện khi cờ bật ĐÚNG boolean true và sản phẩm đủ cơ sở. */
export function natureCompareShown(flag: unknown, product: NatureCompareProduct): boolean {
  return flag === true && natureCompareApplies(product);
}
