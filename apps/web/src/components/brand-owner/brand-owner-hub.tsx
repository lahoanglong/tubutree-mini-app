'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Check } from 'lucide-react';
import { ownedBrandQuery } from '@tubutree/app-core/queries/brand-owner';
import { errorStatus } from '@tubutree/app-core/api/error-status';
import { BRAND_OWNER_EDIT_HINT, BRAND_OWNER_NONE, BRAND_OWNER_TITLE } from '@tubutree/app-core/client-copy';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { usePublicConfig } from '@/lib/use-public-config';
import { ui } from '@/lib/guest-ui';
import { ownerLoadError } from '@/lib/brand-owner-view';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { SegmentedTabs, useTabParam } from '@/components/ui/segmented-tabs';
import { StaffShell } from '@/components/staff/staff-shell';
import { ProfileTab } from './profile-tab';
import { SalesTab } from './sales-tab';
import { CatalogTab } from './catalog-tab';
import { ViewBrandLink } from './view-brand-link';

const TITLE = BRAND_OWNER_TITLE;
const TABS = [
  { key: 'profile', label: 'Hồ sơ & khuyến mãi' },
  { key: 'sales', label: 'Doanh thu' },
  { key: 'catalog', label: 'Sản phẩm & Chất lượng' },
] as const;
const TAB_KEYS = TABS.map((t) => t.key);

function Editor() {
  const [tab, setTab] = useTabParam(TAB_KEYS, 'profile');
  const q = useQuery({ ...ownedBrandQuery(coreHttp), retry: false });
  const chatOn = usePublicConfig().chat?.enabled === true;

  if (q.isLoading) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton height={140} rounded="rounded-card" />
      </div>
    );
  }
  if (!q.data) {
    if (q.isSuccess || errorStatus(q.error) === 404) {
      return (
        <section aria-label="Chưa có thương hiệu" className="rounded-card border border-stone-200 bg-stone-0 p-8 text-center shadow-card">
          <h2 className="font-display text-base font-semibold text-stone-900">{TITLE}</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-stone-600">{BRAND_OWNER_NONE}</p>
          <Link href="/ho-tro/chat" className={`${ui.btnPrimary} mt-4`}>
            {chatOn ? 'Nhắn Tubu' : 'Liên hệ Tubu'}
          </Link>
        </section>
      );
    }
    const denied = errorStatus(q.error) === 403;
    return <ErrorState message={ownerLoadError(q.error)} onRetry={denied ? undefined : () => q.refetch()} />;
  }
  const brand = q.data;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:items-start">
      <section aria-label="Thông tin thương hiệu đang quản lý" className="flex flex-col gap-2">
        <h2 className="font-display text-xl font-semibold text-stone-900">{brand.name}</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {brand.isVerified ? (
            <Badge tone="success" icon={Check}>
              Chính hãng
            </Badge>
          ) : (
            <Badge>Chưa xác minh</Badge>
          )}
          <Badge tone={brand.isPublished ? 'success' : 'warning'}>{brand.isPublished ? 'Đang hiển thị' : 'Bản nháp, chờ Tubu duyệt'}</Badge>
          <span className="text-xs tabular-nums text-stone-600">{brand.followerCount} theo dõi</span>
        </div>
        <p className="text-xs text-stone-600">{BRAND_OWNER_EDIT_HINT}</p>
        <ViewBrandLink slug={brand.slug} published={brand.isPublished} />
      </section>

      <div className="min-w-0">
        <SegmentedTabs scroll items={[...TABS]} value={tab} onChange={setTab} label="Mục quản lý thương hiệu" />
        <div className="mt-3">
          {tab === 'sales' ? <SalesTab /> : tab === 'catalog' ? <CatalogTab /> : <ProfileTab key={brand.id} brand={brand} />}
        </div>
      </div>
    </div>
  );
}

/** Cổng vào: chưa đăng nhập, mất kết nối phiên thì dừng ở đây; không có kiểm vai trò, quyền do máy chủ quyết định. */
export function BrandOwnerHub() {
  const phase = useAuthPhase();
  let body: React.ReactNode;
  if (phase === 'loading') body = <AuthLoading />;
  else if (phase === 'unavailable') body = <SessionUnavailable />;
  else if (phase === 'guest') body = <LoginRequired message="Đăng nhập để quản lý thương hiệu của bạn." returnTo="/chu-thuong-hieu" />;
  else body = <Editor />;
  return (
    <StaffShell title={TITLE} wide>
      <Suspense fallback={null}>{body}</Suspense>
    </StaffShell>
  );
}
