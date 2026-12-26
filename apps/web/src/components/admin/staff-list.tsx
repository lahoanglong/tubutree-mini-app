'use client';

import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export const STAFF_ACTIONS_ID = 'staff-section-actions';

/** Nút của tab đang mở, vẽ vào cùng hàng với các tab. Không có hàng tab (tab dựng riêng) thì vẽ tại chỗ. */
export function StaffActions({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null | undefined>(undefined);
  useLayoutEffect(() => setSlot(document.getElementById(STAFF_ACTIONS_ID)), []);
  if (slot === undefined) return null;
  const row = <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">{children}</div>;
  return slot ? createPortal(row, slot) : row;
}

/** Thẻ hai hàng của một người: tên và nhãn hoặc số tiền; rồi chữ phụ và nút (nhiều nhất hai). */
export function StaffCard({ as: Tag = 'li', name, side, sub, actions }: { as?: 'li' | 'section'; name: string; side?: ReactNode; sub: ReactNode; actions?: ReactNode }) {
  return (
    <Tag aria-label={Tag === 'section' ? name : undefined} className="rounded-card border border-stone-200 bg-stone-0 px-3 py-2 shadow-card">
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-w-0 break-words text-sm font-semibold text-stone-900">{name}</h3>
        {side && <div className="shrink-0 text-sm">{side}</div>}
      </div>
      <div className="flex min-h-9 items-center justify-between gap-2">
        <p className="min-w-0 break-words text-xs tabular-nums text-stone-600">{sub}</p>
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </div>
    </Tag>
  );
}
