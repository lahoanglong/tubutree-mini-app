import type { ReactNode } from 'react';
import { ui } from '@/lib/guest-ui';

export interface ZoneTopProps {
  title: string;
  count?: string;
  delivery: ReactNode;
  search?: ReactNode;
  className?: string;
  'data-fresh-market-hero'?: string;
}

/** Đầu trang chung của khu Hoa và khu Thực phẩm, cùng kiểu chữ với trang danh sách cửa hàng: tên, số mẫu, dòng giao hàng, ô tìm. */
export function ZoneTop({ title, count, delivery, search, className = '', ...data }: ZoneTopProps) {
  return (
    <header {...data} className={`grid grid-cols-1 gap-1.5 pt-2 md:items-center md:gap-x-6 ${search ? 'md:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]' : ''} ${className}`}>
      <div className="flex items-baseline justify-between gap-3 md:justify-start">
        <h1 className={ui.pageTitle}>{title}</h1>
        {count && <span className="shrink-0 text-sm text-[color:var(--color-text-secondary)]">{count}</span>}
      </div>
      {delivery}
      {search && <div className="md:col-start-2 md:row-span-2 md:row-start-1">{search}</div>}
    </header>
  );
}
