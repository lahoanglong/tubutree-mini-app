import { formatVnd } from './format-vnd';

/** Chữ của trang Danh mục / Tìm kiếm, giữ y như `vi.browse` của Mini App. */

const numberFormat = new Intl.NumberFormat('vi-VN');
const formatNumber = (n: number) => numberFormat.format(n);

/** 50000 → "50k", 1500000 → "1,5tr"; số lẻ không tròn nghìn thì in đủ để không nói sai con số (như formatVndShort của Mini App). */
export function formatVndShort(amount: number): string {
  const v = Number.isFinite(amount) ? amount : 0;
  if (v <= 0) return '0đ';
  const trim = (x: number) => x.toFixed(1).replace(/\.0$/, '').replace('.', ',');
  if (v >= 1_000_000 && v % 100_000 === 0) return `${trim(v / 1_000_000)}tr`;
  if (v >= 1_000 && v % 1_000 === 0) return `${Math.round(v / 1_000)}k`;
  return formatVnd(v);
}

export const browseText = {
  title: 'Danh mục',
  viewBrand: (brand: string) => `Xem trang thương hiệu ${brand}`,
  searchPlaceholder: 'Tìm sản phẩm…',
  searchLabel: 'Tìm sản phẩm',
  clearSearch: 'Xoá từ khoá',
  cancel: 'Huỷ',
  retry: 'Thử lại',
  noResultHeading: (q: string) => `Không tìm thấy "${q}"`,
  noResultBody: 'Thử từ khoá khác hoặc bỏ bớt bộ lọc',
  /** Chỉ có từ khoá, chưa bật bộ lọc nào: không nhắc bộ lọc. */
  noResultSearchOnly: 'Thử từ khoá khác',
  noResultFiltered: 'Chưa có sản phẩm khớp bộ lọc',
  clearAll: 'Xoá tìm kiếm & bộ lọc',
  /** Chỉ bật bộ lọc, không có từ khoá: nút và câu gợi ý không nhắc "từ khoá". */
  clearFiltersOnly: 'Xoá bộ lọc',
  noResultFiltersOnly: 'Thử bỏ bớt bộ lọc',
  loadMoreFailed: 'Không tải thêm được sản phẩm',
  emptyHeading: 'Chưa có sản phẩm',
  emptyBody: 'Tubu đang chuẩn bị thêm sản phẩm mới',
  loadMore: 'Xem thêm',
  /** Dòng tiến độ trên nút "Xem thêm": khách biết đã lướt tới đâu trong cả danh mục. */
  loadedOf: (shown: number, total: number) => `Đã xem ${formatNumber(shown)}/${formatNumber(total)} sản phẩm`,
  categories: 'Danh mục',
  sidebar: { all: 'Tất cả sản phẩm', moreBrands: 'Thêm', lessBrands: 'Thu gọn' },
  recentlyViewed: 'Đã xem gần đây',
  segments: {
    mom_baby: 'Cho mẹ & bé',
    home_clean: 'Nhà bếp xanh',
    skincare: 'Chăm sóc cá nhân',
    eco: 'Sống xanh',
  },
  resultCount: (n: number) => `${formatNumber(n)} sản phẩm`,
  activeFilters: 'Đang lọc',
  removeFilter: (label: string) => `Bỏ lọc ${label}`,
  filtersIgnored: 'Bộ lọc nâng cao chưa dùng được lúc này. Tubu đang hiện mọi kết quả.',
  inStockChip: 'Còn hàng',
  rating4Chip: 'Từ 4★',
  price: {
    under: (max: string) => `Dưới ${max}`,
    between: (min: string, max: string) => `${min}–${max}`,
    from: (min: string) => `Từ ${min}`,
  },
  filter: {
    title: 'Bộ lọc',
    price: 'Khoảng giá',
    availability: 'Tình trạng',
    inStock: 'Chỉ hiện còn hàng',
    brand: 'Thương hiệu',
    rating: 'Đánh giá',
    rating4: 'Từ 4★ trở lên',
    reset: 'Xoá bộ lọc',
    apply: (n: number) => `Xem ${formatNumber(n)} sản phẩm`,
    applyLoading: 'Xem kết quả',
    /** Bộ lọc đang chọn cho 0 sản phẩm: nhãn nói thật, nút vẫn bấm được để tới trang rỗng có lối thoát. */
    applyEmpty: 'Không có sản phẩm khớp',
    applyFallback: 'Áp dụng',
  },
  suggest: {
    title: 'Gợi ý tìm kiếm',
    recent: 'Tìm gần đây',
    clearRecent: 'Xoá lịch sử tìm',
    categories: 'Danh mục',
    products: 'Sản phẩm',
    searchFor: (q: string) => `Tìm “${q}”`,
    none: 'Chưa có gợi ý. Chọn dòng “Tìm” ở trên để xem kết quả.',
    failed: 'Không tải được gợi ý',
    addLabel: (name: string) => `Thêm ${name} vào giỏ`,
    added: 'Đã thêm vào giỏ',
    addFailed: 'Không thêm được. Mở sản phẩm để xem còn hàng không.',
  },
} as const;
