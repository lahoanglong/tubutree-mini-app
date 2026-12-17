import Link from 'next/link';
import { FOOD_GROUPS, foodFilterHref, type FoodFilter } from '@tubutree/app-core/zone-filters';

const CHIP = 'inline-flex min-h-11 items-center whitespace-nowrap rounded-pill border px-4 text-sm font-semibold no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--fm-carrot)]';

/**
 * Chip danh mục con của khu Thực phẩm (Rau củ, Thịt tươi, Hải sản, Trứng, Trái cây). Chỉ là liên kết `?nhom=…` (máy chủ render, không JS):
 * bấm lại chip đang chọn thì bỏ lọc. Một hàng cuộn ngang trên điện thoại, không xuống dòng.
 */
export function FoodFilterBar({ base, filter, counts }: { base: string; filter: FoodFilter; counts?: Readonly<Record<string, number>> }) {
  return (
    <nav aria-label="Danh mục thực phẩm" data-testid="food-filters" className="mb-3">
      <ul role="list" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <li>
          <Link href={base} prefetch={false} aria-current={filter.group === null ? 'true' : undefined}
            className={`${CHIP} ${filter.group === null ? 'border-[var(--fm-leaf)] bg-[var(--fm-leaf)] text-white' : 'border-[var(--fm-leaf-soft)] bg-white text-[var(--fm-leaf)]'}`}>
            Tất cả
          </Link>
        </li>
        {FOOD_GROUPS.map((g) => {
          const on = filter.group === g.key;
          return (
            <li key={g.key}>
              <Link href={foodFilterHref(base, { group: on ? null : g.key })} prefetch={false} aria-current={on ? 'true' : undefined}
                className={`${CHIP} ${on ? 'border-[var(--fm-leaf)] bg-[var(--fm-leaf)] text-white' : 'border-[var(--fm-leaf-soft)] bg-white text-[var(--fm-leaf)]'}`}>
                {g.label}{counts && counts[g.key] !== undefined ? ` (${counts[g.key]})` : ''}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
