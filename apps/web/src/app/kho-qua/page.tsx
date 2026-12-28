'use client';

import { RewardsView } from '@/components/rewards/rewards-view';
import { PageHeader } from '@/components/ui/page-header';
import { PAGE_WIDE } from '@/lib/page-frame';

const TITLE = 'Kho quà Điểm Xanh';

export default function RewardsPage() {
  return (
    <main className={`${PAGE_WIDE} pb-6 pt-0 md:pt-6 tabular-nums`}>
      <PageHeader title={TITLE} backHref="/" backLabel="Trang chủ" />
      <div className="mt-4">
        <RewardsView />
      </div>
    </main>
  );
}
