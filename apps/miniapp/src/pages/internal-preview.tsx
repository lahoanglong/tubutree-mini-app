import { useState } from 'react';
import { Page } from 'zmp-ui';
import { useQuery } from '@tanstack/react-query';
import { INTERNAL_PREVIEW_ZONE_LABEL, internalPreviewProductsQuery, internalPreviewStatusQuery, type InternalPreviewZone } from '@tubutree/app-core/api/zone-preview';
import { getLoadErrorMessage } from '../services/api';
import { coreHttp } from '../services/core-http';
import { AuthGate } from '../components/ui/auth-gate';
import { useAuthPhase } from '../hooks/use-auth-phase';
import { ProductGrid } from '../components/ui/product-grid';
import { Chip } from '../components/ui/chip';
import { ScrollRow } from '../components/ui/scroll-row';
import { PageHeader } from '../components/ui/page-header';
import { EmptyState, ErrorState } from '../components/ui/empty-state';

function ZoneProducts({ zone }: { zone: InternalPreviewZone }) {
  const q = useQuery(internalPreviewProductsQuery(coreHttp, zone));
  if (q.isLoading) return <ProductGrid items={[]} variant="grid" loading skeletonCount={4} />;
  if (q.isError && !q.data) return <ErrorState message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} />;
  const items = q.data?.data ?? [];
  if (items.length === 0) return <EmptyState art="search" heading="Khu này chưa có món đang bán để thử." variant="inline" />;
  return <ProductGrid items={items} variant="grid" />;
}

/** Khu Thực phẩm/Hoa chưa mở cho khách: chỉ ADMIN và tài khoản test (cờ `zones.internal_preview_enabled`) thấy. Người khác nhận trang trống như không có gì. */
export default function InternalPreviewPage() {
  const phase = useAuthPhase();
  const statusQ = useQuery({ ...internalPreviewStatusQuery(coreHttp), enabled: phase === 'authenticated' });
  const [picked, setPicked] = useState<InternalPreviewZone | null>(null);
  const status = statusQ.data;
  const zone = status && picked && status.zones.includes(picked) ? picked : status?.zones[0];

  return (
    <Page style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader title="Thử nghiệm nội bộ" />
      <AuthGate loading={<div style={{ padding: 'var(--space-inset-page)' }}><ProductGrid items={[]} variant="grid" loading skeletonCount={4} /></div>}>
        <div style={{ padding: 'var(--space-inset-page)' }}>
          {statusQ.isLoading ? (
            <ProductGrid items={[]} variant="grid" loading skeletonCount={4} />
          ) : statusQ.isError && !status ? (
            <ErrorState message={getLoadErrorMessage(statusQ.error)} onRetry={() => statusQ.refetch()} />
          ) : !status?.eligible || !zone ? (
            <EmptyState art="search" heading="Chưa có khu nào để thử nghiệm." variant="inline" />
          ) : (
            <>
              {status.zones.length > 1 ? (
                <ScrollRow label="Chọn khu" style={{ display: 'flex', gap: 'var(--space-inline-sm)', paddingBlock: 'var(--space-stack-xs)', marginBottom: 'var(--space-stack-sm)' }}>
                  {status.zones.map((z) => (
                    <Chip key={z} selected={z === zone} onPress={() => setPicked(z)}>
                      {INTERNAL_PREVIEW_ZONE_LABEL[z]}
                    </Chip>
                  ))}
                </ScrollRow>
              ) : null}
              <ZoneProducts zone={zone} />
            </>
          )}
        </div>
      </AuthGate>
    </Page>
  );
}
