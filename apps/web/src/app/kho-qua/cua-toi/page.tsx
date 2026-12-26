'use client';

import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Ticket } from 'lucide-react';
import type { GiftRedemptionDTO } from '@tubutree/shared-types';
import { myRedemptionsQuery } from '@tubutree/app-core/queries/loyalty';
import { GIFT_ATTACH_HINT, NEW_COUPON_BADGE, NEW_COUPON_PARAM, sortRedemptions } from '@tubutree/app-core/reward-rules';
import { redemptionCouponLine } from '@tubutree/app-core/redemption-coupon';
import { couponUseCopy } from '@tubutree/app-core/coupon-use';
import { offersTabHref } from '@tubutree/app-core/commerce/offers-hub';
import { wasteGiftLinks } from '@tubutree/app-core/waste-copy';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { formatCount } from '@/lib/checkout-points';
import { formatDate } from '@/lib/format-date';
import { useCouponUse } from '@/lib/use-coupon-use';
import { EmptyState } from '@/components/mini/empty-state';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { ClaimPointInfo } from '@/components/loyalty/claim-point';
import BackLink from '@/components/back-link';
import { Badge } from '@/components/ui/badge';
import { ErrorState } from '@/components/ui/error-state';
import { PageHeader } from '@/components/ui/page-header';
import { QrCode } from '@/components/ui/qr-code';
import { Skeleton } from '@/components/ui/skeleton';
import { miniOutline } from '@/components/loyalty/mini-surface';
import { loadErrorText } from '@/lib/error-text';
import { PAGE_WIDE } from '@/lib/page-frame';
import { smartPush } from '@/lib/root-link-guard';

const TITLE = wasteGiftLinks.mine;
const REDEEM_HREF = offersTabHref('/uu-dai', 'rewards');

const errText = loadErrorText;

function RedemptionStatus({ r }: { r: GiftRedemptionDTO }) {
  if (r.status === 'READY' && r.code) {
    return (
      <>
        <p className="font-display text-2xl font-semibold tracking-wide text-stone-900">{r.code}</p>
        <div data-testid="qr-center" className="flex justify-center">
          <QrCode value={r.code} size={140} />
        </div>
        <div className="text-sm text-stone-900">{GIFT_ATTACH_HINT}</div>
        {r.claimPoint && <ClaimPointInfo point={r.claimPoint} heading={`Nhận tại ${r.claimPoint.name}`} />}
        {r.claimExpiresAt && <div className="text-sm text-stone-700">{`Hạn nhận ${formatDate(r.claimExpiresAt)}`}</div>}
      </>
    );
  }
  if (r.status === 'CANCELLED') {
    return (
      <>
        <div className="text-sm text-stone-900">{`Đã huỷ: ${r.cancelReason ?? 'không rõ lý do'}`}</div>
        <div className="text-sm text-stone-700">{`Đã hoàn ${formatCount(r.refundedPoints ?? 0)} điểm`}</div>
      </>
    );
  }
  if (r.status === 'FULFILLED' && r.fulfilledAt) {
    return <div className="text-sm text-stone-700">{`Đã nhận ngày ${formatDate(r.fulfilledAt)}`}</div>;
  }
  return null;
}

type CouponUse = ReturnType<typeof useCouponUse>;

function VoucherEntry({ r, isNew, couponUse }: { r: GiftRedemptionDTO; isNew?: boolean; couponUse: CouponUse }) {
  const { use, notice, usingCode } = couponUse;
  const line = redemptionCouponLine(r);
  const code = r.couponCode;
  // Một khoá "Dùng ngay" cho cả ví: hàng đang chạy báo bận (không `disabled` vì đang giữ focus), các hàng khác tắt hẳn.
  const busy = Boolean(usingCode) && usingCode === code;
  const otherBusy = Boolean(usingCode) && usingCode !== code;
  const body = (
    <>
      <Ticket className="h-5 w-5 flex-none text-forest-600" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-stone-900">
          {r.giftName}
          {isNew && <Badge tone="brand">{NEW_COUPON_BADGE}</Badge>}
        </span>
        <span className="block text-xs text-stone-700">{line.text}</span>
      </span>
    </>
  );
  // Chỉ mã còn hạn và chưa dùng mới bấm được, giống nút "Dùng ngay" ở Kho quà; mã đã dùng hay hết hạn chỉ để xem.
  return (
    <div data-redemption>
      {line.usable && code ? (
        <button
          type="button"
          onClick={() => void use(code)}
          disabled={otherBusy}
          aria-busy={busy || undefined}
          aria-disabled={busy || undefined}
          className={`flex min-h-11 w-full items-center gap-3 p-4 text-left hover:bg-stone-50 ${miniOutline}`}
        >
          {body}
          <span className="flex-none text-caption font-semibold text-forest-700">{couponUseCopy.use}</span>
        </button>
      ) : (
        <div className={`flex min-h-11 items-center gap-3 p-4 ${miniOutline}`}>{body}</div>
      )}
      {notice && notice.code === code && (
        <p role={notice.error ? 'alert' : 'status'} className={`mt-1.5 text-caption ${notice.error ? 'text-danger-fg' : 'text-stone-700'}`}>
          {notice.text}
        </p>
      )}
    </div>
  );
}

function RedemptionEntry({ r, isNew, couponUse }: { r: GiftRedemptionDTO; isNew?: boolean; couponUse: CouponUse }) {
  if (r.giftKind === 'VOUCHER') return <VoucherEntry r={r} isNew={isNew} couponUse={couponUse} />;
  return (
    <div data-redemption className={`space-y-2 p-4 ${miniOutline}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="text-base font-semibold text-stone-900">{r.giftName}</div>
        {r.status === 'READY' && <Badge tone="info">Chờ nhận</Badge>}
      </div>
      <RedemptionStatus r={r} />
    </div>
  );
}

function RewardsMineBody() {
  const q = useQuery(myRedemptionsQuery(coreHttp));
  const router = useRouter();
  const newCode = useSearchParams().get(NEW_COUPON_PARAM);
  const couponUse = useCouponUse();

  if (q.isError && !q.data) return <ErrorState message={errText(q.error)} onRetry={() => q.refetch()} />;
  if (!q.data) return <Skeleton height={120} />;
  if (q.data.length === 0) return <EmptyState art="box" heading="Bạn chưa đổi quà nào" ctaLabel={wasteGiftLinks.redeem} onCta={() => smartPush(router, REDEEM_HREF)} />;

  return (
    <div className="grid gap-3 pb-12 md:grid-cols-2">
      {sortRedemptions(q.data, newCode).map((r) => (
        <RedemptionEntry key={r.id} r={r} isNew={!!newCode && r.couponCode === newCode} couponUse={couponUse} />
      ))}
    </div>
  );
}

export default function RewardsMinePage() {
  const phase = useAuthPhase();
  return (
    <main className={`${PAGE_WIDE} pb-6 pt-0 md:pt-6 tabular-nums`}>
      <BackLink
        href={REDEEM_HREF}
        crumbs={[
          { label: 'Trang chủ', href: '/' },
          { label: wasteGiftLinks.redeem, href: REDEEM_HREF },
          { label: TITLE },
        ]}
      >
        ← {wasteGiftLinks.redeem}
      </BackLink>
      <PageHeader title={TITLE} parentHref={REDEEM_HREF} className="md:mt-1" />
      <div className="mt-4">
        {phase === 'loading' && <AuthLoading />}
        {phase === 'unavailable' && <SessionUnavailable />}
        {phase === 'guest' && <LoginRequired message="Đăng nhập để xem quà bạn đã đổi." returnTo="/kho-qua/cua-toi" />}
        {phase === 'authenticated' && (
          <Suspense fallback={<Skeleton height={120} />}>
            <RewardsMineBody />
          </Suspense>
        )}
      </div>
    </main>
  );
}
