'use client';

import { useId, useState, type ReactNode } from 'react';
import { Notice } from './ui';

/**
 * Nút "?" cất lời giải thích của màn. Đặt thẳng trong một hàng `flex flex-wrap`: khung chữ mở ra tự chiếm nguyên một hàng ở cuối hàng đó.
 * Chỉ để chữ giải thích; lỗi, cảnh báo và câu về quyền phải hiện sẵn.
 */
export function HelpButton({ label = 'Giải thích màn này', children }: { label?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button
        type="button"
        data-help
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-control border border-stone-450 bg-stone-0 text-sm font-medium text-stone-700 hover:bg-stone-50 sm:min-h-[36px] sm:min-w-[36px]"
      >
        ?
      </button>
      {open && (
        <div id={id} className="order-last basis-full">
          <Notice>
            <div className="space-y-1.5">{children}</div>
          </Notice>
        </div>
      )}
    </>
  );
}
