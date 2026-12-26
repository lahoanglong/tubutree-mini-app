'use client';

import { useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';

/**
 * Ô lọc ít dùng: dưới `md` gập sau nút "Lọc" (kèm số ô đang lọc) để dòng việc đầu tiên lên cao, từ `md` nằm thẳng trong hàng lọc.
 * `button` và khối mang `panelClass` đặt rời vì nút có thể nằm ở hàng tiêu đề còn ô lọc ở hàng dưới; cả hai phải là con của khung `flex-wrap`.
 */
export function usePhoneFilters(active: number, /** Tên trạng thái đang lọc, hiện thay chữ "Lọc" khi màn có thể tự chuyển bộ lọc. */ current?: string) {
  const [open, setOpen] = useState(false);
  return {
    panelClass: `${open ? 'flex' : 'hidden'} w-full flex-wrap items-center gap-2 md:contents`,
    button: (
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-control border border-stone-450 bg-stone-0 px-3 text-sm font-medium text-stone-700 md:hidden"
      >
        <SlidersHorizontal aria-hidden="true" className="h-4 w-4" />
        {current ?? 'Lọc'}
        {active > 0 && <span className="font-semibold tabular-nums text-forest-700">{active}</span>}
      </button>
    ),
  };
}
