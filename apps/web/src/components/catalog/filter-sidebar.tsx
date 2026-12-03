'use client';

import { useState, type ReactNode } from 'react';
import { LayoutGrid } from 'lucide-react';
import { categoryTrail, type CategoryNode } from '@tubutree/app-core/browse/category-tree';
import { offeredIntentFilters } from '@tubutree/app-core/browse/intent-filters';
import { FACET_GROUP_LABEL, offeredFacets, toggleFacet, type FacetOption } from '@tubutree/app-core/browse/facet-filters';
import { browseText } from '@/lib/browse-text';
import type { CategoryEntry } from '@/lib/browse-categories';
import { EMPTY_FILTER_DRAFT, MIN_RATING_OPTION, PRICE_RANGES, activeFilterCount, priceRangeLabel, type SearchState } from '@/lib/search-state';
import { hasBrandChoice } from '@tubutree/app-core/merch/brand-showcase';

const ROW =
  'flex min-h-11 w-full items-center gap-2 rounded-control px-2 text-left text-sm transition hover:bg-forest-50';

/** Số thương hiệu hiện sẵn; còn lại mở bằng "Thêm" (thương hiệu đang chọn luôn hiện). */
const BRANDS_SHOWN = 6;

/**
 * Cột lọc bên trái của trang Danh mục/Tìm kiếm từ lg: danh mục dạng cây (các gốc, con của gốc đang chọn), khoảng giá, tình trạng (còn hàng,
 * đang ưu đãi, có bản Refill khi cờ Refill bật), đánh giá, thương hiệu. Dùng đúng bộ lọc sẵn có (cùng `update` với hộp thoại Bộ lọc của điện thoại, cùng tham số URL), nhưng áp dụng ngay khi chọn
 * thay vì chờ nút "Xem kết quả". Dưới lg khung ẩn (display:none) và khách dùng hộp thoại như cũ. Cột là phần tử thường: không dính, không
 * giới hạn cao, không cuộn riêng (`ListingLayout` cho nó 200px, cả trang cuộn chung).
 */
export function FilterSidebar({
  state,
  entries,
  tree,
  brands,
  onPickCategory,
  onClearCategory,
  onPatch,
  refillOn = false,
  facets,
}: {
  state: SearchState;
  entries: CategoryEntry[];
  /** Cây danh mục (`GET /categories`); thiếu thì chỉ có hàng gốc. */
  tree?: CategoryNode[];
  brands: { brand: string; count: number }[];
  onPickCategory: (e: CategoryEntry) => void;
  onClearCategory: () => void;
  onPatch: (patch: Partial<SearchState>) => void;
  /** Cờ `catalog.refill_first_enabled`: tắt thì không mời "Có bản Refill" (trừ khi đang chọn sẵn). */
  refillOn?: boolean;
  /** Lựa chọn "Công dụng" và "Mùi hương" còn sản phẩm; chưa có thì cột không mời hai nhóm. */
  facets?: FacetOption[];
}) {
  const hasCategory = Boolean(state.category || state.segment);
  const toggleBrand = (b: string) =>
    onPatch({ brands: state.brands.includes(b) ? state.brands.filter((x) => x !== b) : [...state.brands, b] });
  const filterCount = activeFilterCount(state);
  const [allBrands, setAllBrands] = useState(false);
  const activeRoot = state.category ? categoryTrail(tree, state.category)[0] : undefined;
  const childrenOf = (rootKey: string): CategoryEntry[] => {
    if (!activeRoot || activeRoot.id !== rootKey) return [];
    return (activeRoot.children ?? [])
      .filter((c) => c.id === state.category || c.productCount === undefined || c.productCount > 0)
      .map((c) => ({ kind: 'category' as const, key: c.id, label: c.name, icon: LayoutGrid, image: c.image }));
  };
  const shownBrands = allBrands ? brands : brands.filter((b, i) => i < BRANDS_SHOWN || state.brands.includes(b.brand));

  return (
    // Dính dưới thanh đầu khi cuộn lưới dài; cao tối đa bằng khung nhìn còn lại và tự cuộn bên trong (danh sách thương hiệu mở rộng dài).
    <aside
      aria-label={browseText.filter.title}
      data-testid="filter-sidebar"
      className="hidden lg:sticky lg:top-[calc(var(--header-h)+var(--space-inline-md))] lg:block lg:max-h-[calc(100svh-var(--header-h)-var(--space-stack-lg))] lg:overflow-y-auto lg:overscroll-contain"
    >
      <Group title={browseText.categories}>
        <button type="button" aria-pressed={!hasCategory} onClick={onClearCategory} className={`${ROW} ${!hasCategory ? 'bg-forest-50 font-semibold text-forest-800' : 'text-stone-800'}`}>
          {browseText.sidebar.all}
        </button>
        {entries.map((e) => (
          <div key={`${e.kind}:${e.key}`} className="flex flex-col">
            <CategoryRow entry={e} active={e.kind === 'category' ? state.category === e.key : state.segment === e.key} onPick={onPickCategory} />
            {e.kind === 'category' &&
              childrenOf(e.key).map((c) => (
                <CategoryRow key={c.key} entry={c} active={state.category === c.key} onPick={onPickCategory} nested />
              ))}
          </div>
        ))}
      </Group>

      <Group title={browseText.filter.price}>
        {PRICE_RANGES.map((r) => {
          const selected = state.minPrice === r.min && state.maxPrice === r.max;
          return (
            <Check key={r.key} checked={selected} onChange={() => onPatch(selected ? { minPrice: undefined, maxPrice: undefined } : { minPrice: r.min, maxPrice: r.max })}>
              {priceRangeLabel(r.min, r.max)}
            </Check>
          );
        })}
      </Group>

      <Group title={browseText.filter.availability}>
        <Check checked={state.inStock} onChange={() => onPatch({ inStock: !state.inStock })}>
          {browseText.filter.inStock}
        </Check>
        {offeredIntentFilters(refillOn, state).map((f) => (
          <Check key={f.key} checked={state[f.key] === true} onChange={() => onPatch({ [f.key]: state[f.key] ? undefined : true })}>
            {f.label}
          </Check>
        ))}
        <Check checked={state.minRating === MIN_RATING_OPTION} onChange={() => onPatch({ minRating: state.minRating === MIN_RATING_OPTION ? undefined : MIN_RATING_OPTION })}>
          {browseText.filter.rating4}
        </Check>
      </Group>

      {(['use', 'scent'] as const).map((kind) => {
        const options = offeredFacets(facets, state)[kind];
        if (options.length === 0) return null;
        return (
          <Group key={kind} title={FACET_GROUP_LABEL[kind]}>
            {options.map((o) => (
              <Check key={o.key} checked={(state[kind] ?? []).includes(o.key)} onChange={() => onPatch(toggleFacet(state, kind, o.key))}>
                {o.label}
              </Check>
            ))}
          </Group>
        );
      })}

      {/* Chỉ một nhãn thật (hay chỉ "Tubu Tree") thì không có gì để chọn: ẩn cả nhóm như bộ lọc điện thoại (W47, `hasBrandChoice`). */}
      {hasBrandChoice(brands) && (
        <Group title={browseText.filter.brand}>
          {shownBrands.map((b) => (
            <Check key={b.brand} checked={state.brands.includes(b.brand)} onChange={() => toggleBrand(b.brand)}>
              {b.brand}
            </Check>
          ))}
          {brands.length > BRANDS_SHOWN && (
            <button
              type="button"
              aria-expanded={allBrands}
              onClick={() => setAllBrands((v) => !v)}
              className={`${ROW} font-semibold text-forest-700`}
            >
              {allBrands ? browseText.sidebar.lessBrands : browseText.sidebar.moreBrands}
            </button>
          )}
        </Group>
      )}

      {filterCount > 0 && (
        <button
          type="button"
          onClick={() => onPatch(EMPTY_FILTER_DRAFT)}
          className="mt-3 inline-flex min-h-11 items-center px-2 text-sm font-semibold text-forest-700 underline"
        >
          {browseText.filter.reset}
        </button>
      )}
    </aside>
  );
}

function CategoryRow({ entry, active, onPick, nested }: { entry: CategoryEntry; active: boolean; onPick: (e: CategoryEntry) => void; nested?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onPick(entry)}
      className={`${ROW} ${nested ? 'pl-8' : ''} ${active ? 'bg-forest-50 font-semibold text-forest-800' : 'text-stone-800'}`}
    >
      {!nested && <entry.icon className="h-4 w-4 flex-none text-forest-600" aria-hidden="true" />}
      <span className="min-w-0 break-words">{entry.label}</span>
    </button>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title} className="border-b border-stone-200 py-3 first:pt-0">
      <h2 className="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-stone-600">{title}</h2>
      <div className="flex flex-col">{children}</div>
    </div>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: ReactNode }) {
  return (
    <label className={`${ROW} cursor-pointer text-stone-800`}>
      <input type="checkbox" checked={checked} onChange={onChange} className="h-4 w-4 flex-none accent-[color:var(--color-action-primary-bg)]" />
      <span className="min-w-0 break-words">{children}</span>
    </label>
  );
}
