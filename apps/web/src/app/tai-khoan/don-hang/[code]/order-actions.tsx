'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Clock, XCircle } from 'lucide-react';
import { fillCopy } from '@tubutree/app-core/shop-copy';
import type { OrderActionKind, OrderActionPlan } from '@tubutree/app-core/commerce/order-tracking';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  cancelOrder,
  fetchMyRefunds,
  fetchMyReturns,
  formatVnd,
  type OrderDetailDTO,
  type ReturnRequestDTO,
} from '@/lib/shop-client';
import { bankPaymentHref } from '@/lib/order-view';
import { reviewHref } from '@/lib/reviews-client';
import { openProductSlug } from '@tubutree/app-core/api/orders';
import { ui } from '@/lib/guest-ui';
import { mini } from '@/components/order-mobile/mobile-ui';
import { OrderActionBar } from '@/components/orders/order-action-bar';
import { BottomSheet } from '@/components/mini/bottom-sheet';
import { SupportSheetBody } from '@/components/support-sheet';
import { Sheet } from '@/components/ui/sheet';
import { MD_DOWN, useMediaQuery } from '@/lib/use-media-query';
import { invalidateBalances } from '@/lib/balances';
import {
  EMPTY_BANK,
  bankDetailsError,
  cancelRefundMode,
  destinationBody,
  refundOfReturn,
  refundStatusText,
  returnLinesText,
  returnStatusLabel,
  type MyRefund,
  type RefundBankInput,
  type RefundMethodChoice,
} from '@/lib/refund-rules';
import type { OrderItemView } from '@tubutree/app-core/api/orders';
import Link from 'next/link';
import { useReorder } from '@/components/reorder/use-reorder';
import { orderReorderTarget, targetLines } from '@/components/reorder/reorder-types';
import { reorderText } from '@/lib/home-text';
import { RefundDestinationPicker } from './refund-destination-picker';
import { RefundDestinationControl } from './order-refunds';
import { ReturnRequestForm } from './return-request-form';
import { CancelReasonPicker } from './cancel-reason-picker';
import { cancelReasonBody, type CancelReasonCode } from '@tubutree/app-core/cancel-reasons';
import { actionErrorText } from '@/lib/error-text';
import { serverRejectedState } from '@/lib/server-rejected-state';
import { settleWithin } from '@/lib/settle-within';

const CANCEL_TITLE = 'Bạn muốn huỷ đơn này?';
const CANCEL_NOTE = 'Đơn đã huỷ không thể khôi phục lại.';

/**
 * Việc khách tự làm được trên đơn, theo kế hoạch nút của app-core (`orderActionPlan`): một nút chính theo trạng thái, phần còn lại
 * vào "Thêm thao tác"; hủy (khi còn kịp, đơn đã trả tiền thì chọn nơi nhận tiền hoàn), mua lại, đánh giá, đổi/trả theo dòng và số lượng.
 * Kế hoạch chỉ quyết định việc BÀY nút nào; BE vẫn kiểm lại và lời từ chối của BE (quá hạn đổi/trả, đã có yêu cầu…) hiện nguyên văn.
 */
export function OrderActions({
  order: o,
  plan,
  note = null,
}: {
  order: OrderDetailDTO;
  plan: OrderActionPlan;
  /** Dòng nhỏ trên nút chính: "Còn 2 giờ 05 phút để thanh toán". */
  note?: string | null;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const isPhone = useMediaQuery(MD_DOWN);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnKey, setReturnKey] = useState(0);
  const [returnSent, setReturnSent] = useState(false);
  // Lời máy chủ từ chối yêu cầu đổi/trả. Form tự hiện lời này; ở đây giữ thêm một bản để còn trên màn khi form bị gỡ (đơn vừa sang RETURNED).
  const [returnError, setReturnError] = useState<string | null>(null);
  const [contactOpen, setContactOpen] = useState(false);
  const reorder = useReorder({ navigateToCart: true });
  const reorderTap = useRef(false);
  // Thêm đủ thì hook đã sang giỏ; còn món không thêm được thì ở lại đây nêu tên món đó.
  const [reorderNotice, setReorderNotice] = useState<{ text: string; added: boolean } | null>(null);
  const [cancelMethod, setCancelMethod] = useState<RefundMethodChoice>('WALLET');
  const [cancelBank, setCancelBank] = useState<RefundBankInput>(EMPTY_BANK);
  const [cancelTouched, setCancelTouched] = useState(false);
  const [cancelReason, setCancelReason] = useState<CancelReasonCode | null>(null);
  const [cancelReasonText, setCancelReasonText] = useState('');
  const keepOrderRef = useRef<HTMLButtonElement>(null);
  const cancelNoticeRef = useRef<HTMLParagraphElement>(null);
  const barFocusRef = useRef<(() => void) | null>(null);
  const restoreFocus = useRef(false);

  const delivered = o.status === 'DELIVERED';
  const showsReturns = delivered || o.status === 'RETURNED';
  const refundMode = cancelRefundMode({ paymentMethod: o.paymentMethod, paymentStatus: o.paymentStatus ?? 'UNPAID' });
  const cancelBankError = refundMode === 'choose' && cancelMethod === 'BANK' ? bankDetailsError(cancelBank) : null;

  const returnsQ = useQuery({ queryKey: ['my-returns'], queryFn: fetchMyReturns, enabled: showsReturns, retry: 0 });
  // Giữ nguyên danh tính giữa các lần vẽ: form đổi/trả suy số "còn trả được" từ mảng này.
  const orderReturns = useMemo<ReturnRequestDTO[]>(() => (o.id ? (returnsQ.data ?? []).filter((r) => r.orderId === o.id) : []), [returnsQ.data, o.id]);
  // Cùng khoá với khối Hoàn tiền (OrderRefunds): thẻ đổi/trả nói nơi nhận theo khoản hoàn thật (khách có thể đã đổi sang Ví).
  const refundsQ = useQuery({
    queryKey: ['my-refunds', o.id],
    queryFn: () => fetchMyRefunds(o.id!),
    enabled: !!o.id && orderReturns.some((r) => r.status === 'APPROVED'),
    retry: 0,
  });

  // Khoá đồng bộ: `cancel.isPending` chỉ đổi sau lần vẽ kế, hai cú bấm "Huỷ đơn" sát nhau sẽ gửi hai lần.
  const cancelingRef = useRef(false);
  // Lời lỗi giữ ở state riêng: `cancel.isError` chỉ lật sau khi Promise của onError xong, tức sau lúc tải lại, mà lời máy chủ từ chối phải hiện ngay.
  const [cancelError, setCancelError] = useState<string | null>(null);
  const cancel = useMutation({
    mutationFn: ({ choose, reason }: { choose: boolean; reason: CancelReasonCode }) =>
      cancelOrder(o.code, choose ? destinationBody(cancelMethod, cancelBank) : undefined, cancelReasonBody(reason, cancelReasonText)),
    onSuccess: (cancelled) => {
      setConfirmCancel(false);
      // Gộp phản hồi huỷ vào đơn đang hiển thị ngay (dải trạng thái, hành trình, "Thanh toán ngay" đổi tức thì như Mini App) nhưng
      // giữ `items` cũ: phản hồi huỷ không kèm ảnh/tồn kho các dòng. Tải lại sau đó để có bản đầy đủ.
      qc.setQueryData<OrderDetailDTO>(['order', o.code], (old) => (old ? { ...old, ...cancelled, items: old.items } : old));
      void qc.invalidateQueries({ queryKey: ['order', o.code] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      void qc.invalidateQueries({ queryKey: ['my-refunds'] });
      invalidateBalances(qc);
    },
    onError: (e) => {
      setConfirmCancel(false);
      setCancelError(actionErrorText(e));
      // BE từ chối vì đơn vừa bàn giao vận chuyển (và đã đồng bộ trạng thái mới): tải lại để ẩn nút hủy.
      const orderRefreshed = qc.invalidateQueries({ queryKey: ['order', o.code] });
      // Cả khi chọn hoàn về ngân hàng: ô tài khoản đã bị `cancelBankError` chặn trước khi gửi, và máy chủ kiểm trạng thái đơn (400 "đã bàn giao") trước khi kiểm tài khoản.
      if (!serverRejectedState(e)) return undefined;
      // Đơn đã sang trạng thái khác (đã giao, máy khác vừa huỷ): danh sách đơn và khoản hoàn cũng đã cũ. Trả Promise để nút Huỷ đơn
      // giữ khoá tới khi dữ liệu mới về (tối đa 4 giây), kẻo sáng lại trên trạng thái cũ.
      return settleWithin(Promise.all([orderRefreshed, qc.invalidateQueries({ queryKey: ['orders'] }), qc.invalidateQueries({ queryKey: ['my-refunds'] })]));
    },
    onSettled: () => {
      cancelingRef.current = false;
    },
  });

  // Hộp xác nhận hủy thay chính nút "Hủy đơn" nên focus phải được dời theo: vào "Giữ đơn" (lựa chọn an toàn) khi mở, và khi đóng
  // về nút "Hủy đơn" (hoặc về dòng kết quả khi nút đã ẩn vì hủy xong). Chờ hết `isPending` vì kết quả hủy đến sau lúc hộp đóng.
  useEffect(() => {
    if (!confirmCancel) return;
    restoreFocus.current = true;
    keepOrderRef.current?.focus();
  }, [confirmCancel]);
  useEffect(() => {
    if (confirmCancel || cancel.isPending || !restoreFocus.current) return;
    restoreFocus.current = false;
    if (barFocusRef.current && !cancel.isSuccess) barFocusRef.current();
    else cancelNoticeRef.current?.focus();
  }, [confirmCancel, cancel.isPending, cancel.isSuccess, cancel.isError]);

  // Đã huỷ xong thì ẩn nút huỷ của kế hoạch cũ tới khi đơn tải lại; đang mở/đã gửi form đổi/trả thì ẩn nút đổi/trả.
  const hide = (k: OrderActionKind) => (k === 'cancel' && cancel.isSuccess) || (k === 'return' && (returnOpen || returnSent));
  const more = plan.more.filter((k) => !hide(k));
  const primary = plan.primary && hide(plan.primary) ? (more.shift() ?? null) : plan.primary;
  const shownPlan: OrderActionPlan = { ...plan, primary, more };
  // Lời từ chối hủy của BE và kết quả hủy phải còn trên màn dù đơn tải lại không còn việc gì để bấm.
  if (!primary && !showsReturns && !cancelError && !cancel.isSuccess && !returnError && !reorderNotice) return null;
  const returnMore = orderReturns.some((r) => r.status === 'APPROVED');
  const reorderAll = () => {
    // Đã thêm vào giỏ mà khách còn ở trang (giá đổi hoặc thiếu món): khoá chạm lại để không cộng đôi.
    if (reorderTap.current || reorderNotice?.added) return;
    reorderTap.current = true;
    setReorderNotice(null);
    const target = orderReorderTarget({ code: o.code, items: o.items as OrderItemView[] });
    const picks = targetLines(target).map((l) => ({ key: l.key, variationId: l.variationId, quantity: l.defaultQuantity }));
    void reorder
      .submit(target, picks)
      .then((s) => {
        if (s.hasProblems || s.priceChanged) setReorderNotice({ text: s.message, added: s.addedUnits > 0 });
      })
      .catch((e: unknown) => setReorderNotice({ text: actionErrorText(e), added: false }))
      .finally(() => {
        reorderTap.current = false;
      });
  };
  const onAction = (kind: OrderActionKind) => {
    setReturnError(null);
    if (kind === 'pay') {
      // Từ md khung QR nằm ngay trong trang: cuộn tới nó thay vì rời trang.
      const panel = isPhone ? null : document.getElementById('order-pay-panel');
      if (panel) {
        panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        // Cuộn xong mà focus còn ở nút thì người dùng bàn phím phải Tab ngược cả trang để tới mã QR.
        panel.focus({ preventScroll: true });
      } else router.push(bankPaymentHref(o.code));
    } else if (kind === 'cancel') {
      if (cancel.isPending) return;
      cancel.reset();
      setCancelError(null);
      setConfirmCancel(true);
    } else if (kind === 'contact') setContactOpen(true);
    else if (kind === 'reorder') reorderAll();
    else if (kind === 'return') {
      setReturnKey((k) => k + 1);
      setReturnOpen(true);
    } else {
      const item = o.items.find((it) => it.id === plan.reviewItemId);
      const slug = item ? openProductSlug(item) : null;
      if (slug) router.push(reviewHref(slug, o.id));
    }
  };
  const cancelFields = (
    <>
      <CancelReasonPicker
        code={cancelReason}
        onCode={setCancelReason}
        text={cancelReasonText}
        onText={setCancelReasonText}
        showError={cancelTouched}
      />
      {refundMode === 'choose' && (
        <div className={isPhone ? 'mt-3' : 'mt-3 rounded-control bg-[var(--color-bg-surface)] p-3'}>
          <RefundDestinationPicker
            method={cancelMethod}
            onMethod={setCancelMethod}
            bank={cancelBank}
            onBank={setCancelBank}
            bankError={cancelTouched ? cancelBankError : null}
            amountLabel={formatVnd(o.total)}
          />
        </div>
      )}
      {refundMode === 'wallet' && (
        <p id="cancel-refund" className="mt-2 text-sm text-[color:var(--color-text-primary)]">{`${formatVnd(o.total)} được hoàn ngay vào Ví Tubu.`}</p>
      )}
      {refundMode === 'unpaidTransfer' && (
        <p id="cancel-refund" role="note" className="mt-2 rounded-control border border-warning-fg bg-warning-bg p-3 text-sm text-warning-fg">
          Nếu bạn vừa chuyển khoản, Tubu có thể cần vài phút để ghi nhận — hãy chờ thêm thay vì huỷ. Tiền về sau khi huỷ vẫn được
          hoàn: bạn chọn nhận về Ví Tubu hoặc tài khoản ngân hàng ở chi tiết đơn.
        </p>
      )}
    </>
  );
  const keepButton = (
    <button ref={keepOrderRef} type="button" onClick={() => setConfirmCancel(false)} disabled={cancel.isPending} className={ui.btnPrimary}>
      Giữ đơn
    </button>
  );
  // Nút xác nhận đang giữ focus khi bấm: đang gửi dùng aria-disabled chứ không `disabled`, vì `disabled` làm Chromium thả focus về <body>.
  const confirmButton = (
    <button
      type="button"
      onClick={() => {
        if (cancelingRef.current || cancel.isPending) return;
        setCancelTouched(true);
        if (!cancelReason || cancelBankError) return;
        cancelingRef.current = true;
        cancel.mutate({ choose: refundMode === 'choose', reason: cancelReason });
      }}
      aria-busy={cancel.isPending || undefined}
      aria-disabled={cancel.isPending || undefined}
      className={`${ui.btnSecondary} border-danger-fg text-danger-fg`}
    >
      {cancel.isPending ? 'Đang huỷ…' : 'Huỷ đơn'}
    </button>
  );
  return (
    <section aria-label="Thao tác với đơn hàng" className={`mt-4 rounded-card border border-[color:var(--color-border-subtle)] bg-[var(--color-bg-surface)] p-4 shadow-card max-md:mt-2 max-md:py-0 lg:mt-0 ${mini.band}`}>
      {cancel.isSuccess && (
        <p ref={cancelNoticeRef} tabIndex={-1} role="status" className="mb-3 text-sm font-medium text-success-fg outline-none">
          Đã huỷ đơn hàng. Hàng, điểm và tiền đã dùng cho đơn này được hoàn lại theo quy định.
        </p>
      )}
      {cancelError && (
        <p ref={cancelNoticeRef} tabIndex={-1} role="alert" className={`mb-3 outline-none ${ui.error}`}>
          {cancelError}
        </p>
      )}

      {confirmCancel && !isPhone ? (
        <div
          role="alertdialog"
          aria-labelledby="cancel-title"
          aria-describedby={refundMode === 'wallet' || refundMode === 'unpaidTransfer' ? 'cancel-note cancel-refund' : 'cancel-note'}
          className="rounded-control border border-danger-fg bg-danger-bg p-3"
        >
          <p id="cancel-title" className="font-semibold text-[color:var(--color-text-primary)]">
            {CANCEL_TITLE}
          </p>
          <p id="cancel-note" className="mt-1 text-sm text-[color:var(--color-text-primary)]">
            {CANCEL_NOTE}
          </p>
          {cancelFields}
          <div className="mt-3 flex flex-wrap gap-2">
            {keepButton}
            {confirmButton}
          </div>
        </div>
      ) : (
        shownPlan.primary && <OrderActionBar plan={shownPlan} returnMore={returnMore} note={note} busy={cancel.isPending || reorder.isPending || !!reorderNotice?.added} onAction={onAction} focusRef={barFocusRef} />
      )}

      {isPhone && (
        <Sheet
          open={confirmCancel}
          onClose={() => setConfirmCancel(false)}
          title={CANCEL_TITLE}
          role="alertdialog"
          dismissible={!cancel.isPending}
          describedBy={refundMode === 'wallet' || refundMode === 'unpaidTransfer' ? 'cancel-note cancel-refund' : 'cancel-note'}
          footer={
            <div className="flex flex-col gap-2">
              {keepButton}
              {confirmButton}
            </div>
          }
        >
          <p id="cancel-note" className="text-sm text-[color:var(--color-text-secondary)]">
            {CANCEL_NOTE}
          </p>
          {cancelFields}
        </Sheet>
      )}

      {showsReturns && orderReturns.map((r) => (
          <ReturnStatus key={r.id} request={r} items={o.items} refund={refundOfReturn(refundsQ.data, r.id)} placedForCustomer={!!o.placedForCustomer} />
        ))}
      {returnSent && (
        <p role="status" className="mt-3 text-sm font-medium text-success-fg">
          Đã gửi yêu cầu đổi/trả. Tubu sẽ phản hồi trong 24 giờ.
        </p>
      )}
      {reorderNotice && (
        <p role="status" className="mt-3 text-sm text-[color:var(--color-text-primary)]">
          {reorderNotice.text}
          {reorderNotice.added && (
            <>
              {' '}
              <Link href="/gio-hang" className="font-semibold text-[color:var(--color-text-link)] underline">
                {reorderText.viewCart}
              </Link>
            </>
          )}
        </p>
      )}

      {returnError && !(delivered && returnOpen) && (
        <p role="alert" className={`mt-3 ${ui.error}`}>
          {returnError}
        </p>
      )}
      {delivered && returnOpen && (
        <ReturnRequestForm
          key={returnKey}
          order={o}
          returns={orderReturns}
          onError={setReturnError}
          onClose={() => {
            setReturnOpen(false);
            setReturnError(null);
          }}
          onDone={() => {
            setReturnOpen(false);
            setReturnSent(true);
          }}
        />
      )}
      <BottomSheet open={contactOpen} onClose={() => setContactOpen(false)} title={fillCopy('order.action.contact')}>
        <SupportSheetBody orderCode={o.code} />
      </BottomSheet>
    </section>
  );
}

function ReturnStatus({
  request: r,
  items,
  refund,
  placedForCustomer,
}: {
  request: ReturnRequestDTO;
  items: OrderDetailDTO['items'];
  refund?: MyRefund;
  placedForCustomer: boolean;
}) {
  const view =
    r.status === 'APPROVED'
      ? { Icon: CheckCircle2, tone: 'text-success-fg' }
      : r.status === 'REJECTED'
        ? { Icon: XCircle, tone: 'text-danger-fg' }
        : { Icon: Clock, tone: 'text-[color:var(--color-text-primary)]' };
  const lines = returnLinesText(
    r,
    items.filter((it): it is typeof it & { id: string } => !!it.id),
  );
  // Lời máy chủ từ chối việc chọn nơi nhận giữ ở dòng yêu cầu chứ không ở khoản hoàn: tải lại xong khoản đó có thể rời danh sách (404), dòng bị gỡ thì lời mất theo.
  const [refundRejected, setRefundRejected] = useState<string | null>(null);
  return (
    <div role="status" className="mt-3 text-sm">
      <p className={`flex items-start gap-2 ${view.tone}`}>
        <view.Icon className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
        <span className="min-w-0 break-words">{returnStatusLabel(r, refund, placedForCustomer)}</span>
      </p>
      {lines && <p className="ml-6 text-xs text-[color:var(--color-text-secondary)]">Trả: {lines}</p>}
      {r.status === 'APPROVED' && !!r.items?.length && (
        <p className="ml-6 text-xs text-[color:var(--color-text-secondary)]">{r.receivedAt ? 'Tubu đã nhận lại hàng.' : 'Tubu sẽ liên hệ để nhận lại hàng.'}</p>
      )}
      {refund && !placedForCustomer && (
        <div className="ml-6">
          {refundStatusText(refund).detail && <p className="text-xs text-[color:var(--color-text-secondary)]">{refundStatusText(refund).detail}</p>}
          <RefundDestinationControl refund={refund} onRejected={setRefundRejected} />
        </div>
      )}
      {refundRejected && (
        <p role="alert" className={`ml-6 mt-2 ${ui.error}`}>
          {refundRejected}
        </p>
      )}
    </div>
  );
}
