'use client';

import { useEffect } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Droplet } from 'lucide-react';
import { wasteMeQuery, wasteRequestQuery } from '@tubutree/app-core/queries/waste';
import { rewardsQuery } from '@tubutree/app-core/queries/loyalty';
import { offersTabHref } from '@tubutree/app-core/commerce/offers-hub';
import { friendlyError as errText } from '@/lib/friendly-error';
import { useAuthPhase } from '@/lib/auth-phase';
import { pointsSummary, formatCount } from '@/lib/checkout-points';
import { coreHttp } from '@/lib/core-http';
import { ui } from '@/lib/guest-ui';
import { skin } from '@/components/pro-shared/mini-skin';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { ErrorState } from '@/components/ui/error-state';
import { errorStatus } from '@tubutree/app-core/api/error-status';
import { NOT_FOUND_TITLE } from '@tubutree/app-core/client-copy';
import { PageHeader } from '@/components/ui/page-header';
import { ProgressBar } from '@/components/ui/progress-bar';
import { Skeleton } from '@/components/ui/skeleton';
import { DeclaredCountedTable } from './declared-counted-table';
import { clearSubmitted } from '@/lib/recycle-wizard';
import { formatPoints, impactLine, nextRewardProgress } from './recycle-labels';

function Shell({ id, subtitle, children }: { id: string; subtitle?: string; children: ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-6 pb-12 tabular-nums">
      <PageHeader title="Kết quả đổi rác" subtitle={subtitle} backHref={`/doi-rac/yeu-cau/${id}`} backLabel="Yêu cầu đổi rác" />
      {children}
    </main>
  );
}

export function RecycleDone({ id }: { id: string }) {
  const router = useRouter();
  const phase = useAuthPhase();
  const authed = phase === 'authenticated';
  const path = `/doi-rac/yeu-cau/${id}`;

  const q = useQuery({ ...wasteRequestQuery(coreHttp, id), enabled: authed });
  // Quầy vừa cộng điểm: số dư lấy từ lần xem trước còn "tươi" trong bộ nhớ sẽ là số cũ, nên luôn gọi lại khi vào màn này.
  const meQ = useQuery({ ...wasteMeQuery(coreHttp), enabled: authed, refetchOnMount: 'always' });
  const rewardsQ = useQuery({ ...rewardsQuery(coreHttp), enabled: authed, refetchOnMount: 'always' });
  const r = q.data;
  const notDone = !!r && r.status !== 'COMPLETED';

  // Yêu cầu đã xong: bấm "Đổi thêm đồ tái chế" phải vào bước 1, không bị cờ "vừa gửi" đưa về trang Đổi rác.
  useEffect(() => clearSubmitted(), []);

  useEffect(() => {
    if (notDone) router.replace(path);
  }, [notDone, router, path]);

  if (phase === 'loading') return <Shell id={id}><AuthLoading /></Shell>;
  if (phase === 'unavailable') return <Shell id={id}><SessionUnavailable /></Shell>;
  if (phase === 'guest') return <Shell id={id}><LoginRequired message="Đăng nhập để xem kết quả đổi rác của bạn." returnTo={`/doi-rac/xong/${id}`} /></Shell>;
  // 404 (yêu cầu của người khác hoặc mã lạ): thử lại không đổi được gì, đưa khách về danh sách như trang chi tiết yêu cầu.
  if (q.isError && errorStatus(q.error) === 404) {
    return <Shell id={id}><ErrorState title={NOT_FOUND_TITLE} message="Không tìm thấy yêu cầu này." retryLabel="Xem yêu cầu của tôi" onRetry={() => router.push('/doi-rac/yeu-cau')} /></Shell>;
  }
  if (q.isError) return <Shell id={id}><ErrorState message={errText(q.error)} onRetry={() => q.refetch()} /></Shell>;
  if (!r) return <Shell id={id}><Skeleton height={120} rounded="rounded-card" /></Shell>;
  if (notDone) return <Shell id={id}><Skeleton height={120} rounded="rounded-card" /></Shell>;

  const awarded = r.pointsAwarded ?? 0;
  const short = r.lines.filter((l) => (l.receivedQty ?? 0) < l.unitsPerPoint);
  const me = meQ.isSuccess && meQ.isFetchedAfterMount ? meQ.data : undefined;
  const p = rewardsQ.isSuccess && rewardsQ.isFetchedAfterMount ? nextRewardProgress(rewardsQ.data) : null;
  const drops = r.dropsAwarded ?? 0;
  const impact = impactLine(r.impactGrams);

  return (
    <Shell id={id} subtitle={r.code}>
      {awarded > 0 ? (
        <h2 className="font-display text-2xl font-semibold text-stone-900">{`Đã cộng ${formatPoints(awarded)}`}</h2>
      ) : (
        <div className="flex flex-col gap-1.5">
          <h2 className="font-display text-2xl font-semibold text-stone-900">Lượt này chưa đủ để cộng điểm</h2>
          {short.map((l) => (
            <p key={l.itemId} className="text-sm text-stone-600">
              {`${l.itemName} cần ${l.unitsPerPoint} ${l.unitLabel} mới được ${formatPoints(l.pointsPerGroup)}, kho đếm được ${l.receivedQty ?? 0} ${l.unitLabel}`}
            </p>
          ))}
        </div>
      )}
      <DeclaredCountedTable lines={r.lines} />
      {me && (
        <div className="flex flex-col gap-2">
          <p className="text-base text-stone-900">{`Số dư mới ${formatPoints(pointsSummary(me.balance ?? { pointsBalance: 0 }).total)}`}</p>
          {p && <ProgressBar value={p.have} max={p.cost} label={`Còn ${formatPoints(p.missing)} tới ${p.rewardName}`} />}
        </div>
      )}
      {drops > 0 && (
        <div className="flex items-center gap-2 text-sm text-stone-900">
          <Droplet className="h-5 w-5 text-forest-600" aria-hidden="true" />
          <span>{`+${formatCount(drops)} giọt nước vào bình của bạn`}</span>
        </div>
      )}
      {impact && (
        <div className={`p-4 ${skin.card}`}>
          <p className="text-sm text-stone-900">{impact}</p>
          <p className="text-xs text-stone-600">Ước tính theo khối lượng trung bình</p>
        </div>
      )}
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <Link href={offersTabHref('/uu-dai', 'rewards')} className={`${ui.btnPrimary} w-full`}>
          Đổi quà ngay
        </Link>
        <Link href="/doi-rac/tao" className={`${skin.btnSecondary} w-full`}>
          Đổi thêm đồ tái chế
        </Link>
      </div>
    </Shell>
  );
}
