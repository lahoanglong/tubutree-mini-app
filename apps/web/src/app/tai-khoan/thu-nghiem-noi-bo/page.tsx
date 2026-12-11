'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { INTERNAL_PREVIEW_ZONE_LABEL, internalPreviewProductsQuery, internalPreviewStatusQuery, type InternalPreviewZone } from '@tubutree/app-core/api/zone-preview';
import { Chip, EmptyState as FilterEmptyState, ProductGrid, ScrollRow } from '@/components/mini';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { ProductGridSkeleton } from '@/components/ui/skeleton';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { loadErrorText } from '@/lib/error-text';
import { PAGE_WIDE } from '@/lib/page-frame';

const TITLE = 'Thử nghiệm nội bộ';

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className={`${PAGE_WIDE} py-6`}>
      <PageHeader title={TITLE} backHref="/tai-khoan" backLabel="Tài khoản" />
      <div className="mt-4">{children}</div>
    </main>
  );
}

function ZoneProducts({ zone }: { zone: InternalPreviewZone }) {
  const q = useQuery(internalPreviewProductsQuery(coreHttp, zone));
  if (q.isLoading) return <ProductGridSkeleton count={4} />;
  if (q.isError && !q.data) return <ErrorState message={loadErrorText(q.error)} onRetry={() => q.refetch()} />;
  const items = q.data?.data ?? [];
  if (items.length === 0) return <FilterEmptyState art="search" heading="Khu này chưa có món đang bán để thử." variant="inline" />;
  return <ProductGrid items={items} variant="grid" />;
}

/** Khu Thực phẩm/Hoa chưa mở cho khách: chỉ ADMIN và tài khoản test (cờ `zones.internal_preview_enabled`) thấy. Người khác nhận trang trống như không có gì. */
export default function InternalPreviewPage() {
  const phase = useAuthPhase();
  const statusQ = useQuery({ ...internalPreviewStatusQuery(coreHttp), enabled: phase === 'authenticated' });
  const [picked, setPicked] = useState<InternalPreviewZone | null>(null);

  if (phase === 'loading') return <Shell><AuthLoading /></Shell>;
  if (phase === 'unavailable') return <Shell><SessionUnavailable /></Shell>;
  if (phase === 'guest') return <Shell><LoginRequired message="Đăng nhập để xem khu thử nghiệm nội bộ." returnTo="/tai-khoan/thu-nghiem-noi-bo" /></Shell>;
  if (statusQ.isLoading) return <Shell><ProductGridSkeleton count={4} /></Shell>;
  if (statusQ.isError && !statusQ.data) return <Shell><ErrorState message={loadErrorText(statusQ.error)} onRetry={() => statusQ.refetch()} /></Shell>;
  const status = statusQ.data;
  if (!status?.eligible || status.zones.length === 0) {
    return <Shell><FilterEmptyState art="search" heading="Chưa có khu nào để thử nghiệm." variant="inline" /></Shell>;
  }
  const zone = picked && status.zones.includes(picked) ? picked : status.zones[0]!;
  return (
    <Shell>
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
    </Shell>
  );
}
