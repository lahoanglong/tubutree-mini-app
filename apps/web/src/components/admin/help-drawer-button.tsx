'use client';

import { useState, type ReactNode } from 'react';
import { SideDrawer } from './side-drawer';

/** Nút "?" cạnh tiêu đề màn quản trị: hướng dẫn dài mở trong ngăn bên để danh sách việc nằm ngay đầu màn. */
export function HelpDrawerButton({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label="Hướng dẫn"
        onClick={() => setOpen(true)}
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-stone-450 bg-stone-0 text-sm font-semibold text-stone-700 hover:bg-stone-50 sm:h-8 sm:w-8"
      >
        ?
      </button>
      {open && (
        <SideDrawer title={title} onClose={() => setOpen(false)}>
          <div className="space-y-3 text-sm text-stone-700">{children}</div>
        </SideDrawer>
      )}
    </>
  );
}
