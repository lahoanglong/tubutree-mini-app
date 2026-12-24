import { appendForeignParams, browseUrl, serializeSearchState, type CategorySlugOf, type SearchState } from '@/lib/search-state';
import { NumberedPager } from './numbered-pager';

/**
 * Trang 1 của danh sách ở gốc phải mang `all=1` (`/san-pham` trơn là hub); từ trang 2 thì bỏ `all`: `?page=N` đã là danh sách và
 * canonical của nó tự trỏ về chính nó (home-seo), còn `all=1` là noindex. `keep`: URL hiện tại, để giữ tham số lạ (utm, ref) khi chuyển trang.
 * `slugOf`: trang 1 của một danh mục không lọc về thẳng `/danh-muc/<slug>`.
 */
export const pagedHref = (state: SearchState, page: number, keep?: URLSearchParams, slugOf?: CategorySlugOf) => {
  const qs = serializeSearchState({ ...state, all: page <= 1 });
  if (page > 1) qs.set('page', String(page));
  if (keep) appendForeignParams(qs, keep);
  return browseUrl(qs, slugOf);
};

/** Phân trang của Danh mục: liên kết giữ nguyên bộ lọc đang chọn (xem `NumberedPager`). */
export function BrowsePager({
  state,
  startPage,
  lastPage,
  totalPages,
  hasNext,
  slugOf,
}: {
  state: SearchState;
  startPage: number;
  lastPage: number;
  totalPages: number;
  hasNext: boolean;
  slugOf?: CategorySlugOf;
}) {
  return <NumberedPager hrefFor={(page) => pagedHref(state, page, undefined, slugOf)} startPage={startPage} lastPage={lastPage} totalPages={totalPages} hasNext={hasNext} />;
}
