import { Page, useLocation } from 'zmp-ui';
import { offersTabHref } from '@tubutree/app-core/commerce/offers-hub';
import { useSmartNavigate } from '../lib/smart-nav';
import { GIFT_ATTACH_HINT, NEW_COUPON_BADGE, NEW_COUPON_PARAM, openingHoursText, sortRedemptions } from '@tubutree/app-core/reward-rules';
import { redemptionVoucherView } from '@tubutree/app-core/commerce/reward-voucher';
import { couponUseCopy } from '@tubutree/app-core/coupon-use';
import { wasteGiftLinks } from '@tubutree/app-core/waste-copy';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchWheelGifts, setWheelGiftInCart, type WheelGift } from '@tubutree/app-core/api/event-wheel';
import { GiftBag } from '../components/event-wheel/gift-bag';
import { useNotify } from '../hooks/use-notify';
import { coreHttp } from '../services/core-http';
import { getErrorMessage } from '../services/api';
import { VoucherTicket } from '../components/ui/voucher-ticket';
import type { GiftRedemption } from '../services/account-api';
import { getMyRedemptions } from '../services/account-api';
import { getLoadErrorMessage } from '../services/api';
import { WASTE_QUERY_KEYS } from '../services/waste-api';
import { useCouponUse } from '../hooks/use-coupon-use';
import { AuthGate } from '../components/ui/auth-gate';
import { Badge } from '../components/ui/badge';
import { Card } from '../components/ui/card';
import { EmptyState, ErrorState } from '../components/ui/empty-state';
import { PageHeader } from '../components/ui/page-header';
import { Skeleton } from '../components/ui/skeleton';
import { Heading, Text } from '../components/ui/text';
import { QrCode } from '../components/qr-code';
import { formatDate, formatPoints } from '../utils/format';
import { pointAddress } from '../utils/waste-labels';

const COLUMN = { display: 'flex', flexDirection: 'column' } as const;

function RedemptionStatus({ r }: { r: GiftRedemption }) {
  if (r.status === 'READY' && r.code) {
    const cp = r.claimPoint;
    return (
      <>
        <Heading variant="display-md" as="p">{r.code}</Heading>
        <div data-testid="qr-center" style={{ display: 'flex', justifyContent: 'center' }}>
          <QrCode value={r.code} size={140} />
        </div>
        <Text variant="body-sm" as="div">{GIFT_ATTACH_HINT}</Text>
        {cp && (
          <div style={{ ...COLUMN, gap: 2 }}>
            <Text variant="body-sm" as="div" style={{ fontWeight: 600 }}>{`Nhận tại ${cp.name}`}</Text>
            <Text variant="caption" tone="secondary" as="div">{pointAddress(cp)}</Text>
            <Text variant="caption" tone="secondary" as="div">{openingHoursText(cp.openingHours)}</Text>
          </div>
        )}
        {r.claimExpiresAt && <Text variant="body-sm" tone="secondary" as="div">{`Hạn nhận ${formatDate(r.claimExpiresAt)}`}</Text>}
      </>
    );
  }
  if (r.status === 'CANCELLED') {
    return (
      <>
        <Text variant="body-sm" as="div">{`Đã huỷ: ${r.cancelReason ?? 'không rõ lý do'}`}</Text>
        <Text variant="body-sm" tone="secondary" as="div">{`Đã hoàn ${formatPoints(r.refundedPoints ?? 0)}`}</Text>
      </>
    );
  }
  if (r.status === 'FULFILLED' && r.fulfilledAt) {
    return <Text variant="body-sm" tone="secondary" as="div">{`Đã nhận ngày ${formatDate(r.fulfilledAt)}`}</Text>;
  }
  return null;
}

function RedemptionEntry({ r, isNew }: { r: GiftRedemption; isNew?: boolean }) {
  const { apply } = useCouponUse();
  if (r.giftKind === 'VOUCHER') {
    const view = redemptionVoucherView(r, Date.now());
    const code = r.couponCode;
    return (
      <div data-redemption>
        <VoucherTicket
          voucher={isNew ? { ...view, name: NEW_COUPON_BADGE } : view}
          variant="ticket"
          wholeTap
          primary={code ? { label: couponUseCopy.use, onClick: () => void apply(code) } : undefined}
        />
      </div>
    );
  }
  return (
    <div data-redemption>
      <Card variant="outline">
        <div style={{ ...COLUMN, gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between' }}>
            <Text variant="body-md" as="div" style={{ fontWeight: 600 }}>{r.giftName}</Text>
            {r.status === 'READY' && <Badge tone="info">Chờ nhận</Badge>}
          </div>
          <RedemptionStatus r={r} />
        </div>
      </Card>
    </div>
  );
}

/** Quà hiện vật trúng ở vòng quay: nằm ở túi quà của sự kiện, không nằm trong lượt đổi quà. */
function WheelGifts({ gifts }: { gifts: WheelGift[] }) {
  const goSmart = useSmartNavigate();
  const qc = useQueryClient();
  const { notify } = useNotify();
  const working = useRef(false);
  const take = async (gift: WheelGift) => {
    if (working.current) return;
    working.current = true;
    try {
      if (gift.status !== 'IN_CART') {
        await setWheelGiftInCart(coreHttp, gift.id, true, { platform: 'miniapp' });
        void qc.invalidateQueries({ queryKey: ['event-wheel'] });
      }
      goSmart('/cart');
    } catch (e) {
      notify({ text: getErrorMessage(e), type: 'error' });
    } finally {
      working.current = false;
    }
  };
  return <GiftBag gifts={gifts} onTake={(g) => void take(g)} />;
}

/** Chờ túi quà tối đa chừng này rồi hiện mã đổi quà trước. */
const BAG_WAIT_MS = 3000;

function RewardsMineBody() {
  const goSmart = useSmartNavigate();
  const q = useQuery({ queryKey: WASTE_QUERY_KEYS.rewardsMine, queryFn: getMyRedemptions });
  // Vòng quay không báo cho bộ nhớ đệm này khi khách trúng quà, nên lần nào vào trang cũng hỏi lại.
  const bag = useQuery({ queryKey: ['event-wheel', 'gifts'], queryFn: () => fetchWheelGifts(coreHttp), refetchOnMount: 'always' });
  const location = useLocation();
  const newCode = new URLSearchParams(location.search).get(NEW_COUPON_PARAM);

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

  if (q.isError) return <ErrorState message={getLoadErrorMessage(q.error)} onRetry={() => q.refetch()} />;
  const loading = <div style={{ padding: 16 }}><Skeleton height={120} /></div>;
  if (!q.data || (asking && !overdue)) return loading;
  const gifts = bag.data?.gifts ?? [];
  // Chỉ được báo "chưa có quà" khi đã biết túi quà cũng trống.
  if (q.data.length === 0 && gifts.length === 0) {
    if (bagError) return <ErrorState message={getLoadErrorMessage(bagError)} onRetry={() => bag.refetch()} />;
    if (!bag.data || asking) return loading;
    return <EmptyState art="box" heading="Bạn chưa đổi quà nào" ctaLabel={wasteGiftLinks.redeem} onCta={() => goSmart(offersTabHref('/offers', 'rewards'))} />;
  }

  bagOnTop.current ??= bag.isFetchedAfterMount && gifts.length > 0;
  const bagBlock =
    gifts.length > 0 ? (
      <WheelGifts gifts={gifts} />
    ) : bagError ? (
      <ErrorState variant="inline" message={getLoadErrorMessage(bagError)} onRetry={() => bag.refetch()} />
    ) : null;

  return (
    <div style={{ paddingBottom: 48 }}>
      {bagOnTop.current && bagBlock}
      <div style={{ ...COLUMN, padding: 16, gap: 12 }}>
        {sortRedemptions(q.data, newCode).map((r) => (
          <RedemptionEntry key={r.id} r={r} isNew={!!newCode && r.couponCode === newCode} />
        ))}
      </div>
      {!bagOnTop.current && bagBlock}
    </div>
  );
}

export default function RewardsMinePage() {
  return (
    <Page style={{ background: 'var(--color-bg-canvas)' }}>
      <PageHeader title="Quà của tôi" />
      <AuthGate>
        <RewardsMineBody />
      </AuthGate>
    </Page>
  );
}
