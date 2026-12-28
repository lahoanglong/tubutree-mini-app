'use client';

import { useRouter } from 'next/navigation';
import { Recycle } from 'lucide-react';
import { homeCopy } from '@tubutree/app-core/home-copy';
import { RECYCLE_REQUESTS_LABEL } from '@tubutree/app-core/home-layout';
import { RewardsView } from '@/components/rewards/rewards-view';
import { OffersIconTile } from '@/components/offers/offers-icon-tile';
import { Card, ListRow } from '@/components/mini';
import { PageHeader } from '@/components/ui/page-header';
import { useAuthPhase } from '@/lib/auth-phase';
import { useRecycleOpenRequests } from '@/lib/use-recycle-open-requests';
import { usePublicConfig } from '@/lib/use-public-config';
import { PAGE_WIDE } from '@/lib/page-frame';

const TITLE = 'Kho quà Điểm Xanh';

/** Cùng dòng và cùng điều kiện với tab Đổi quà của Ưu đãi: chương trình bật, hoặc khách còn yêu cầu đang mở. */
function RecycleRow() {
  const router = useRouter();
  const cfg = usePublicConfig();
  const authed = useAuthPhase() === 'authenticated';
  const wasteEnabled = cfg.isLoaded && cfg.waste.enabled;
  const recycleOpen = useRecycleOpenRequests(authed, cfg.isLoaded && !cfg.waste.enabled);
  if (!wasteEnabled && !recycleOpen) return null;
  return (
    <Card variant="outline" padding={0} style={{ overflow: 'hidden', marginTop: 'var(--space-stack-sm)' }}>
      <ListRow
        icon={<OffersIconTile icon={Recycle} />}
        title={wasteEnabled ? 'Đổi rác lấy quà' : RECYCLE_REQUESTS_LABEL}
        subtitle={wasteEnabled ? homeCopy.offers.recycleHint : homeCopy.offers.recyclePausedHint}
        trailing="chevron"
        onPress={() => router.push('/doi-rac')}
        style={{ padding: 'var(--space-inset-card)' }}
      />
    </Card>
  );
}

export default function RewardsPage() {
  return (
    <main className={`${PAGE_WIDE} pb-6 pt-0 md:pt-6 tabular-nums`}>
      <PageHeader title={TITLE} backHref="/" backLabel="Trang chủ" />
      <div className="mt-4">
        <RewardsView />
        <RecycleRow />
      </div>
    </main>
  );
}
