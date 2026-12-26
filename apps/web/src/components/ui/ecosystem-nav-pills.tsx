'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useOptionalPathname } from '@/lib/optional-nav';

export interface EcosystemNavPillItem {
  href: string;
  label: ReactNode;
  active: boolean;
}

export function EcosystemNavPills({
  items,
  label,
}: {
  items: readonly EcosystemNavPillItem[];
  label: string;
}) {
  const gridColsClass =
    items.length === 2
      ? 'grid-cols-2'
      : items.length === 3
        ? 'grid-cols-3'
        : 'grid-cols-2';

  return (
    <nav
      aria-label={label}
      data-testid="ecosystem-nav-pills"
      className={`grid ${gridColsClass} items-center gap-1 rounded-control border border-[var(--color-border-subtle)] bg-[var(--color-bg-subtle)] p-1 sm:inline-flex sm:w-auto sm:gap-1.5`}
    >
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? 'page' : undefined}
          className={`inline-flex min-h-11 min-w-0 items-center justify-center whitespace-nowrap rounded-control px-1.5 text-center text-xs font-semibold transition-colors sm:shrink-0 sm:px-3.5 sm:text-sm ${
            item.active
              ? 'bg-[var(--color-bg-surface)] text-[color:var(--color-text-brand)] [box-shadow:var(--elevation-1)]'
              : 'text-[color:var(--color-text-secondary)] hover:text-[color:var(--color-text-primary)]'
          }`}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

/** Thanh chuyển nhanh giữa Đổi rác tích điểm · Kho quà Điểm Xanh · Quà đã đổi của tôi. */
export function RecycleRewardsNavPills() {
  const pathname = useOptionalPathname() ?? '';
  return (
    <EcosystemNavPills
      label="Đổi rác và Kho quà"
      items={[
        {
          href: '/doi-rac',
          label: (
            <>
              <span aria-hidden="true" className="hidden sm:inline">♻️ </span>
              Đổi rác
              <span className="hidden sm:inline">&nbsp;tích điểm</span>
            </>
          ),
          active: pathname === '' || pathname === '/doi-rac' || pathname.startsWith('/doi-rac/'),
        },
        {
          href: '/kho-qua',
          label: (
            <>
              <span aria-hidden="true" className="hidden sm:inline">🎁 </span>
              Kho quà
              <span className="hidden sm:inline">&nbsp;Điểm Xanh</span>
            </>
          ),
          active: pathname === '/kho-qua',
        },
        {
          href: '/kho-qua/cua-toi',
          label: (
            <>
              <span aria-hidden="true" className="hidden sm:inline">🎟️ </span>
              Quà&nbsp;<span className="hidden sm:inline">đã đổi&nbsp;</span>của tôi
            </>
          ),
          active: pathname === '/kho-qua/cua-toi' || pathname.startsWith('/kho-qua/cua-toi/'),
        },
      ]}
    />
  );
}

/** Thanh chuyển nhanh giữa Đại lý sỉ và Tiếp thị liên kết (CTV). */
export function PartnerEarnNavPills() {
  const pathname = useOptionalPathname() ?? '';
  return (
    <EcosystemNavPills
      label="Đại lý và Cộng tác viên"
      items={[
        {
          href: '/dai-ly',
          label: 'Đại lý sỉ',
          active: pathname === '/dai-ly' || pathname.startsWith('/dai-ly/'),
        },
        {
          href: '/ctv',
          label: (
            <>
              Tiếp thị liên kết<span className="hidden sm:inline">&nbsp;(CTV)</span>
            </>
          ),
          active: pathname === '/ctv' || pathname.startsWith('/ctv/'),
        },
      ]}
    />
  );
}
