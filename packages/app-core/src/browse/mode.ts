/** Số sản phẩm mỗi trang Danh mục: chia hết cho 2 (Mini), 4 và 5 cột (web) để hàng cuối không lẻ. */
export const BROWSE_PAGE_LIMIT = 20;

export interface BrowseModeInput {
  q: string;
  category?: string;
  segment?: string;
  sort?: string;
  /** Nút "Xem tất cả sản phẩm": danh sách không lọc. */
  all?: boolean;
  /** Chế độ chuyên đề (vd `subscription` — Mua xoay vòng / Đặt định kỳ): vào thẳng danh sách kèm giải thích quyền lợi. */
  filter?: 'subscription';
  brands: string[];
  minPrice?: number;
  maxPrice?: number;
  inStock: boolean;
  minRating?: number;
  /** "Đang ưu đãi", "Có bản Refill" (`intent-filters`). */
  onSale?: boolean;
  hasRefill?: boolean;
  /** "Công dụng", "Mùi hương" (`facet-filters`). */
  use?: string[];
  scent?: string[];
}

export type BrowseMode = 'hub' | 'list';

/**
 * Gốc không tham số là hub (không lưới sản phẩm); bất kỳ tham số nào làm kết quả khác "mọi sản phẩm" hoặc khách chủ động mở danh
 * sách (`all`, `sort`, `filter`) thì là danh sách. Tham số lạ (utm, ref) không nằm trong đầu vào nên không đổi chế độ.
 */
export function browseMode(s: BrowseModeInput): BrowseMode {
  const filtered =
    s.q !== '' ||
    s.category !== undefined ||
    s.segment !== undefined ||
    s.sort !== undefined ||
    s.all === true ||
    s.filter === 'subscription' ||
    s.brands.length > 0 ||
    s.minPrice !== undefined ||
    s.maxPrice !== undefined ||
    s.inStock ||
    s.minRating !== undefined ||
    s.onSale === true ||
    s.hasRefill === true ||
    (s.use?.length ?? 0) > 0 ||
    (s.scent?.length ?? 0) > 0;
  return filtered ? 'list' : 'hub';
}
