'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchWheelGifts, setWheelGiftInCart, type WheelGift } from '@tubutree/app-core/api/event-wheel';
import { GiftBag } from '@/components/event-wheel/gift-bag';
import { actionErrorText } from '@/lib/error-text';
import { ui } from '@/lib/guest-ui';
import type { GiftRedemptionDTO } from '@tubutree/shared-types';
import { myRedemptionsQuery } from '@tubutree/app-core/queries/loyalty';
import { GIFT_ATTACH_HINT, NEW_COUPON_BADGE, NEW_COUPON_PARAM, sortRedemptions } from '@tubutree/app-core/reward-rules';
import { redemptionVoucherView } from '@tubutree/app-core/commerce/reward-voucher';
import { VoucherTicket } from '@/components/mini/voucher-ticket';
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
  const { use: applyCode, notice, usingCode } = couponUse;
  const code = r.couponCode;
  const view = redemptionVoucherView(r, Date.now());
  // Một khoá "Dùng ngay" cho cả ví: phiếu đang chạy báo bận, các phiếu khác khoá (vẫn giữ được focus).
  const busy = Boolean(usingCode) && usingCode === code;
  const otherBusy = Boolean(usingCode) && usingCode !== code;
  return (
    <div data-redemption>
      <VoucherTicket
        voucher={isNew ? { ...view, name: NEW_COUPON_BADGE } : view}
        variant="ticket"
        wholeTap
        primary={code ? { label: couponUseCopy.use, onClick: () => void applyCode(code), busy, disabled: otherBusy } : undefined}
      />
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

/** Quà hiện vật trúng ở vòng quay: nằm ở túi quà của sự kiện, không nằm trong lượt đổi quà. */
function WheelGifts({ gifts }: { gifts: WheelGift[] }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const working = useRef(false);
  const take = async (gift: WheelGift) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try {
      if (gift.status !== 'IN_CART') {
        await setWheelGiftInCart(coreHttp, gift.id, true, { platform: 'web' });
        void qc.invalidateQueries({ queryKey: ['event-wheel'] });
      }
      router.push('/gio-hang');
    } catch (e) {
      setError(actionErrorText(e));
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      <GiftBag gifts={gifts} busy={busy} onTake={(g) => void take(g)} />
      {error && (
        <p role="alert" className={`mt-1.5 ${ui.error}`}>
          {error}
        </p>
      )}
    </>
  );
}

/** Chờ túi quà tối đa chừng này rồi hiện mã đổi quà trước. */
const BAG_WAIT_MS = 3000;

function RewardsMineBody() {
  const q = useQuery(myRedemptionsQuery(coreHttp));
  // Vòng quay không báo cho bộ nhớ đệm này khi khách trúng quà, nên lần nào vào trang cũng hỏi lại.
  const bag = useQuery({ queryKey: ['event-wheel', 'gifts'], queryFn: () => fetchWheelGifts(coreHttp), refetchOnMount: 'always' });
  const router = useRouter();
  const newCode = useSearchParams().get(NEW_COUPON_PARAM);
  const couponUse = useCouponUse();

  const [overdue, setOverdue] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOverdue(true), BAG_WAIT_MS);
    return () => clearTimeout(t);
  }, []);
  // Hỏi lại khi chưa có dữ liệu thì React Query xoá lỗi cũ: giữ lại để khối lỗi không biến mất rồi hiện lại.
  const lastBagError = useRef<unknown>(null);
  if (bag.error) lastBagError.current = bag.error;
  else if (bag.data) lastBagError.current = null;
  const bagError = bag.error ?? lastBagError.current;
  const asking = bag.isFetching && !bag.isFetchedAfterMount;
  // Chốt ở lần vẽ danh sách đầu tiên: quà về sau nằm dưới danh sách, không đẩy nút khách đang định bấm.
  const bagOnTop = useRef<boolean | null>(null);

  if (q.isError && !q.data) return <ErrorState message={errText(q.error)} onRetry={() => q.refetch()} />;
  if (!q.data || (asking && !overdue)) return <Skeleton height={120} />;
  const gifts = bag.data?.gifts ?? [];
  // Chỉ được báo "chưa có quà" khi đã biết túi quà cũng trống.
  if (q.data.length === 0 && gifts.length === 0) {
    if (bagError) return <ErrorState message={errText(bagError)} onRetry={() => bag.refetch()} />;
    if (!bag.data || asking) return <Skeleton height={120} />;
    return <EmptyState art="box" heading="Bạn chưa đổi quà nào" ctaLabel={wasteGiftLinks.redeem} onCta={() => smartPush(router, REDEEM_HREF)} />;
  }

  bagOnTop.current ??= bag.isFetchedAfterMount && gifts.length > 0;
  const bagBlock =
    gifts.length > 0 ? (
      <WheelGifts gifts={gifts} />
    ) : bagError ? (
      <ErrorState variant="inline" message={errText(bagError)} onRetry={() => bag.refetch()} />
    ) : null;

  return (
    <div className="pb-12">
      {bagOnTop.current && bagBlock && <div className="mb-3">{bagBlock}</div>}
      <div className="grid gap-3 md:grid-cols-2">
        {sortRedemptions(q.data, newCode).map((r) => (
          <RedemptionEntry key={r.id} r={r} isNew={!!newCode && r.couponCode === newCode} couponUse={couponUse} />
        ))}
      </div>
      {!bagOnTop.current && bagBlock && <div className="mt-3">{bagBlock}</div>}
    </div>
  );
}

export default function RewardsMinePage() {
  const phase = useAuthPhase();
  return (
    <main className={`${PAGE_WIDE} pb-6 pt-0 md:pt-6 tabular-nums`}>
      <PageHeader title={TITLE} backHref={REDEEM_HREF} backLabel={wasteGiftLinks.redeem} />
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
