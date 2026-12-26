'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { BTN_XS_SECONDARY } from './ui';

/** Kiểu nút trong `RowMenu`: chiếm cả hàng của menu, đủ 44px khi chạm. */
const ITEM = 'flex min-h-[44px] w-full items-center whitespace-nowrap rounded-control px-3 text-left text-sm hover:bg-stone-50 disabled:opacity-50 aria-disabled:opacity-60 sm:min-h-[36px]';
export const ROW_MENU_ITEM = `${ITEM} text-stone-800`;
export const ROW_MENU_ITEM_DANGER = `${ITEM} text-danger-fg`;

/**
 * Nút "⋯" cuối dòng chứa các việc ít dùng. Khung menu đặt `fixed` theo vị trí nút vì bảng nằm trong khung cuộn ngang, `absolute` sẽ
 * bị cắt; cuộn trang thì đóng để menu không trôi khỏi dòng của nó.
 */
export function RowMenu({ label, busy, children }: { label: string; busy?: boolean; children: ReactNode }) {
  const root = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<{ top?: number; bottom?: number; left?: number; right?: number }>({});
  useEffect(() => {
    if (!open) return;
    const close = () => root.current?.removeAttribute('open');
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      close();
      root.current?.querySelector('summary')?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  return (
    <details
      ref={root}
      className="shrink-0"
      onToggle={(e) => {
        const isOpen = e.currentTarget.open;
        if (isOpen) {
          const r = e.currentTarget.getBoundingClientRect();
          const width = document.documentElement.clientWidth;
          // Nút rớt sát trái mà canh theo mép phải thì menu nằm ngoài màn hình.
          const x = r.left + r.right < width ? { left: Math.max(8, r.left) } : { right: Math.max(8, width - r.right) };
          setPlace(r.bottom > window.innerHeight * 0.7 ? { bottom: window.innerHeight - r.top + 4, ...x } : { top: r.bottom + 4, ...x });
        }
        setOpen(isOpen);
      }}
    >
      <summary
        aria-label={label}
        aria-busy={busy || undefined}
        className={`${BTN_XS_SECONDARY} inline-flex min-w-11 cursor-pointer list-none items-center justify-center aria-busy:opacity-60 sm:min-w-9 [&::-webkit-details-marker]:hidden`}
      >
        <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
      </summary>
      <div
        style={place}
        onClick={(e) => {
          if (!(e.target as HTMLElement).closest('button')) return;
          root.current?.removeAttribute('open');
          // Nút vừa bấm bị ẩn theo menu: đưa tiêu điểm về "⋯" để hộp xác nhận đóng lại thì trả tiêu điểm đúng dòng.
          root.current?.querySelector('summary')?.focus();
        }}
        className={open ? 'fixed z-40 min-w-40 rounded-card border border-stone-200 bg-stone-0 p-1 shadow-raised' : 'hidden'}
      >
        {children}
      </div>
    </details>
  );
}
