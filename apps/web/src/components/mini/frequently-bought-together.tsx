'use client';

// Nguồn: apps/miniapp/src/components/ui/frequently-bought-together.tsx (cùng props, cùng test-id, cùng lớp tubu-fbt-*).
import type { FbtLine } from '@tubutree/app-core/commerce/frequently-bought';
import { smartAddonTitle } from '@tubutree/app-core/commerce/frequently-bought';
import { AddOnRow } from './add-on-row';
import { SectionTitle } from './section-title';

export interface FrequentlyBoughtTogetherProps {
  /** Các món kèm (`smartAddonItems`): tối đa 3, cùng kiện với món đang xem. */
  items: readonly FbtLine[];
  /** Slug của món đang được thêm. */
  busySlug?: string | null;
  /** Slug của các món đã thêm trong lượt xem trang này. */
  addedSlugs?: ReadonlySet<string>;
  onAdd: (item: FbtLine) => void;
  /** Câu miễn phí giao (`smartAddonFreeship`); trống thì không vẽ dòng. */
  note?: string | null;
}

/**
 * Hàng "Mua kèm" ở trang chi tiết: tiêu đề, tối đa 3 ô món nhỏ cùng kiện (mỗi ô một nút "+" thêm ngay một đơn vị), và một dòng miễn phí giao khi một món
 * là đủ mốc. Không tick chọn, không nút "Thêm cả bộ": nút "Thêm vào giỏ" của trang đã lo món đang xem, nên màn hình chỉ có một nút cho mỗi việc.
 * Chọn món, tiêu đề và câu miễn phí giao do app-core quyết (dùng chung với Mini App).
 */
export function FrequentlyBoughtTogether({ items, busySlug = null, addedSlugs, onAdd, note }: FrequentlyBoughtTogetherProps) {
  if (items.length === 0) return null;
  const title = smartAddonTitle(items);
  return (
    <section aria-label={title} data-testid="fbt" className="tubu-fbt">
      <SectionTitle block>{title}</SectionTitle>
      <AddOnRow items={items} busySlug={busySlug} busyLocksRow addedSlugs={addedSlugs} onAdd={onAdd} tileTestId="fbt-row" addTestId="fbt-add" />
      {note && (
        <p data-testid="fbt-freeship" className="tubu-fbt-ship">
          {note}
        </p>
      )}
    </section>
  );
}
