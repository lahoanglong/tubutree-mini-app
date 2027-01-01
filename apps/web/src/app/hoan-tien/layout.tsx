import type { Metadata } from 'next';
import Link from 'next/link';
import { CASHBACK_ENABLED } from '@tubutree/app-core/features';

export const metadata: Metadata = {
  title: 'Hoàn tiền',
  ...(CASHBACK_ENABLED ? {} : { robots: { index: false, follow: false } }),
};

// Lối vào đang tắt (CASHBACK_ENABLED): mở thẳng (link cũ, dấu trang) thì nói rõ, không đưa đi đâu.
export default function CashbackLayout({ children }: { children: React.ReactNode }) {
  if (CASHBACK_ENABLED) return children;
  return (
    <div className="px-4 py-12 text-center">
      <p className="text-[color:var(--color-text-secondary)]">Hoàn tiền đang tạm đóng.</p>
      <Link href="/tai-khoan" className="mt-3 inline-flex min-h-11 items-center rounded-control border border-[var(--color-border-default)] px-4 font-semibold text-[color:var(--color-text-brand)]">
        Về trang Cá nhân
      </Link>
    </div>
  );
}
