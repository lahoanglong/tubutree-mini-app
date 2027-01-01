'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Check, Copy } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { displayProvinceName } from '@tubutree/app-core/province-display';
import type { GuestRefundStatus } from '@tubutree/shared-types';
import { BANK_DEADLINE_EXPIRED, BANK_DEADLINE_LEAD, BANK_DEADLINE_TAIL, COD_SWITCH_DONE } from '@tubutree/app-core/bank-payment-copy';
import { orderDeliveryEtaLabel } from '@tubutree/app-core/shipping-eta';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import { CodSwitchAction } from '@/components/orders/cod-switch-action';
import { GuestCancelAction } from '@/components/orders/guest-cancel-action';
import { GuestReorderNoteBox } from '@/components/orders/guest-reorder-note';
import { OrderTimelineTracker } from '@/components/orders/order-timeline-tracker';
import { ConsultButton, useOrderingPaused } from '@/components/ordering-pause';
import { DesktopLines, MobileItems, NO_LINE_FIX, Row, type CheckoutLineView } from '@/components/checkout/checkout-lines';
import { OrderZaloFriend } from '@/components/checkout/order-zalo';
import { AuthLoading } from '@/components/login-required';
import { PageHeader } from '@/components/ui/page-header';
import { mini } from '@/components/order-mobile/mobile-ui';
import { useAuthPhase } from '@/lib/auth-phase';
import { usePublicConfig } from '@/lib/use-public-config';
import { ApiError } from '@/lib/client-api';
import { copyText } from '@/lib/copy-text';
import { actionErrorText } from '@/lib/error-text';
import { formatDate, formatDateTime } from '@/lib/format-date';
import { formatVnd } from '@/lib/format-vnd';
import { ui } from '@/lib/guest-ui';
import { customerPaymentMethodLabel, orderDetailHref, orderStatusLabel } from '@/lib/order-view';
import { loginHref } from '@/lib/return-to';
import { guestReorder, guestSwitchToCod, guestTrackOrder } from '@/lib/guest-checkout/api';
import { guestCopy } from '@/lib/guest-checkout/copy';
import { useGuestOrderClaim } from '@/lib/guest-checkout/claim';
import { prefillGuestDraft } from '@/lib/guest-checkout/draft';
import { guestOrderMilestones } from '@/lib/guest-checkout/milestones';
import { readSavedRecipient } from '@/lib/guest-checkout/saved-recipient';
import { guestBankHref, guestTrackHref, hashTrackingKey, savedGuestOrderKey, wasJustPlaced } from '@/lib/guest-checkout/keys';
import { GuestInviteCard } from '@/components/referral/guest-invite-card';
import { useGuestCartFlag } from '@/lib/guest-cart/flag';
import { addReorderLines, saveGuestReorderNote, type GuestReorderNote } from '@/lib/guest-cart/reorder';
import { useRemaining } from '@/lib/use-remaining';
import { GuestHotlineLink, GuestReturnCancelNote, GuestSupportLink } from '../guest-support-link';

const REFUND_COPY = {
  WAITING_CALL: { title: 'refundWaitingTitle', body: 'refundWaitingCall' },
  WAITING_CHOICE: { title: 'refundWaitingTitle', body: 'refundWaitingChoice' },
  SENDING: { title: 'refundSendingTitle', body: 'refundSending' },
  DONE: { title: 'refundDoneTitle', body: 'refundDone' },
  DONE_WALLET: { title: 'refundDoneTitle', body: 'refundDoneWallet' },
} as const satisfies Record<GuestRefundStatus, object>;

// Form và mã nén ảnh chỉ cần khi đơn đã giao còn món để đánh giá: tách khỏi lần tải đầu của trang theo dõi.
const GuestOrderReviews = dynamic(() => import('@/components/orders/guest-order-reviews').then((m) => m.GuestOrderReviews), { ssr: false });

function readCode(raw: string | undefined): string {
  try {
    return decodeURIComponent(raw ?? '').trim();
  } catch {
    return '';
  }
}

/** Khoá ở phần `#k=` (đọc ở trình duyệt, không đi lên máy chủ); không có thì dùng khoá đã lưu khi đặt trên chính trình duyệt này. */
function useTrackingKey(code: string): string | null | undefined {
  const [key, setKey] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const read = () => setKey(hashTrackingKey(window.location.hash) ?? (code ? savedGuestOrderKey(code) : null));
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, [code]);
  return key;
}

/**
 * Theo dõi đơn đặt không đăng nhập (`/don/<mã>#k=<khoá>`): trạng thái kèm các mốc có giờ (Đã đặt, Đã xác nhận, Đang giao, Hoàn tất), món, tiền,
 * SĐT che 4 số giữa, chỉ phường và tỉnh, nút nhắn Zalo cho Tubu chép sẵn mã đơn (không SĐT, không khoá), và lời mời kết bạn Zalo Tubu Tree khi
 * máy chủ báo `zaloFriendCard` (khách đồng ý nhận tin ở đơn này mà MSS chưa nhắn được như bạn bè). Sai mã, sai khoá
 * hay đường dẫn hết hạn đều ra cùng một câu. Khách đăng nhập Zalo trên trình duyệt này thì đơn về tài khoản và trang dẫn sang Đơn của tôi.
 */
export default function GuestOrderPage() {
  const params = useParams<{ code: string }>();
  const code = readCode(params?.code);
  const key = useTrackingKey(code);
  const phase = useAuthPhase();
  const claimed = useGuestOrderClaim(phase === 'authenticated');
  const guestCart = useGuestCartFlag();
  const cfg = usePublicConfig();
  // Đã tắt mua không đăng nhập: đơn đặt rồi vẫn xem được, chỉ bỏ các lối mở việc mới (tra cứu, mua lại).
  const guestOff = (cfg as { webGuestCheckoutEnabled?: boolean }).webGuestCheckoutEnabled === false;
  const qc = useQueryClient();
  const [codSwitched, setCodSwitched] = useState(false);
  const q = useQuery({
    queryKey: ['guest-order', code, key],
    queryFn: () => guestTrackOrder(code, key!),
    enabled: !!code && !!key,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
    refetchInterval: 60_000,
  });
  const o = q.data;

  let body: React.ReactNode;
  if (key === undefined || (q.isPending && !!key)) {
    body = (
      <div className="px-4 md:px-0">
        <AuthLoading />
      </div>
    );
  } else if (!key || (q.isError && q.error instanceof ApiError && q.error.status === 404)) {
    body = (
      <div data-testid="guest-order-not-found" className="px-4 py-12 text-center md:px-0">
        <p className="text-[color:var(--color-text-secondary)]">{guestCopy('notFound')}</p>
        {/* Mất đường dẫn hay đường dẫn hết hạn: tra lại bằng mã đơn (điền sẵn) + SĐT đặt hàng. */}
        <div className="mt-4 flex flex-col items-center gap-2">
          {!guestOff && (
            <Link href={code ? `/don?ma=${encodeURIComponent(code)}` : '/don'} data-testid="guest-order-lookup-link" className={ui.btnPrimary}>
              {guestCopy('lookupFromNotFound')}
            </Link>
          )}
          <Link href="/" className={ui.btnSecondary}>
            Về trang chủ
          </Link>
        </div>
      </div>
    );
  } else if (q.isError || !o) {
    body = (
      <p role="alert" className={`px-4 py-12 text-center md:px-0 ${ui.error}`}>
        Chưa tải được đơn hàng.{' '}
        <button type="button" onClick={() => void q.refetch()} className="font-semibold underline">
          Thử lại
        </button>
      </p>
    );
  } else {
    const steps = guestOrderMilestones(o);
    const items: CheckoutLineView[] = o.items.map((it, i) => ({
      id: `${i}`,
      productName: it.isGift ? `${it.productName} (quà 0đ)` : it.productName,
      variationName: it.variationName ?? '',
      quantity: it.quantity,
      unitPrice: it.unitPrice,
      total: it.total,
      thumbnail: null,
    }));
    // Ngày giao dự kiến: chỉ khi máy chủ nói đơn đủ điều kiện (đơn Tubu giao, không xử lý tay, không món đặt trước); API cũ không trả thì không hiện.
    const etaLabel = o.etaEligible === true ? orderDeliveryEtaLabel(cfg.shippingEta, { status: o.status, createdAt: o.createdAt }) : null;
    const siblingHref = (sib: string) => {
      const saved = savedGuestOrderKey(sib);
      if (saved) return guestTrackHref(sib, saved);
      return guestOff ? null : `/don?ma=${encodeURIComponent(sib)}`;
    };
    const awaitingTransfer = o.paymentMethod === 'BANK_TRANSFER' && o.status === 'PENDING_PAYMENT' && o.paymentStatus !== 'PAID';
    // Web cũ hơn API có thể nhận trạng thái chưa biết: bỏ khối, vẫn còn khối liên hệ cuối trang.
    const refund = o.refundStatus ? REFUND_COPY[o.refundStatus] : undefined;
    // Mua lại vào giỏ khách: chỉ khi chưa đăng nhập (đã đăng nhập thì Mua lại nằm ở Đơn của tôi) và giỏ khách đang bật.
    const canReorder = (o.status === 'DELIVERED' || o.status === 'CANCELLED') && phase === 'guest' && guestCart.enabled && !guestOff;
    // Mời bạn: lúc vừa đặt xong (ở tab này) và khi đơn đã giao. Còn chờ chuyển khoản thì trang chỉ có một việc là trả tiền.
    const canInvite =
      phase === 'guest' &&
      (o.status === 'DELIVERED' || (o.status !== 'CANCELLED' && o.status !== 'RETURNED' && !awaitingTransfer && wasJustPlaced(o.code)));
    body = (
      <div className="space-y-2 md:space-y-3">
        {claimed !== null && claimed > 0 && (
          <p role="status" data-testid="guest-order-claimed" className="flex flex-wrap items-center gap-x-1 rounded-control bg-success-bg px-3 py-1 text-sm text-success-fg">
            {guestCopy('claimed')}
            <Link href={orderDetailHref(o.code)} className="inline-flex min-h-11 items-center font-semibold underline">
              {guestCopy('claimedLink')}
            </Link>
          </p>
        )}
        <section className={`p-4 ${ui.card} ${mini.band}`} aria-labelledby="guest-order-status">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="guest-order-status" className={`${ui.sectionTitle} ${mini.sectionLabel}`}>
              {orderStatusLabel(o.status)}
            </h2>
            <span className="text-caption tabular-nums text-[color:var(--color-text-tertiary)]">{o.code}</span>
          </div>
          <div className="mt-3">
            <OrderTimelineTracker steps={steps} layout="journey" />
          </div>
          {awaitingTransfer && key && <TransferCta href={guestBankHref(o.code, key)} deadline={o.paymentDeadline ?? null} />}
          {o.codSwitchable && !codSwitched && (
            <CodSwitchAction
              total={o.total}
              switchToCod={() => guestSwitchToCod(o.code, key)}
              onSettled={(result) => {
                if (result === 'switched') setCodSwitched(true);
                void q.refetch();
                void qc.invalidateQueries({ queryKey: ['bank-qr', o.code] });
              }}
              className="mt-2"
            />
          )}
          {codSwitched && (
            <p role="status" data-testid="cod-switch-done" className="mt-3 rounded-control bg-success-bg px-3 py-2 text-sm text-success-fg">
              {COD_SWITCH_DONE}
            </p>
          )}
          <GuestCancelAction
            code={o.code}
            available={o.cancellable === true}
            awaitingTransfer={awaitingTransfer}
            othersRemain={o.siblings?.some((sb) => sb.status !== 'CANCELLED') ?? false}
            onCancelled={(order) => {
              qc.setQueryData(['guest-order', code, key], order);
              void qc.invalidateQueries({ queryKey: ['bank-qr', o.code] });
            }}
            onStale={() => void q.refetch()}
          />
          {canReorder && <GuestReorderButton code={o.code} trackingKey={key} quick={o.quickReorder === true} />}
        </section>

        {refund && (
          <section data-testid="guest-order-refund" className={`p-4 ${ui.card} ${mini.band}`} aria-labelledby="guest-order-refund-title">
            <h2 id="guest-order-refund-title" className={`${ui.sectionTitle} ${mini.sectionLabel}`}>
              {guestCopy(refund.title)}
            </h2>
            <p className="mt-2 text-sm text-[color:var(--color-text-secondary)]">{guestCopy(refund.body)}</p>
            <GuestHotlineLink testId="guest-order-refund-hotline" />
            <GuestSupportLink code={o.code} className="mt-3" />
          </section>
        )}

        {(o.reviews?.length ?? 0) > 0 && !claimed && (
          <GuestOrderReviews code={o.code} trackingKey={key} deliveredAt={o.deliveredAt} items={o.reviews!} onSettled={() => void q.refetch()} />
        )}

        {o.zaloFriendCard && (
          <section data-testid="guest-order-zalo-friend" className={`p-4 ${ui.card} ${mini.band}`} aria-label="Zalo Tubu Tree">
            <OrderZaloFriend code={o.code} from="order_detail" />
          </section>
        )}

        <section className={`p-4 ${ui.card} ${mini.band}`} aria-label="Sản phẩm trong đơn">
          <MobileItems items={items} shipments={null} splitNote={null} fix={NO_LINE_FIX} />
          <DesktopLines items={items} shipments={null} fix={NO_LINE_FIX} />
          <div className="mt-3 border-t border-[var(--color-border-subtle)] pt-2">
            <Row label="Tạm tính" value={formatVnd(o.subtotal)} />
            {o.discount > 0 && <Row label="Giảm giá" value={`-${formatVnd(o.discount)}`} green />}
            <Row label="Phí vận chuyển" value={o.shippingFee === 0 ? 'Miễn phí' : formatVnd(o.shippingFee)} valueGreen={o.shippingFee === 0} />
            <Row label="Thanh toán" value={customerPaymentMethodLabel(o.paymentMethod)} />
          </div>
          <div className="mt-3 flex justify-between border-t border-[var(--color-border-subtle)] pt-3 font-bold text-[color:var(--color-text-primary)]">
            <span>Tổng cộng</span>
            <span className="tabular-nums">{formatVnd(o.total)}</span>
          </div>
        </section>

        {canInvite && o.inviteOffer && <GuestInviteCard code={o.code} trackingKey={key} offer={o.inviteOffer} />}

        <section className={`p-4 ${ui.card} ${mini.band}`} aria-label="Giao hàng">
          <Row label={guestCopy('receiver')} value={<span data-testid="guest-order-phone">{o.phoneMasked}</span>} />
          <Row label={guestCopy('area')} value={[o.area.ward, displayProvinceName(o.area.province ?? '')].filter(Boolean).join(', ')} />
          {etaLabel && <Row label={guestCopy('eta')} value={<span data-testid="guest-order-eta">{etaLabel}</span>} />}
          {o.shippingPartner && <Row label={guestCopy('carrier')} value={o.shippingPartner} />}
          {o.shippingCode && <Row label={guestCopy('waybill')} value={<span data-testid="guest-order-waybill" className="tabular-nums">{o.shippingCode}</span>} />}
        </section>

        {(o.siblings?.length ?? 0) > 0 && (
          <section data-testid="guest-order-siblings" className={`p-4 ${ui.card} ${mini.band}`} aria-labelledby="guest-order-siblings-title">
            <h2 id="guest-order-siblings-title" className={`${ui.sectionTitle} ${mini.sectionLabel}`}>
              {guestCopy('siblingsTitle')}
            </h2>
            <p className="mt-1 text-sm text-[color:var(--color-text-secondary)]">{guestCopy('siblingsNote')}</p>
            <ul className="mt-1 space-y-1 text-sm">
              {o.siblings.map((sb) => (
                <li key={sb.code} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {/* Khoá theo dõi trình duyệt tạo lúc đặt mở được mọi đơn cùng lần đặt; khoá ký từ tra cứu mã + SĐT hay từ tin Zalo chỉ mở đúng một đơn.
                        Nên chỉ link thẳng khi trình duyệt này còn giữ khoá của đơn đó, không thì mời tra lại bằng mã + SĐT (mã điền sẵn). */}
                    {siblingHref(sb.code) ? (
                      <Link href={siblingHref(sb.code)!} className="inline-flex min-h-11 items-center font-semibold tabular-nums text-forest-700 underline">
                        {sb.code}
                      </Link>
                    ) : (
                      <span className="font-semibold tabular-nums">{sb.code}</span>
                    )}{' '}
                    · {orderStatusLabel(sb.status)}
                  </span>
                  <span className="font-semibold tabular-nums text-stone-900">{formatVnd(sb.total)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className={`p-4 ${ui.card} ${mini.band} space-y-3`}>
          <CopyOrderCode code={o.code} />
          <CopyTrackLink code={o.code} trackingKey={key} />
          {o.expiresAt && <p className="text-caption text-[color:var(--color-text-tertiary)]">{guestCopy('expires', { date: formatDate(o.expiresAt) })}</p>}
          {phase !== 'authenticated' && (
            <p className="text-sm">
              <Link href={loginHref(`/don/${encodeURIComponent(o.code)}`)} data-testid="guest-order-claim-link" className="flex min-h-11 items-center font-semibold text-[color:var(--color-text-brand)] underline">
                {guestCopy('claimLink')}
              </Link>
            </p>
          )}
          <p className="text-caption text-[color:var(--color-text-secondary)]">{guestCopy('placedNote')}</p>
        </section>

        {/* Khối hoàn tiền đã có đúng nút nhắn và hotline này. */}
        {!refund && (
          <section className={`p-4 ${ui.card} ${mini.band}`} aria-labelledby="guest-order-support">
            <h2 id="guest-order-support" className={`${ui.sectionTitle} ${mini.sectionLabel}`}>
              {fillCopy('support.title')}
            </h2>
            <GuestReturnCancelNote />
            <GuestSupportLink code={o.code} className="mt-3" />
          </section>
        )}
      </div>
    );
  }

  return (
    <main className="mx-auto w-full max-w-3xl md:px-6 md:py-6">
      <PageHeader title={guestCopy('trackTitle')} />
      <div className="mt-2 pb-6 md:pb-0">{body}</div>
    </main>
  );
}

/**
 * Nút mở mã QR, kèm hạn nếu đơn có hạn vài giờ (đơn hoa): khách vãng lai không có tin nhắc trong app nên phải thấy hạn ngay ở trang đơn. Quá hạn thì
 * chỉ còn câu báo, như trang mã QR.
 */
function TransferCta({ href, deadline }: { href: string; deadline: string | null }) {
  const remaining = useRemaining(deadline);
  if (remaining.expired) {
    return (
      <p data-testid="guest-order-deadline" className="mt-3 text-sm font-medium text-danger-fg">
        {BANK_DEADLINE_EXPIRED}
      </p>
    );
  }
  return (
    <>
      {deadline && (
        <p data-testid="guest-order-deadline" className="mt-3 text-sm text-[color:var(--color-text-secondary)]">
          {BANK_DEADLINE_LEAD} <b className="tabular-nums">{formatDateTime(deadline)}</b> {BANK_DEADLINE_TAIL}{' '}
          <span className="font-semibold text-[color:var(--color-text-primary)]">{remaining.text}</span>
        </p>
      )}
      <Link href={href} className={`mt-3 w-full ${ui.btnPrimary}`}>
        Mở mã QR chuyển khoản
      </Link>
    </>
  );
}

/**
 * "Mua lại đơn này": máy chủ trả các món còn bán (kẹp theo tồn kho), trình duyệt thêm vào giỏ khách rồi sang /gio-hang, nơi báo món bị bỏ.
 * Không món nào vào giỏ thì ở lại trang và báo ngay dưới nút. `quick` (cờ web.guest_reorder_enabled): nút tên "Đặt lại đơn này"; máy đã đặt đơn
 * nhận thêm địa chỉ, điền sẵn vào biểu mẫu thanh toán của tab này.
 */
function GuestReorderButton({ code, trackingKey, quick }: { code: string; trackingKey: string; quick: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ note: GuestReorderNote } | { error: string } | null>(null);
  const paused = useOrderingPaused();
  // Ref: hai cú chạm cùng khung hình chưa kịp vẽ lại thì state `busy` còn cũ, món sẽ bị cộng hai lần.
  const pending = useRef(false);

  const run = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setResult(null);
    try {
      const dto = await guestReorder(code, trackingKey);
      const out = addReorderLines(dto);
      if (out.kind === 'added') {
        prefillGuestDraft(dto.address, readSavedRecipient());
        if (out.note) saveGuestReorderNote(out.note);
        router.push('/gio-hang');
        return;
      }
      setResult(out.kind === 'none' ? { note: out.note } : { error: guestCopy('reorderFailed') });
    } catch (e) {
      setResult({ error: actionErrorText(e) });
    }
    pending.current = false;
    setBusy(false);
  };

  if (paused) {
    return (
      <div className="mt-3">
        <ConsultButton fullWidth />
      </div>
    );
  }
  return (
    <div className="mt-3 space-y-2">
      <button type="button" data-testid="guest-reorder" disabled={busy} onClick={() => void run()} className={`${ui.btnPrimary} w-full`}>
        {guestCopy(busy ? 'reorderBusy' : quick ? 'reorderQuickCta' : 'reorderCta')}
      </button>
      {result && 'note' in result && <GuestReorderNoteBox note={result.note} title={guestCopy('reorderNone')} testId="guest-reorder-none" />}
      {result && 'error' in result && (
        <p role="alert" data-testid="guest-reorder-error" className={`text-center text-sm ${ui.error}`}>
          {result.error}
        </p>
      )}
    </div>
  );
}

/** Chép riêng mã đơn: khách vãng lai chỉ có mã này (cùng SĐT) để tra lại đơn ở /don khi mất đường dẫn. */
function CopyOrderCode({ code }: { code: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'fail'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), state === 'done' ? 2000 : 4000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <div>
      <button type="button" data-testid="guest-order-copy-code" onClick={async () => setState((await copyText(code)) ? 'done' : 'fail')} className={`${ui.btnSecondary} w-full gap-2`}>
        {state === 'done' ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
        {guestCopy(state === 'done' ? 'codeCopied' : 'copyCode')} <span className="tabular-nums">{code}</span>
      </button>
      <p aria-live="polite" className={state === 'fail' ? 'mt-1 text-caption text-danger-fg' : 'sr-only'}>
        {state === 'fail' ? guestCopy('codeCopyFailed', { code }) : ''}
      </p>
    </div>
  );
}

/**
 * Chép đường dẫn theo dõi đầy đủ (có phần #k=) dựng từ mã và khoá, không chép URL đang mở: quay về từ đăng nhập thì URL không còn #k=
 * (khoá lấy từ bộ nhớ trình duyệt), chép nguyên URL đó sang máy khác sẽ không mở được đơn. Chép lỗi thì nói cách giữ.
 */
function CopyTrackLink({ code, trackingKey }: { code: string; trackingKey: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'fail'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), state === 'done' ? 2000 : 4000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <div>
      <button
        type="button"
        data-testid="guest-order-copy-link"
        onClick={async () => setState((await copyText(`${window.location.origin}${guestTrackHref(code, trackingKey)}`)) ? 'done' : 'fail')}
        className={`${ui.btnSecondary} w-full gap-2`}
      >
        {state === 'done' ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
        {guestCopy(state === 'done' ? 'copied' : 'copyLink')}
      </button>
      <p aria-live="polite" className={state === 'fail' ? 'mt-1 text-caption text-danger-fg' : 'sr-only'}>
        {state === 'fail' ? guestCopy('copyFailed') : state === 'done' ? guestCopy('copied') : ''}
      </p>
    </div>
  );
}
