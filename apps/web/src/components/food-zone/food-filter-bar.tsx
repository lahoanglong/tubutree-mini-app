import Link from 'next/link';
import { FOOD_GROUPS, foodFilterHref, isFiltered, type FoodFilter } from '@tubutree/app-core/zone-filters';

/** Bộ lọc nhóm của khu Thực phẩm: chỉ là liên kết `?nhom=…` (máy chủ render, không JS); bấm lại nhóm đang chọn thì bỏ lọc. Màu chợ tươi (`--fm-*`). */
export function FoodFilterBar({ base, filter }: { base: string; filter: FoodFilter }) {
  return (
    <nav aria-label="Nhóm thực phẩm" data-testid="food-filters" className="mb-3">
      <ul role="list" className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
        {FOOD_GROUPS.map((g) => {
          const on = filter.group === g.key;
          return (
            <li key={g.key} className="flex-none">
              <Link
                href={foodFilterHref(base, { group: on ? null : g.key })}
                aria-current={on ? 'true' : undefined}
                prefetch={false}
                className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-pill border border-[var(--fm-leaf-soft)] px-4 text-sm font-semibold ${on ? 'bg-[var(--fm-leaf)] text-white' : 'text-[var(--fm-leaf)]'}`}
              >
                {g.label}
              </Link>
            </li>
          );
        })}
        {isFiltered(filter) && (
          <li className="flex-none">
            <Link href={base} prefetch={false} className="inline-flex min-h-11 items-center px-2 text-sm text-[var(--fm-leaf)] underline underline-offset-4">Bỏ lọc</Link>
          </li>
        )}
      </ul>
    </nav>
  );
}
