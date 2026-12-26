'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/**
 * Nút Loại hoa của bộ lọc: `<details>` nên vẫn mở được khi chưa có JS. Có JS thì chọn xong, chạm hoặc focus ra ngoài, hay Escape là đóng; chọn xong và Escape
 * trả tiêu điểm về nút để khách dùng bàn phím không phải đi lại từ đầu trang.
 */
export function FlowerKinds({ label, on, children }: { label: string; on: boolean; children: ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null);
  const button = useRef<HTMLElement>(null);
  const close = () => {
    if (!box.current?.open) return;
    box.current.open = false;
    button.current?.focus();
  };
  useEffect(() => {
    const away = (e: Event) => {
      if (box.current?.open && !(e.target instanceof Node && box.current.contains(e.target))) box.current.open = false;
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
    };
  }, []);
  return (
    <details ref={box} className="fz-kinds" data-testid="flower-kinds" onKeyDown={(e) => e.key === 'Escape' && close()}>
      <summary ref={button} className={`fz-filter-chip${on ? ' is-on' : ''}`}>{label}</summary>
      <nav aria-label="Loại hoa" onClick={(e) => e.target instanceof Element && e.target.closest('a') && close()}>
        {children}
      </nav>
    </details>
  );
}
