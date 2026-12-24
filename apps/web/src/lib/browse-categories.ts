import { Baby, Coffee, Droplets, Flower2, HeartHandshake, LayoutGrid, Recycle, Smile, Sparkles, SprayCan, Wheat, type LucideIcon } from 'lucide-react';
import type { CategoryDTO } from '@tubutree/app-core/api/catalog';
import { categoryIconKey, type CategoryIconKey } from '@tubutree/app-core/browse/category-icons';
import { browseText } from './browse-text';
import { categoryPath } from './category-path';
import { EMPTY_SEARCH_STATE, browseHref } from './search-state';

export interface CategoryEntry {
  kind: 'category' | 'segment';
  key: string;
  /** Slug danh mục (địa chỉ `/danh-muc/<slug>`); phân khúc không có. */
  slug?: string;
  label: string;
  icon: LucideIcon;
  /** Ảnh danh mục do quản trị đặt; có thì ô lưới vẽ ảnh thay icon. */
  image?: string | null;
}

const ICON_BY_KEY: Record<CategoryIconKey, LucideIcon> = {
  flower: Flower2,
  sparkles: Sparkles,
  baby: Baby,
  'heart-handshake': HeartHandshake,
  smile: Smile,
  coffee: Coffee,
  wheat: Wheat,
};

/** Icon theo slug danh mục chuẩn (bảng slug → khoá ở app-core, chung với web); slug lạ lùi về LayoutGrid. */
function iconFor(slug: string): LucideIcon {
  const key = categoryIconKey(slug);
  return key ? ICON_BY_KEY[key] : LayoutGrid;
}

/** 4 phân khúc (forSegment) — luôn có hàng trên prod vì sync Pancake suy ra từ tên sản phẩm. */
export const SEGMENT_ENTRIES: CategoryEntry[] = [
  { kind: 'segment', key: 'mom_baby', label: browseText.segments.mom_baby, icon: Baby, image: null },
  { kind: 'segment', key: 'home_clean', label: browseText.segments.home_clean, icon: SprayCan, image: null },
  { kind: 'segment', key: 'skincare', label: browseText.segments.skincare, icon: Droplets, image: null },
  { kind: 'segment', key: 'eco', label: browseText.segments.eco, icon: Recycle, image: null },
];

export function segmentLabel(key: string): string | undefined {
  return SEGMENT_ENTRIES.find((e) => e.key === key)?.label;
}

/**
 * Danh mục thật CÓ HÀNG; không còn danh mục nào dùng được thì lùi về 4 phân khúc (như use-categories của Mini App).
 * - `productCount` là số → ẩn khi = 0.
 * - `productCount` thiếu (API cũ) → không tự coi là rỗng để ẩn từng danh mục lẻ; nhưng nếu không danh mục nào có số liệu
 *   thì không biết danh mục nào có hàng → dùng phân khúc.
 */
export function categoryEntries(categories: CategoryDTO[] | undefined): CategoryEntry[] {
  const all = categories ?? [];
  if (!all.some((c) => typeof c.productCount === 'number')) return SEGMENT_ENTRIES;
  const real = all.filter((c) => typeof c.productCount !== 'number' || c.productCount > 0);
  if (real.length === 0) return SEGMENT_ENTRIES;
  return real.map((c) => ({ kind: 'category', key: c.id, slug: c.slug, label: c.name, icon: iconFor(c.slug), image: c.image }));
}

/** Địa chỉ mở từ một ô danh mục hoặc phân khúc. */
export const entryHref = (e: CategoryEntry): string =>
  e.kind === 'category' ? categoryPath({ id: e.key, slug: e.slug }) : browseHref({ ...EMPTY_SEARCH_STATE, segment: e.key });
