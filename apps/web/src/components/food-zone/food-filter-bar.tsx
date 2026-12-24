import Link from 'next/link';
import { FOOD_GROUPS, foodFilterHref, type FoodFilter } from '@tubutree/app-core/zone-filters';
import { FOOD_SUBCATEGORIES } from '@tubutree/app-core/zone-subcategories';

const CHIP = 'inline-flex min-h-11 items-center whitespace-nowrap rounded-pill border px-4 text-sm font-semibold no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--fm-carrot)]';

/**
 * Chip danh mục con của khu Thực phẩm (Rau củ, Thịt tươi, Gia vị & dầu ăn…). Chỉ là liên kết `?nhom=…` (máy chủ render, không JS):
 * bấm lại chip đang chọn thì bỏ lọc. Điện thoại: một hàng cuộn ngang, chip đang chọn đứng ngay sau "Tất cả" để không nằm khuất. Màn rộng: xuống dòng.
 */
export function FoodFilterBar({ base, filter, counts }: { base: string; filter: FoodFilter; counts?: Readonly<Record<string, number>> }) {
  // Nhóm không có trong số đếm là nhóm khu chưa phân loại đủ hàng; nhóm đang chọn luôn hiện để bấm bỏ được. Thiếu số đếm thì chỉ hiện nhóm đoán được theo tên.
  const groups = FOOD_GROUPS.filter((g) => (counts ? counts[g.key] !== undefined : FOOD_SUBCATEGORIES.some((s) => s.key === g.key)) || filter.group === g.key);
  return (
    <nav aria-label="Danh mục thực phẩm" data-testid="food-filters" className="mb-3">
      <ul role="list" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:flex-wrap lg:overflow-visible [&::-webkit-scrollbar]:hidden">
        <li className="-order-2 lg:order-none">
          <Link href={base} prefetch={false} aria-current={filter.group === null ? 'true' : undefined}
            className={`${CHIP} ${filter.group === null ? 'border-[var(--fm-leaf)] bg-[var(--fm-leaf)] text-white' : 'border-[var(--fm-leaf-soft)] bg-white text-[var(--fm-leaf)]'}`}>
            Tất cả
          </Link>
        </li>
        {groups.map((g) => {
          const on = filter.group === g.key;
          return (
            <li key={g.key} className={on ? '-order-1 lg:order-none' : undefined}>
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
