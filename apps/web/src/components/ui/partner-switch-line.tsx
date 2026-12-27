import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { PARTNER_SWITCH } from '@tubutree/app-core/ctv-dashboard';

const TARGETS = {
  dealer: { href: '/dai-ly', label: PARTNER_SWITCH.toDealer },
  ctv: { href: '/ctv', label: PARTNER_SWITCH.toCtv },
} as const;

/** Lối sang kênh còn lại (đại lý ↔ cộng tác viên), đặt ở cuối trang. */
export function PartnerSwitchLine({ to }: { to: keyof typeof TARGETS }) {
  const { href, label } = TARGETS[to];
  return (
    <div className="mt-6 flex justify-center">
      <Link href={href} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-forest-700">
        {label}
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </div>
  );
}
