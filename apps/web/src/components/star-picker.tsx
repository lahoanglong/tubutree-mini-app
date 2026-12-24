'use client';

import { Star } from 'lucide-react';
import type { useRovingGroup } from '@/lib/use-roving-group';

/** Hàng chọn 1 đến 5 sao của form đánh giá. `group` do form giữ để đưa focus về hàng sao khi số sao sai. */
export function StarPicker({
  value,
  onChange,
  group,
  errorId,
}: {
  value: number;
  onChange: (rating: number) => void;
  group: ReturnType<typeof useRovingGroup<HTMLDivElement>>;
  /** Id của câu lỗi đang hiện cho hàng sao; không có lỗi thì bỏ trống. */
  errorId?: string;
}) {
  return (
    <div
      ref={group.ref}
      onKeyDown={group.onKeyDown}
      role="radiogroup"
      aria-label="Số sao"
      aria-invalid={errorId ? true : undefined}
      aria-describedby={errorId}
      className="mt-2 flex gap-1"
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <button
          key={i}
          type="button"
          role="radio"
          aria-checked={i === value}
          aria-label={`${i} sao`}
          onClick={() => onChange(i)}
          className="tubu-press inline-flex h-11 w-11 items-center justify-center rounded-control"
        >
          <Star aria-hidden="true" className={`h-7 w-7 ${i <= value ? 'fill-[var(--color-rating)] text-[color:var(--color-rating)]' : 'fill-[var(--color-border-strong)] text-[color:var(--color-border-strong)]'}`} />
        </button>
      ))}
    </div>
  );
}
