'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Leaf, Star } from 'lucide-react';
import { useIsFetching, useQuery, useQueryClient } from '@tanstack/react-query';
import { customerOrderNote, isSubscriptionOrder, openProductSlug, orderGiftWrap, type OrderView } from '@tubutree/app-core/api/orders';
import { canEditOrder } from '@tubutree/app-core/api/order-edit';
import { ORDER_EDIT_COPY, orderEditLinkAria, orderEditSaved, orderEditsLeftText } from '@tubutree/app-core/order-edit-copy';
import { publicConfigQuery } from '@tubutree/app-core/queries/config';
import { orderDeliveryEtaLabel } from '@tubutree/app-core/shipping-eta';
import { orderActionPlan, orderHeadline, orderTrack, shippingEvents, trackAddsDetail, type TrackOrder } from '@tubutree/app-core/commerce/order-tracking';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { serverNow } from '@tubutree/app-core/server-clock';
import { orderLineReviewLabel, orderLineReviewSlot, revealReviewTarget, reviewFocusIndex, reviewRewardOn } from '@tubutree/app-core/order-line-review';
import { wantsReviewFocus } from '@tubutree/app-core/order-review-cta';
import { useAuth } from '@/lib/auth-context';
import { MD_DOWN, useMediaQuery } from '@/lib/use-media-query';
import { useCountdown } from '@/lib/use-countdown';
import { useAuthPhase } from '@/lib/auth-phase';
import { coreHttp } from '@/lib/core-http';
import { loadErrorText } from '@/lib/error-text';
import { ApiError } from '@/lib/client-api';
import { fetchMyRefunds, fetchMyReturns, fetchOrder, formatVnd, switchOrderToCod, type OrderDetailDTO } from '@/lib/shop-client';
import { CodSwitchAction } from '@/components/orders/cod-switch-action';
import { COD_SWITCH_DONE } from '@tubutree/app-core/bank-payment-copy';
import {
  addressLine,
  buyerOrderStatusLabel,
  discountRows,
  orderPaymentStatusLabel,
  orderDetailHref,
  orderPointsNote,
  orderStamp,
  orderStatusLabel,
  safeHttpUrl } from '@/lib/order-view';
import { ui } from '@/lib/guest-ui';
import { reviewHref } from '@/lib/reviews-client';
import { canPayNow } from '@/components/orders/order-rules';
import { AuthLoading, LoginRequired, SessionUnavailable } from '@/components/login-required';
import { BankTransferPanel, type BankPanelState } from '../../../thanh-toan/bank-transfer-panel';
import { formatCount } from '@/lib/checkout-points';
import { SupportContact } from '@/components/support-contact';
import { shippingEventLabel } from '@/lib/shipping-events';
import { OrderActions } from './order-actions';
import { OrderRefunds } from './order-refunds';
import { returnedByLine, remainingByLine, showsRefundPanel } from '@/lib/refund-rules';
import { OrderStatusHero } from '@/components/orders/order-status-hero';
import { OrderTrack } from '@/components/orders/order-track';
import { OrderTimelineTracker } from '@/components/orders/order-timeline-tracker';
import { buildOrderJourney, buildOrderTimelineSteps, formatOrderShareSummary, orderTimelineStamps } from '@tubutree/app-core/commerce/order-timeline';
import { OrderShipping } from '@/components/orders/order-shipping';
import { OrderRefillShortcut } from '@/components/orders/order-refill-shortcut';
import { OrderCsatCard } from '@/components/orders/order-csat-card';
import { FlowerProofCard } from '@/components/orders/flower-proof-card';
import { refillFirstOn } from '@tubutree/app-core/refill/refill-api';
import { refillLandingQuery } from '@tubutree/app-core/refill/refill-landing';
import { OrderZaloDetail } from '@/components/checkout/order-zalo';
import { inviteLandingOn } from '@tubutree/app-core/commerce/invite-card';
import { hasEcoImpact, orderEcoImpactBase, orderEcoImpactGate } from '@tubutree/app-core/eco/order-impact-gate';
import { referralViralOn } from '@tubutree/app-core/referral/viral-flag';
import { MISSION_PATHS } from '@tubutree/app-core/game-mission-paths';
import { orderPointsLinks } from '@tubutree/app-core/loyalty-page';
import { isWebRouteReady } from '@/lib/route-map';
import { trackWebEvent } from '@/lib/analytics';
import { mini } from '@/components/order-mobile/mobile-ui';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState } from '@/components/ui/error-state';
import { LineItemSkeleton, Skeleton } from '@/components/ui/skeleton';
import { PAGE_NARROW } from '@/lib/page-frame';
import { joinVariationLine, variationLabel } from '@/lib/variation-label';
import { ProductThumb } from '@/components/mini';
import type { ShippingAddressSnapshot } from '@tubutree/shared-types';
import type { OrderEditOutcome } from './order-edit-sheet';

// Phần dưới màn đầu (nhắc theo dõi OA, hoá đơn, đổi rác) tải sau để First Load của trang tăng ít nhất có thể.
const FollowOaPrompt = dynamic(() => import('./order-extras').then((m) => m.FollowOaPrompt), { ssr: false });
const OrderInvoice = dynamic(() => import('./order-extras').then((m) => m.OrderInvoice), { ssr: false });
const OrderWasteLink = dynamic(() => import('./order-extras').then((m) => m.OrderWasteLink), { ssr: false });
const OrderSecondOrderInvite = dynamic(() => import('./order-extras').then((m) => m.OrderSecondOrderInvite), { ssr: false });
// Thẻ nhựa đã giảm của đơn: chữ, số và module tiền chỉ tải khi máy chủ trả số lớn hơn 0.
const OrderEcoImpactCard = dynamic(() => import('@/components/orders/eco-impact-card'), { ssr: false });
// Tấm sửa địa chỉ và ghi chú (form, GeoPicker khoá tỉnh) chỉ tải khi khách bấm "Sửa".
const OrderEditSheet = dynamic(() => import('./order-edit-sheet'), { ssr: false });

/** STATUS_COLOR của Mini App (utils/order-status.ts): dải trạng thái đầu trang chi tiết đơn. */
const STATUS_COLOR: Record<string, { bg: string; fg: string }> = {
  PENDING_PAYMENT: { bg: 'var(--color-status-warning-bg)', fg: 'var(--color-status-warning-fg)' },
  CONFIRMED: { bg: 'var(--color-action-secondary-bg)', fg: 'var(--color-action-secondary-fg)' },
  PACKED: { bg: 'var(--color-action-secondary-bg)', fg: 'var(--color-action-secondary-fg)' },
  SHIPPING: { bg: 'var(--color-status-info-bg)', fg: 'var(--color-status-info-fg)' },
  DELIVERED: { bg: 'var(--color-status-success-bg)', fg: 'var(--color-status-success-fg)' },
  RETURNED: { bg: 'var(--color-status-neutral-bg)', fg: 'var(--color-status-neutral-fg)' },
  CANCELLED: { bg: 'var(--color-status-danger-bg)', fg: 'var(--color-status-danger-fg)' },
};

/** vi.paymentMethod của Mini App: tên ngắn của phương thức ở dòng "Thanh toán" khối tiền. */
const PAYMENT_METHOD_NAME: Record<string, string> = {
  COD: 'Khi nhận hàng (COD)',
  ZALOPAY: 'ZaloPay',
  VNPAY: 'VNPay',
  XU: 'Điểm Xanh',
  BANK_TRANSFER: 'Chuyển khoản',
  WALLET: 'Ví Tubu',
};

export default function OrderDetailPage() {
  const params = useParams<{ code: string }>();
  const code = params?.code ?? '';
  const phase = useAuthPhase();
  const { user } = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  // Điện thoại theo Mini App: đơn chờ chuyển khoản chỉ có dải hạn + nút "Thanh toán ngay" sang trang QR; khung QR nhúng chỉ từ md.
  const isPhone = useMediaQuery(MD_DOWN);
  const cfgQ = useQuery({ ...publicConfigQuery(coreHttp), enabled: phase === 'authenticated' });
  const orderQ = useQuery({
    queryKey: ['order', code],
    queryFn: () => fetchOrder(code),
    enabled: phase === 'authenticated' && !!code,
    // 404 là câu trả lời dứt khoát (đơn không tồn tại/của người khác): thử lại chỉ làm khách chờ thêm.
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 1,
  });
  // Cùng khoá với khối thao tác (OrderActions): yêu cầu trả đã duyệt để đánh dấu dòng đã trả và gộp khoản hoàn vào dòng yêu cầu.
  const orderStatus = orderQ.data?.status;
  const ecoAsked = !!orderStatus && orderEcoImpactGate({ status: orderStatus }, referralViralOn(cfgQ.data));
  const ecoQ = useQuery({
    ...orderEcoImpactBase(code),
    queryFn: () => import('@tubutree/app-core/eco/order-impact').then((m) => m.getOrderEcoImpact(coreHttp, code)),
    enabled: ecoAsked,
  });
  const eco = hasEcoImpact(ecoQ.data) ? ecoQ.data! : null;
  const returnsQ = useQuery({
    queryKey: ['my-returns'],
    queryFn: fetchMyReturns,
    enabled: phase === 'authenticated' && (orderStatus === 'DELIVERED' || orderStatus === 'RETURNED'),
    retry: 0,
  });
  // Tiền về thì đơn hết "chờ thanh toán" và `canPayNow` thành false ngay lượt tải lại, nên nếu chỉ dựa vào nó khung
  // "Đã nhận thanh toán" bị gỡ ngay sau khi vừa hiện. Ghi nhớ trong trang tới khi khách rời trang.
  const [paidNotice, setPaidNotice] = useState(false);
  // Khung QR đã dựng lúc còn hạn thì giữ tới khi rời trang (như trang chuyển khoản của Mini App): qua hạn giữa chừng mà
  // gỡ khung là mất lần dò thấy tiền về của khách vừa chuyển sát giờ.
  const [qrShown, setQrShown] = useState(false);
  if (!qrShown && orderQ.data && canPayNow(orderQ.data)) setQrShown(true);
  // Dòng nhắc "quét mã" theo đúng trạng thái khung QR, không theo trạng thái đơn đã lưu đệm: khung đóng (đơn bị huỷ, hết hạn
  // theo giờ máy chủ) thì đơn cũng phải tải lại để trạng thái và dòng nhắc cùng đổi.
  const [panelState, setPanelState] = useState<BankPanelState>('loading');
  const onPanelState = useCallback(
    (state: BankPanelState) => {
      setPanelState(state);
      if (state === 'closed') void qc.invalidateQueries({ queryKey: ['order', code] });
    },
    [qc, code],
  );
  const refreshOrder = useCallback(() => {
    setPaidNotice(true);
    void qc.invalidateQueries({ queryKey: ['order', code] });
    void qc.invalidateQueries({ queryKey: ['orders'] });
  }, [qc, code]);
  // Đổi sang COD xong thì nút biến mất theo đơn tải lại: giữ câu báo ở chỗ nút tới khi rời trang.
  const [codSwitched, setCodSwitched] = useState(false);
  const onCodSettled = useCallback(
    (result: 'switched' | 'stale') => {
      if (result === 'switched') setCodSwitched(true);
      void qc.invalidateQueries({ queryKey: ['order', code] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['bank-qr', code] });
    },
    [qc, code],
  );
  const [editOpen, setEditOpen] = useState(false);
  // Câu báo sau lần sửa (lưu xong, hay máy chủ từ chối vì đơn vừa đổi) giữ ở khối địa chỉ tới khi rời trang hay mở lại tấm sửa.
  const [editNotice, setEditNotice] = useState<AddressNotice | null>(null);
  const onEditSettled = useCallback(
    (r: OrderEditOutcome) => {
      setEditOpen(false);
      setEditNotice(r.kind === 'saved' ? { tone: 'ok', text: `${orderEditSaved(code)}. ${orderEditsLeftText(r.editsLeft)}` } : { tone: 'error', text: r.message });
      void qc.invalidateQueries({ queryKey: ['order', code] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
    },
    [qc, code],
  );

  // Đếm ngược theo giờ máy chủ chỉ khi đơn còn chờ khách chuyển khoản; hook phải đứng trước các return sớm.
  const deadlineLeft = useCountdown(
    orderQ.data?.status === 'PENDING_PAYMENT' && !orderQ.data.manualHandling ? (orderQ.data.paymentDeadline ?? null) : null,
  );

  // Mở từ "Đánh giá (n SP)" của thẻ đơn (?review=1): cuộn tới món đầu tiên còn lối "Viết đánh giá" và đặt focus vào nút đó, một lần mỗi lần mở trang.
  // Chờ đơn mới (quay lại từ trang sản phẩm sau khi viết, bản đệm cũ còn mời món vừa viết) và chờ các khối phía trên danh sách món (cấu hình,
  // lối Refill) hiện xong, kẻo món đích bị đẩy lệch sau khi cuộn. Quay lại trang khi còn món chờ thì cuộn tới món kế tiếp.
  const refillFetching = useIsFetching({ queryKey: refillLandingQuery(coreHttp).queryKey });
  const reviewFocusDone = useRef(false);
  const orderFresh = !!orderQ.data && !orderQ.isFetching && (orderQ.isFetchedAfterMount || !orderQ.isStale);
  const aboveSettled = cfgQ.isFetched && refillFetching === 0;
  useEffect(() => {
    if (phase !== 'authenticated' || !orderFresh || !aboveSettled || reviewFocusDone.current) return;
    reviewFocusDone.current = true;
    if (!wantsReviewFocus(window.location.search)) return;
    const row = document.querySelector<HTMLElement>('[data-review-focus="row"]');
    if (row) revealReviewTarget(row, row.querySelector<HTMLElement>('[data-review-focus="cta"]'));
  }, [phase, orderFresh, aboveSettled]);

  if (phase === 'loading') {
    return (
      <Shell title="Chi tiết đơn hàng">
        <AuthLoading />
      </Shell>
    );
  }

  if (phase === 'unavailable') {
    return (
      <Shell title="Chi tiết đơn hàng">
        <SessionUnavailable />
      </Shell>
    );
  }

  if (phase === 'guest') {
    return (
      <Shell title="Chi tiết đơn hàng">
        <LoginRequired message="Đăng nhập để xem đơn hàng của bạn." returnTo={orderDetailHref(code)} />
      </Shell>
    );
  }

  if (orderQ.isLoading) {
    return (
      <Shell title="Chi tiết đơn hàng">
        <div role="status" aria-label="Đang tải đơn hàng" className="flex flex-col gap-2.5 p-4 md:p-0">
          <Skeleton height={64} rounded="rounded-card" />
          <LineItemSkeleton />
          <Skeleton height={120} rounded="rounded-card" />
        </div>
      </Shell>
    );
  }

  // Chỉ thay cả trang bằng màn lỗi khi KHÔNG có đơn để hiện: lần tải lại nền lỗi (sau huỷ, sau bị từ chối) giữ nguyên đơn đang xem như Mini App.
  if (!orderQ.data) {
    // API trả 404 cho cả đơn không tồn tại lẫn đơn của người khác: không phân biệt để không lộ mã đơn.
    const notFound = orderQ.error instanceof ApiError && orderQ.error.status === 404;
    return (
      <Shell title="Chi tiết đơn hàng">
        {notFound ? (
          <ErrorState
            title="Không tìm thấy"
            message="Không tìm thấy đơn hàng này."
            retryLabel="Về trang chủ"
            onRetry={() => router.push('/')}
          />
        ) : (
          <ErrorState message={loadErrorText(orderQ.error)} onRetry={() => orderQ.refetch()} />
        )}
      </Shell>
    );
  }

  const o = orderQ.data;
  // `OrderDetailDTO` của shop-client chưa khai `canEdit` và mã địa giới của ảnh chụp địa chỉ; máy chủ vẫn trả cả hai (OrderView).
  const editable = o as EditableOrder;
  const editAddress = canEditOrder(editable) ? (editable.shippingAddress ?? null) : null;
  const orderReturns = o.id ? (returnsQ.data ?? []).filter((r) => r.orderId === o.id) : [];
  const stamp = orderStamp(o);
  const etaLabel = orderDeliveryEtaLabel(cfgQ.data?.shippingEta, o);
  const pointsReversed = orderReturns.filter((r) => r.status === 'APPROVED').reduce((sum, r) => sum + (r.pointsReversed ?? 0), 0);
  const pointsNote = orderPointsNote(o.status, o.pointsEarned ?? 0, pointsReversed, o.pointsReturnReversed);
  const pointsLinks = orderPointsLinks(!!pointsNote, cfgQ.data?.loyalty?.marketplaceClaimEnabled === true && isWebRouteReady('/quet-ma'));
  const returnDays = cfgQ.data?.returnWindowDays ?? 7;
  const rewardOn = reviewRewardOn(cfgQ.data?.reviewGreenCorner);
  const ctx = {
    now: serverNow(),
    userId: user?.id,
    etaLabel,
    returnDays,
    deadlineLeft,
    pendingReturn: orderReturns.some((r) => r.status === 'REQUESTED'),
    returnableLeft: [...remainingByLine(o.items.filter((it): it is typeof it & { id: string } => !!it.id), orderReturns).values()].some((q) => q > 0),
  };
  const trackOrder: TrackOrder = o;
  const headline = orderHeadline(trackOrder, ctx);
  const plan = orderActionPlan(trackOrder, ctx);
  const trackView = orderTrack(trackOrder, { etaLabel });
  const timelineSteps = buildOrderTimelineSteps(o.status, orderTimelineStamps(trackOrder));
  const journeyOrder: OrderDetailDTO & Pick<OrderView, 'timelineV2' | 'notices' | 'trackingStaleHours'> = o;
  const journey = journeyOrder.timelineV2 === true ? buildOrderJourney(journeyOrder, { etaLabel, now: ctx.now }) : null;
  const shareText = formatOrderShareSummary({
    code: o.code,
    items: o.items.map((it) => {
      const lineVariation = variationLabel(it.variationName);
      return { name: lineVariation && lineVariation !== it.productName ? `${it.productName} (${lineVariation})` : it.productName, quantity: it.quantity };
    }),
    totalAmount: o.total,
  });
  // Đơn không có hành trình 5 bước (huỷ/hoàn) mới in mốc hãng riêng; lịch sử toàn dòng rác thì không dựng khung trống.
  const historyEvents = trackView ? [] : shippingEvents(o.shippingHistory);
  const payNote = plan.primary === 'pay' && deadlineLeft ? fillCopy('order.action.payLeft', { t: deadlineLeft }) : null;
  const giftWrap = orderGiftWrap(o);
  // Đơn đã huỷ hay đã hoàn không còn gì để theo dõi (PO A3): không có liên kết tra cứu dù kho đã gắn link; mã vẫn chép được ở viên trong thẻ Vận chuyển.
  const tracking = o.status === 'CANCELLED' || o.status === 'RETURNED' ? null : safeHttpUrl(o.trackingLink);
  const showPayPanel = !isPhone && (canPayNow(o) || (qrShown && canPayNow(o, 0)) || paidNotice);
  const returnedQty = returnedByLine(
    o.items.filter((it): it is typeof it & { id: string } => !!it.id),
    orderReturns,
  );
  const reviewTarget = reviewFocusIndex(o);
  return (
    <Shell title="Chi tiết đơn hàng" subtitle={o.code}>
      <div data-testid="order-layout" className="flex flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:gap-x-6">
        <div data-testid="order-main" className="contents lg:flex lg:min-w-0 lg:flex-col">
          <div className="order-1 md:overflow-hidden md:rounded-card">
            <OrderStatusHero headline={headline} statusLabel={buyerOrderStatusLabel(o)} stamp={stamp} tone={STATUS_COLOR[o.status] ?? STATUS_COLOR.CONFIRMED!} />
          </div>
      <FlowerProofCard order={o} className={`order-2 mt-2 p-4 md:mt-4 ${ui.card} ${mini.band}`} />
      {showPayPanel && (
        <div id="order-pay-panel" tabIndex={-1} className="order-2 mt-2 outline-none max-md:px-4">
          {canPayNow(o) && panelState === 'ready' && (
            <p className="rounded-card border border-warning-fg bg-warning-bg px-4 py-3 text-sm text-warning-fg">
              Quét mã bên dưới để thanh toán, hệ thống tự xác nhận khi nhận được tiền.
            </p>
          )}
          <BankTransferPanel order={o} onPaid={refreshOrder} onState={onPanelState} />
        </div>
      )}

          {/* Thẻ Vận chuyển: hành trình, mã vận đơn (chạm để chép), tra cứu trang hãng và địa chỉ nhận trong MỘT thẻ, ngay dưới thẻ trạng thái (W47, như Mini App). */}
          <div className={`order-3 mt-2 p-4 md:mt-4 ${ui.card} ${mini.band}`}>
            <OrderShipping
              partner={o.shippingPartner}
              code={o.shippingCode}
              status={shippingEventLabel(o.shippingStatus)}
              events={trackView || journey ? undefined : historyEvents}
              trackingHref={tracking}
              address={
                <AddressBlock
                  order={o}
                  notice={editNotice}
                  onEdit={
                    editAddress
                      ? () => {
                          setEditNotice(null);
                          setEditOpen(true);
                        }
                      : undefined
                  }
                />
              }
            >
              {journey ? (
                <OrderJourney status={o.status} hasCarrierEvents={journey.hasCarrierEvents}>
                  <OrderTimelineTracker steps={journey.steps} layout="journey" now={ctx.now} shareText={shareText} />
                  <OrderZaloDetail order={o} />
                </OrderJourney>
              ) : (
                <>
                  <div data-testid="order-timeline">
                    <OrderTimelineTracker steps={timelineSteps} now={ctx.now} shareText={shareText} />
                    <OrderZaloDetail order={o} />
                  </div>
                  {trackView && trackAddsDetail(trackView) && <OrderTrack track={trackView} now={ctx.now} />}
                </>
              )}
            </OrderShipping>
          </div>
          {editOpen && editAddress && (
            <OrderEditSheet
              code={o.code}
              address={editAddress}
              note={customerOrderNote(o)}
              split={(o.siblings?.length ?? 0) > 0}
              onClose={() => setEditOpen(false)}
              onSettled={onEditSettled}
            />
          )}
      <section className={`order-4 mt-4 p-4 max-md:mt-2 ${ui.card} ${mini.band}`}>
        <h2 className={`${ui.sectionTitle} ${mini.sectionLabel}`}>Sản phẩm</h2>
        <ul className="mt-2 divide-y divide-[color:var(--color-border-subtle)]">
          {o.items.map((it, i) => {
            // Sản phẩm đã gỡ thì trang sản phẩm trả 404: dòng vẫn hiện, chỉ không dẫn đi đâu.
            const slug = openProductSlug(it);
            const lineVariation = variationLabel(it.variationName);
            const reviewSlot = orderLineReviewSlot(o.status, it);
            const focusTarget = i === reviewTarget;
            const rowBody = (
              <>
                <span className="flex-none md:hidden">
                  <ProductThumb src={it.thumbnail} alt="" size={48} />
                </span>
                <span className="flex-none max-md:hidden">
                  <ProductThumb src={it.thumbnail} alt="" size={56} />
                </span>
                <div className="min-w-0 flex-1">
                  {/* Điện thoại: một dòng gọn "tên · phân loại ×SL" như Mini App. */}
                  <div data-testid="mini-line" className="text-sm text-[color:var(--color-text-primary)] md:hidden">
                    {joinVariationLine(it.productName, lineVariation)}{' '}
                    <span className="text-xs tabular-nums text-[color:var(--color-text-tertiary)]">×{it.quantity}</span>
                  </div>
                  <div className="text-sm font-medium text-[color:var(--color-text-primary)] max-md:hidden">{it.productName}</div>
                  {lineVariation && <div className="text-xs text-[color:var(--color-text-secondary)] max-md:hidden">{lineVariation}</div>}
                  <div className="mt-0.5 text-xs tabular-nums text-[color:var(--color-text-secondary)] max-md:hidden">
                    {formatVnd(it.unitPrice)} × {it.quantity}
                  </div>
                </div>
              </>
            );
            return (
              <li key={`${it.productName}-${it.variationName}-${i}`} data-review-focus={focusTarget ? 'row' : undefined} className="py-3 max-md:py-1.5">
                <div className="flex items-center justify-between gap-3">
                  {/* Chạm vào món để mở lại trang sản phẩm. */}
                  {slug ? (
                    <Link href={`/san-pham/${slug}`} aria-label={`Xem sản phẩm ${it.productName}`} className="tubu-press flex min-h-12 min-w-0 flex-1 items-center gap-3">
                      {rowBody}
                    </Link>
                  ) : (
                    <div className="flex min-h-12 min-w-0 flex-1 items-center gap-3">{rowBody}</div>
                  )}
                  <div className="flex-none text-sm font-semibold tabular-nums text-[color:var(--color-text-primary)] max-md:font-normal">{formatVnd(it.total)}</div>
                </div>
                <div className="md:ml-[68px]">
                  {(it.backorderedQty ?? 0) > 0 && (
                    <div className="mt-0.5 inline-block rounded-full bg-warning-bg px-2 py-0.5 text-xs font-medium text-warning-fg">
                      Đặt trước {it.backorderedQty}/{it.quantity} — chờ hàng về
                    </div>
                  )}
                  {/* Món đã trả có trạng thái riêng ở ô đánh giá (đã ghi số đã trả): không lặp "Đã duyệt trả". */}
                  {it.id && returnedQty.has(it.id) && reviewSlot?.kind !== 'returned' && (
                    <div className="mt-0.5 text-xs font-medium text-promo-fg">
                      Đã duyệt trả {returnedQty.get(it.id)}/{it.quantity}
                    </div>
                  )}
                  {/* Mỗi lần mua một đánh giá: dòng đã đánh giá ở đơn này thì mở sửa đúng đánh giá đó. Món đã trả không mời viết (cùng luật
                      "Đánh giá (n SP)" ở thẻ đơn, PO A5), chỉ một dòng trạng thái mờ như Mini App. Tên truy cập kèm tên món: nút có thể được
                      focus tự động (?review=1), trình đọc màn hình phải nói của món nào. */}
                  {reviewSlot?.kind === 'returned' ? (
                    <div data-testid="order-line-returned" className="text-xs text-[color:var(--color-text-tertiary)]">
                      {reviewSlot.label}
                    </div>
                  ) : (
                    reviewSlot && (
                      <Link
                        href={reviewHref(reviewSlot.slug, o.id)}
                        aria-label={`${orderLineReviewLabel(reviewSlot.kind, rewardOn)} ${it.productName}`}
                        data-review-focus={focusTarget ? 'cta' : undefined}
                        className="tubu-hit-44 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-[color:var(--color-text-link)] underline max-md:min-h-0 max-md:py-1 max-md:text-xs max-md:text-[color:var(--color-text-brand)] max-md:no-underline"
                      >
                        <Star className="h-4 w-4" aria-hidden="true" />
                        {orderLineReviewLabel(reviewSlot.kind, rewardOn)}
                      </Link>
                    )
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

        </div>
        <div data-testid="order-side" className="contents lg:flex lg:min-w-0 lg:flex-col">
      <section className={`order-5 mt-4 p-4 max-md:mt-2 ${ui.card} ${mini.band}`}>
        <h2 className={`${ui.sectionTitle} max-md:sr-only`}>Thanh toán</h2>
        <div className="mt-2 space-y-1 text-sm max-md:mt-0 max-md:space-y-2">
          <Row label="Tạm tính" value={formatVnd(o.subtotal)} />
          {/* Order.discount là tổng mã + combo + giảm hạng + Điểm Xanh: mỗi khoản một dòng, cùng cách tách với Mini App. */}
          {discountRows(o).map((r) => (
            <Row key={r.label} label={r.label} value={`-${formatVnd(r.amount)}`} positive />
          ))}
          {(o.pointsUsed ?? 0) > 0 && !o.pointsDiscount && (
            <Row label="Điểm Xanh đã dùng" value={`${formatCount(o.pointsUsed ?? 0)} điểm`} />
          )}
          <Row label="Phí vận chuyển" value={o.shippingFee === 0 ? 'Miễn phí' : formatVnd(o.shippingFee)} valueTone={o.shippingFee === 0 ? 'success' : undefined} />
          <div className="flex justify-between border-t border-[color:var(--color-border-subtle)] pt-2 font-bold text-[color:var(--color-text-primary)] max-md:border-t-0 max-md:pt-0 max-md:text-base">
            <span>Tổng cộng</span>
            <span className="tabular-nums">{formatVnd(o.total)}</span>
          </div>
          <Row label="Thanh toán" value={PAYMENT_METHOD_NAME[o.paymentMethod] ?? 'Phương thức khác'} />
          {o.codSwitchable && !codSwitched && (
            <CodSwitchAction total={o.total} switchToCod={() => switchOrderToCod(o.code)} onSettled={onCodSettled} className="pt-1" />
          )}
          {codSwitched && (
            <p role="status" data-testid="cod-switch-done" className="rounded-control bg-success-bg px-3 py-2 text-sm text-success-fg">
              {COD_SWITCH_DONE}
            </p>
          )}
          {o.paymentStatus && (
            <div className="max-md:hidden">
              <PaymentStatusRow order={o} />
            </div>
          )}
          {pointsNote && (
            <p className={`mt-1 flex items-center gap-1 text-xs ${pointsNote.tone === 'success' ? 'text-success-fg' : 'text-[color:var(--color-text-primary)]'}`}>
              <Leaf className="h-3.5 w-3.5 flex-none" aria-hidden="true" />
              {pointsNote.text}
            </p>
          )}
          {pointsLinks && (
            <div data-testid="order-points-links" className="mt-1 flex flex-wrap gap-x-4">
              <Link href="/tai-khoan/diem-xanh" className="inline-flex min-h-11 items-center text-sm font-semibold text-[color:var(--color-text-brand)] underline">
                {pointsLinks.wallet}
              </Link>
              {pointsLinks.scan && (
                <Link href="/quet-ma" className="inline-flex min-h-11 items-center text-sm font-semibold text-[color:var(--color-text-brand)] underline">
                  {pointsLinks.scan}
                </Link>
              )}
            </div>
          )}
        </div>
      </section>

      {o.fulfilment?.kind === 'MERCHANT' && (
        <p className="mt-2 text-sm text-[color:var(--color-text-primary)] order-6 max-md:px-4">
          Giao bởi <span className="font-semibold text-[color:var(--color-text-primary)]">{o.fulfilment.name}</span> (gian hàng đối tác tự đóng gói và giao)
          {o.fulfilment.phone && (
            <>
              {' '}· Liên hệ gian hàng: <span className="font-semibold text-[color:var(--color-text-primary)]">{o.fulfilment.phone}</span>
            </>
          )}
        </p>
      )}
      {(o.siblings?.length ?? 0) > 0 && (
        <section aria-label="Đơn cùng lần đặt" className={`mt-3 p-3 text-sm order-6 max-md:mx-4 ${ui.card}`}>
          <p className="text-[color:var(--color-text-primary)]">Lần đặt này được tách theo nơi giao, các đơn còn lại:</p>
          <ul className="mt-1 space-y-1">
            {o.siblings!.map((sb) => (
              <li key={sb.code} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <Link href={orderDetailHref(sb.code)} className="inline-flex min-h-11 items-center font-semibold tabular-nums text-[color:var(--color-text-link)] underline">
                    {sb.code}
                  </Link>{' '}
                  · {sb.fulfillerName} giao · {orderStatusLabel(sb.status)}
                </span>
                <span className="font-semibold tabular-nums text-[color:var(--color-text-primary)]">{formatVnd(sb.total)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

          <div className="order-7 max-md:px-4 max-md:empty:hidden">
            {o.id && showsRefundPanel(o) && <OrderRefunds orderId={o.id} returnRequestIds={new Set(orderReturns.map((r) => r.id))} />}
          </div>
          <div className="order-8 max-md:px-4 max-md:empty:hidden">
            <OrderInvoice order={o} />
            <OrderWasteLink order={o} />
          </div>
      {customerOrderNote(o) || giftWrap ? (
        <section className={`mt-4 p-4 order-9 max-md:mt-2 ${ui.card} ${mini.band}`}>
          <h2 className={`${ui.sectionTitle} ${mini.sectionLabel}`}>Ghi chú</h2>
          {giftWrap && (
            <p data-testid="order-gift-wrap" className="mt-2 break-words text-sm text-[color:var(--color-text-primary)]">
              {giftWrap.message ? fillCopy('order.giftWrapCard', { message: giftWrap.message }) : fillCopy('order.giftWrapNoCard')}
            </p>
          )}
          {customerOrderNote(o) && <p className="mt-2 whitespace-pre-line text-sm text-[color:var(--color-text-primary)]">{customerOrderNote(o)}</p>}
        </section>
      ) : (
        // Ghi chú cố định của hệ thống không phải lời khách viết: thay bằng nhãn.
        isSubscriptionOrder(o) && (
          <section className={`mt-4 p-4 order-9 max-md:mt-2 ${ui.card} ${mini.band}`}>
            <h2 className={`${ui.sectionTitle} ${mini.sectionLabel}`}>Đơn định kỳ</h2>
            <p className="mt-2 text-sm text-[color:var(--color-text-primary)]">Đơn này tự đặt theo lịch bạn đã chọn.</p>
          </section>
        )
      )}

          {/* Phần phụ sau mua (W47): mời theo dõi OA, hỏi cảm nhận, mua lại định kỳ, nhựa đã giảm, mời bạn — nằm DƯỚI Sản phẩm và Thanh toán. */}
          <div className="order-10 max-md:px-4 max-md:empty:hidden"><FollowOaPrompt /></div>
          <OrderCsatCard
            order={o}
            onSupport={() => {
              const support = document.getElementById('order-support');
              // `SupportContact` không vẽ gì khi số liên hệ đang tải hay không có kênh nào: không cuộn tới khối rỗng.
              if (!support?.firstElementChild) return false;
              revealReviewTarget(support, null);
              return true;
            }}
            className={`order-10 mt-2 p-4 md:mt-4 ${ui.card} ${mini.band}`}
          />
          <OrderRefillShortcut
            delivered={o.status === 'DELIVERED'}
            refillOn={refillFirstOn(cfgQ.data)}
            slugs={o.items.filter((it) => !it.isGift).map((it) => it.productSlug)}
            className={`order-10 mt-2 p-4 md:mt-4 ${ui.card} ${mini.band}`}
            titleClassName={`${ui.sectionTitle} ${mini.sectionLabel}`}
          />
          <div className="order-10 max-md:px-4 max-md:empty:hidden">
            {eco && <OrderEcoImpactCard impact={eco} />}
            {/* Thẻ nhựa đã giảm đã có nút gửi link mời: không thêm dòng mời thứ hai, chờ thẻ trả lời rồi mới quyết. */}
            <OrderSecondOrderInvite
              order={o}
              fallback={
                o.status === 'DELIVERED' && inviteLandingOn(cfgQ.data) && !eco && !(ecoAsked && ecoQ.isPending) ? (
                  <p className={`mt-4 p-4 text-sm ${ui.card}`}>
                    {fillCopy('order.journey.inviteLead')}{' '}
                    <Link href={MISSION_PATHS.web.invite} className="inline-flex min-h-11 items-center font-semibold text-[color:var(--color-text-brand)] underline">
                      {fillCopy('invite.title')}
                    </Link>
                  </p>
                ) : null
              }
            />
          </div>
          {/* Thứ tự đọc của trình đọc màn hình theo DOM: nút thao tác đứng sau Thanh toán như chỗ nó hiện ở điện thoại; từ lg `order-first` đưa lên đầu cột phải. */}
          <div className="order-[13] lg:order-first">
            <OrderActions order={o} plan={plan} note={payNote} />
          </div>
          {/* Đích cuộn của 👎 ở thẻ "Đơn này thế nào?" khi chat chưa mở. */}
          <div id="order-support" tabIndex={-1} className="order-[14] mt-4 px-4 outline-none md:px-0">
            <SupportContact orderCode={o.code} />
          </div>
        </div>
      </div>
    </Shell>
  );
}

type AddressNotice = { tone: 'ok' | 'error'; text: string };
type EditableOrder = OrderDetailDTO & { canEdit?: boolean; shippingAddress?: ShippingAddressSnapshot | null };

/**
 * Địa chỉ nhận ở cuối thẻ Vận chuyển (W47). `onEdit`: lối "Sửa" duy nhất của việc sửa địa chỉ và ghi chú (máy chủ báo `canEdit`); `notice`: câu báo của lần
 * sửa vừa rồi. Đơn đại lý giao theo hợp đồng nên snapshot chỉ có `note`; không có gì thì không vẽ.
 */
function AddressBlock({ order: o, onEdit, notice }: { order: OrderDetailDTO; onEdit?: () => void; notice?: AddressNotice | null }) {
  const addr = o.shippingAddress;
  const line = addressLine(addr);
  const contact = [addr?.recipient, addr?.phone].filter(Boolean).join(' · ');
  if (!contact && !line && !addr?.note) return null;

  return (
    <div data-testid="order-address">
      <div className="flex items-center justify-between gap-2">
        <h3 className={`${ui.sectionTitle} ${mini.sectionLabel}`}>Địa chỉ giao hàng</h3>
        {onEdit && (
          <button
            type="button"
            data-testid="order-edit-open"
            aria-label={orderEditLinkAria(o.code)}
            onClick={onEdit}
            className={`${ui.btnText} -my-2 text-[color:var(--color-text-brand)]`}
          >
            {ORDER_EDIT_COPY.link}
          </button>
        )}
      </div>
      <div className="mt-2 space-y-1 text-sm">
        {contact && <p className="font-medium text-[color:var(--color-text-primary)]">{contact}</p>}
        {line && <p className="text-[color:var(--color-text-primary)]">{line}</p>}
        {!contact && !line && addr?.note && <p className="text-[color:var(--color-text-primary)]">{addr.note}</p>}
      </div>
      {notice && (
        <p
          role={notice.tone === 'error' ? 'alert' : 'status'}
          data-testid="order-edit-notice"
          className={`mt-2 text-sm ${notice.tone === 'error' ? 'text-danger-fg' : 'text-success-fg'}`}
        >
          {notice.text}
        </p>
      )}
    </div>
  );
}

/** Cùng khoá với khối Hoàn tiền: đơn REFUNDED còn khoản chuyển khoản chưa xong thì "Đang hoàn tiền". Mini App không có dòng này nên chỉ hiện ở máy tính. */
function PaymentStatusRow({ order: o }: { order: OrderDetailDTO }) {
  const refunds = useQuery({
    queryKey: ['my-refunds', o.id],
    queryFn: () => fetchMyRefunds(o.id!),
    enabled: !!o.id && o.paymentStatus === 'REFUNDED',
    retry: 0,
  });
  return <Row label="Tình trạng" value={orderPaymentStatusLabel(o, refunds.data)} />;
}

function Row({ label, value, positive, valueTone }: { label: string; value: string; positive?: boolean; valueTone?: 'success' }) {
  return (
    <div className={`flex justify-between gap-3 ${positive ? 'text-success-fg' : 'text-[color:var(--color-text-primary)]'}`}>
      <span className={positive ? '' : 'text-[color:var(--color-text-secondary)] max-md:text-[color:var(--color-text-tertiary)]'}>{label}</span>
      <span className={`text-right tabular-nums max-md:font-semibold ${valueTone === 'success' ? 'text-success-fg' : ''}`}>{value}</span>
    </div>
  );
}

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <main className={`${PAGE_NARROW} py-6 max-md:px-0 max-md:py-0 lg:max-w-none`}>
      <PageHeader title={title} subtitle={subtitle} subtitleClassName="md:text-sm" backHref="/tai-khoan/don-hang" backLabel="Đơn hàng của tôi" />
      <div className="mt-3 max-md:mt-0 max-md:flex max-md:flex-col max-md:pb-6">{children}</div>
    </main>
  );
}

/** Dòng thời gian một khối (cờ orders.timeline_v2_enabled) thay thanh 4 bước và hành trình chi tiết trong thẻ Vận chuyển; báo `order_timeline_viewed` mỗi lần đơn đổi trạng thái. */
function OrderJourney({ status, hasCarrierEvents, children }: { status: string; hasCarrierEvents: boolean; children: ReactNode }) {
  useEffect(() => {
    trackWebEvent('order_timeline_viewed', { status, hasCarrierEvents });
  }, [status, hasCarrierEvents]);
  return <div data-testid="order-journey">{children}</div>;
}
