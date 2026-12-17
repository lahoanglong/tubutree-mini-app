import { fillBootCopy } from '../shop-copy-boot';
import { vnd } from './money';

export type ZoneTabId = 'main' | 'food' | 'gifts';

export interface ZoneTab {
  id: ZoneTabId;
  label: string;
  /** Slug gian hàng khu; `null` cho tab Tubu Tree (về danh mục chung). */
  slug: string | null;
}

const COPY_KEY = { food: 'zone.food', gifts: 'zone.gifts' } as const;

/**
 * Thứ tự tab cố định Tubu Tree, Thực phẩm, Hoa tươi: tab khu chỉ có khi API trả slug mở được (cờ tắt thì không có tab, ảnh chụp y như trước).
 * Tab Tubu Tree chỉ thêm khi `withMain` (Trang chủ); hub Danh mục đang là khu chính nên không cần.
 */
export function zoneTabs(cards: readonly { key: string; slug: string }[] | undefined, opts: { withMain?: boolean } = {}): ZoneTab[] {
  const bySlug = (key: 'food' | 'gifts') => (cards ?? []).find((c) => c.key === key && c.slug)?.slug;
  const zones = (['food', 'gifts'] as const).flatMap((id) => {
    const slug = bySlug(id);
    return slug ? [{ id, label: fillBootCopy(COPY_KEY[id]), slug }] : [];
  });
  if (zones.length === 0) return [];
  return [...(opts.withMain ? [{ id: 'main' as const, label: fillBootCopy('zone.main'), slug: null }] : []), ...zones];
}

/** Dòng nhắc ưu đãi miễn phí giao dưới thanh khu. Ngưỡng chỉ áp cho phần hàng Tubu Tree giao nên nói rõ phạm vi; chưa có ngưỡng thật thì không hứa số. */
export function zoneFreeshipNote(threshold: number | undefined): string | null {
  return threshold != null && threshold > 0 ? fillBootCopy('zone.freeshipNote', { amount: vnd(threshold) }) : null;
}
