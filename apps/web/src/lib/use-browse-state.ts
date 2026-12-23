'use client';

import { useCallback, useMemo, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { findCategory, findCategoryBySlug, type CategoryNode } from '@tubutree/app-core/browse/category-tree';
import { parsePage } from './catalog-filter';
import { categoryPath, categorySlugOf, type CategoryRef } from './category-path';
import { isHubQuery } from './browse-hub-route';
import { BROWSE_PATH, appendForeignParams, browseUrl, parseSearchState, serializeSearchState, type SearchState } from './search-state';
import { shallowReplace } from './shallow-url';

export interface UseBrowseState {
  state: SearchState;
  /** Khoá chuẩn của trạng thái (không gồm `focus`, `page` hay tham số lạ) — query key danh sách. */
  urlKey: string;
  /** `?focus=search` từ ô tìm ở trang chủ — dùng MỘT lần rồi `consumeFocus()`. */
  focusSearch: boolean;
  /** `?page=` của URL (≥ 1): danh sách do server tải chỉ dùng được khi trang bắt đầu của nó khớp số này. */
  page: number;
  update: (patch: Partial<SearchState>) => void;
  consumeFocus: () => void;
}

export interface UseBrowseStateOptions {
  /** Cây danh mục đã tải: đổi qua lại giữa id (trạng thái) và slug (địa chỉ). */
  categories?: CategoryNode[];
  /** Danh mục của trang `/danh-muc/<slug>` đã dựng màn này; vắng khi màn do `/san-pham` dựng. */
  category?: CategoryRef | null;
}

/**
 * Trạng thái mới + giữ nguyên tham số lạ (utm, ref, s…) theo đúng thứ tự gốc. Tham số chuẩn được viết lại theo thứ tự cố
 * định, đứng trước — một trạng thái chỉ có một URL.
 */
function withPatch(prev: URLSearchParams, patch: Partial<SearchState>): URLSearchParams {
  return appendForeignParams(serializeSearchState({ ...parseSearchState(prev), ...patch }), prev);
}

/**
 * Trạng thái trang danh mục đồng bộ URL. MỌI lần ghi đều `replace` (không chồng mục lịch sử: Back rời trang chứ không tua
 * lại từng bộ lọc) và không cuộn lên đầu.
 *
 * Ở `/danh-muc/<slug>` danh mục nằm trong đường dẫn: hook đọc nó như `category=<id>`, nên phần còn lại của màn không phân biệt hai địa chỉ.
 *
 * Hai lần ghi trong cùng một nhịp đều tính từ URL mới nhất đã ghi (`latestRef`), không phải từ lần render gần nhất, nếu không
 * lần sau đè mất lần trước. Ref chỉ đồng bộ lại từ URL khi URL render thật sự đổi.
 */
export function useBrowseState({ categories, category }: UseBrowseStateOptions = {}): UseBrowseState {
  const params = useSearchParams();
  const router = useRouter();
  const slug = categorySlugOf(usePathname());
  const ownId = category?.id;
  const ownSlug = category?.slug;
  const pathCategory = !slug ? undefined : ownSlug === slug ? ownId : findCategoryBySlug(categories, slug)?.id;
  const query = params.toString();
  const raw = useMemo(() => {
    if (!pathCategory) return query;
    const p = new URLSearchParams(query);
    p.set('category', pathCategory);
    return p.toString();
  }, [query, pathCategory]);
  const state = useMemo(() => parseSearchState(new URLSearchParams(raw)), [raw]);
  const urlKey = useMemo(() => serializeSearchState(state).toString(), [state]);
  const focusSearch = params.get('focus') === 'search';
  const page = parsePage(params.get('page'));

  const latestRef = useRef(raw);
  const renderedRef = useRef(raw);
  if (renderedRef.current !== raw) {
    renderedRef.current = raw;
    latestRef.current = raw;
  }

  const write = useCallback(
    (build: (prev: URLSearchParams) => URLSearchParams) => {
      const prev = new URLSearchParams(latestRef.current);
      const next = build(prev);
      latestRef.current = next.toString();
      const href = browseUrl(next, (id) => (id === ownId ? ownSlug : findCategory(categories, id)?.slug));
      const mountedPath = ownId ? categoryPath({ id: ownId, slug: ownSlug }) : BROWSE_PATH;
      const nextCategory = next.get('category');
      // Thêm hay gỡ bộ lọc trong cùng một danh mục đổi qua lại giữa /danh-muc/<slug> và /san-pham?category=…: hai route khác nhau, đi qua router
      // thì BrowseView mount lại, mất focus và phần danh sách đã tải.
      const sameCategoryOtherRoute = !!nextCategory && nextCategory === prev.get('category') && href.split('?', 1)[0] !== mountedPath;
      // URL hub đi qua router sẽ được middleware viết lại sang route khác (app/hub-san-pham): BrowseView mount lại, ô tìm mất focus và
      // "Tìm gần đây" (bấm X, bỏ ?focus). Đổi URL tại chỗ giữ nguyên màn; BrowseView tự tải phần hub còn thiếu ở trình duyệt.
      const hubInPlace = mountedPath === BROWSE_PATH && isHubQuery(next);
      if (sameCategoryOtherRoute || hubInPlace) shallowReplace(href);
      else router.replace(href, { scroll: false });
    },
    [router, categories, ownId, ownSlug],
  );
  const update = useCallback((patch: Partial<SearchState>) => write((prev) => withPatch(prev, patch)), [write]);
  const consumeFocus = useCallback(
    () =>
      write((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('focus');
        return next;
      }),
    [write],
  );

  return { state, urlKey, focusSearch, page, update, consumeFocus };
}
