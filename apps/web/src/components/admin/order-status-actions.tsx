'use client';

import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  confirmOrderPayment,
  resyncDeliveredEffects,
  type ResyncDeliveredEffectsOutcome,
  updateOrderStatus,
  DEALER_BANK_REF_MAX,
  type AdminOrder,
  invalidateInbox,
} from '@/lib/admin-client';
import { STAFF_CANCEL_REASON_SELECT } from '@/lib/cancel-reason-labels';
import { formatVnd } from '@/lib/shop-client';
import { actionErrorText } from '@/lib/admin-error-text';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { parseVndInput } from '@/lib/loyalty-pos';
import { useConfirm, type ConfirmOptions } from './confirm-dialog';
import { BTN_WARNING, FIELD_XS, TOUCH_H, Field } from './ui';

export interface OrderStatusAction {
  status: string;
  label: string;
  className: string;
  /** true = hỏi hộp thoại xác nhận trước khi gửi (giao vận gửi tin cho khách; giao xong kích hoạt điểm/hoa hồng; huỷ đơn). */
  confirm: boolean;
}

// Nút nằm trong chi tiết đơn mở rộng: chạm 44px trên điện thoại, về cỡ gọn từ `sm` (admin tối ưu máy tính, Q-29).
const ACTION_BASE = `${TOUCH_H} rounded-control px-2.5 py-1 text-xs font-medium disabled:opacity-50 aria-disabled:opacity-50`;

/**
 * Thứ tự hiển thị theo luồng giao. Không có RETURNED: trả hàng đi qua tab Đổi/Trả (duyệt yêu cầu, hoàn tiền) chứ
 * không bấm thẳng trạng thái ở đây.
 */
const ACTIONS: readonly OrderStatusAction[] = [
  { status: 'CONFIRMED', label: 'Xác nhận', className: `${ACTION_BASE} bg-info-fg text-stone-0 hover:brightness-90`, confirm: false },
  { status: 'PACKED', label: 'Đã đóng gói', className: `${ACTION_BASE} bg-sage-700 text-stone-0 hover:brightness-90`, confirm: false },
  { status: 'SHIPPING', label: 'Giao vận', className: `${ACTION_BASE} bg-forest-800 text-stone-0 hover:brightness-90`, confirm: true },
  { status: 'DELIVERED', label: 'Đã giao hàng', className: `${ACTION_BASE} bg-forest-600 text-stone-0 hover:bg-forest-700`, confirm: true },
  { status: 'CANCELLED', label: 'Huỷ đơn', className: `${ACTION_BASE} border border-danger-fg text-danger-fg hover:bg-danger-bg`, confirm: true },
];

/**
 * Nút chuyển trạng thái = đúng `allowedTransitions` API trả (AdminService.listOrders — cùng luật
 * OrderStatusService.setStatus, gồm khoá giao đơn trả trước chưa PAID, và theo nhóm việc của người xem). API cũ không trả trường này thì không
 * hiện nút nào thay vì tự đoán (C-024).
 */
export function orderStatusActions(order: Pick<AdminOrder, 'allowedTransitions'>): OrderStatusAction[] {
  const allowed = new Set(order.allowedTransitions ?? []);
  return ACTIONS.filter((a) => allowed.has(a.status));
}

export const RESYNC_OUTCOME_TEXT: Record<ResyncDeliveredEffectsOutcome, { ok: boolean; text: string }> = {
  DONE: { ok: true, text: 'Đã chạy xong' },
  ALREADY_DONE: { ok: true, text: 'Đơn này đã xong từ trước' },
  INCOMPLETE: { ok: false, text: 'Chưa xong hết, xem lại sau' },
};

/** Nút chạy lại chỉ hiện khi đơn đã giao mà chưa có mốc xong việc sau giao. */
export function needsDeliveredResync(order: Pick<AdminOrder, 'status' | 'deliveredEffectsAt'>): boolean {
  return order.status === 'DELIVERED' && !order.deliveredEffectsAt;
}

const PREPAID_METHODS = new Set(['WALLET', 'ZALOPAY', 'BANK_TRANSFER', 'VNPAY', 'XU']);

/**
 * Hệ quả tiền/điểm của lần huỷ do admin bấm (khớp OrderReversalService.reverseFinancials): đơn thường hoàn vào Ví Tubu
 * của khách (D2); đơn CTV lên hộ hoàn cho khách cuối (vào ví nếu SĐT đã có tài khoản, không thì hàng đợi chuyển khoản
 * tay); đơn trả bằng xu cũ không ra tiền mà trả lại Điểm Xanh.
 */
function cancelConsequences(order: AdminOrder): string[] {
  const paidPrepaid = order.paymentStatus === 'PAID' && PREPAID_METHODS.has(order.paymentMethod);
  const lines: string[] = [];
  if (!paidPrepaid) {
    lines.push('Khách chưa trả tiền — không có khoản hoàn tiền.');
  } else if (order.paymentMethod === 'XU') {
    lines.push('Đơn trả bằng xu cũ — không hoàn tiền, hệ thống trả lại Điểm Xanh tương ứng cho tài khoản đặt đơn.');
  } else if (order.placedForCustomer) {
    lines.push(
      `Hoàn ${formatVnd(order.total)} cho khách cuối (không hoàn vào ví CTV): vào Ví Tubu của khách nếu số điện thoại người nhận ` +
        'đã có tài khoản, chưa có thì ghi vào hàng đợi "Hoàn tiền khách" để admin chuyển khoản tay.',
    );
  } else {
    lines.push(`Hoàn ${formatVnd(order.total)} vào Ví Tubu của khách ngay khi huỷ.`);
  }
  if ((order.pointsUsed ?? 0) > 0) lines.push(`Trả lại ${order.pointsUsed} Điểm Xanh khách đã dùng.`);
  if (order.pancakeOrderId) lines.push('Hệ thống sẽ huỷ cả đơn trên kho Pancake.');
  return lines;
}

/** "450000" → "450.000" để admin đọc đúng số tiền đang nhập. */
const groupDigits = (n: number | null) => (n == null ? '' : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'));

/** Số tiền thực nhận của khoản tiền về muộn: 1đ..tổng đơn (khớp AdminService.confirmOrderPayment). */
export function receivedAmountError(n: number | null, total: number): string | null {
  if (n == null || n <= 0) return 'Nhập số tiền thực nhận trên sao kê (lớn hơn 0đ).';
  if (n > total) return `Số tiền thực nhận không vượt quá tổng đơn ${formatVnd(total)}. Khách chuyển dư thì ghi đúng tổng đơn rồi hoàn tay phần dư.`;
  return null;
}

function confirmQuestion(order: AdminOrder, status: string): ConfirmOptions {
  if (status === 'SHIPPING') {
    return {
      title: 'Xác nhận giao vận',
      message: `Xác nhận đơn ${order.code} đã giao cho đơn vị vận chuyển? Khách sẽ nhận tin "đang giao" và trạng thái không lùi lại được.`,
      confirmLabel: 'Giao vận',
      cancelLabel: 'Chưa giao',
    };
  }
  if (status === 'DELIVERED') {
    return {
      title: 'Xác nhận đã giao hàng',
      message: `Xác nhận hoàn tất giao đơn ${order.code}? Điểm Xanh & hoa hồng CTV sẽ được kích hoạt.`,
      confirmLabel: 'Đã giao hàng',
    };
  }
  const gomdonNote =
    order.hasRecyclingPickup && order.gomdonOrderId
      ? ` Vận đơn thu gom Gomdon ${order.gomdonPartnerCode ?? ''} sẽ được huỷ tự động (nếu bưu tá chưa lấy hàng).`
      : '';
  return {
    title: 'Huỷ đơn hàng',
    message: [`Xác nhận huỷ đơn ${order.code}?`, ...cancelConsequences(order)].join('\n') + gomdonNote,
    confirmLabel: 'Huỷ đơn',
    cancelLabel: 'Giữ đơn',
    tone: 'danger',
    select: { ...STAFF_CANCEL_REASON_SELECT, required: true },
    input: {
      label: 'Lý do báo khách (không bắt buộc)',
      placeholder: 'Khách đọc nguyên văn trong tin báo huỷ',
      maxLength: 300,
    },
  };
}

/**
 * Khối "Chuyển trạng thái" + "Đã nhận tiền" trong chi tiết đơn admin. `canConfirmPayment=false` cho nhân viên:
 * POST confirm-payment chỉ mở cho ADMIN, nút sẽ chỉ ra lỗi 403.
 */
export function OrderStatusActions({
  order,
  canConfirmPayment = true,
  canResync = false,
  canRecordLate = true,
  onPaid,
}: {
  order: AdminOrder;
  canConfirmPayment?: boolean;
  /** Chỉ ADMIN: POST resync-delivered-effects không mở cho nhân viên. */
  canResync?: boolean;
  /** Tiền về muộn của đơn đã huỷ/trả sinh khoản hoàn: chỉ ADMIN (API trả 403 cho nhân viên Kế toán). */
  canRecordLate?: boolean;
  /** Gọi khi xác nhận (hoặc ghi nhận tiền về muộn) thành công, kèm câu của máy chủ và cờ alreadyPaid (người khác ghi nhận trước). Đơn rời hàng đợi sau đó nên cha giữ câu báo thay cho khối này. */
  onPaid?: (message: string, alreadyPaid: boolean) => void;
}) {
  const qc = useQueryClient();
  const [bankRef, setBankRef] = useState('');
  const [received, setReceived] = useState<number | null>(order.total);
  const [payMsg, setPayMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Chặn bấm lặp trước khi React kịp render nút disabled.
  const payInFlight = useRef(false);
  const { confirm, askWithChoice, dialog } = useConfirm();

  // Trả Promise để lệnh ghi giữ khoá tới khi đơn mới về (tối đa 4 giây): nhả sớm thì nút của trạng thái cũ còn bấm được và ra lỗi "đơn đã đổi".
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-orders'] }),
      qc.invalidateQueries({ queryKey: ['admin-dashboard-stats'] }),
      qc.invalidateQueries({ queryKey: ['admin-recycling-count'] }),
      invalidateInbox(qc),
    ]);
  // Lời lỗi đổi trạng thái nằm ở state riêng và ngoài khối nút: `isError` chỉ lật sau khi lần tải lại xong, và khối nút biến mất khi đơn mới về không còn nút nào.
  const [statusError, setStatusError] = useState<string | null>(null);

  // Một lệnh đổi trạng thái mỗi lúc (khoá ref đồng bộ). Đơn vừa đổi ở nơi khác (400/404/409) thì tải lại và CHỜ nó về trước khi nhả khoá để nút khớp trạng thái thật;
  // lỗi khác nhả khoá ngay (trên production MutationCache vẫn làm cũ khoá admin-* ở nền sau mỗi lệnh).
  const statusMut = useLockedMutation({
    mutationFn: ({ status, note, cancelReasonCode }: { status: string; note?: string; cancelReasonCode?: string }) =>
      updateOrderStatus(order.id || order.code, status, note, cancelReasonCode),
    onMutate: () => setStatusError(null),
    onSuccess: () => settleWithin(refresh()),
    onError: (e) => {
      setStatusError(actionErrorText(e));
      return reloadWhenStale(e, refresh);
    },
  });

  const resyncMut = useLockedMutation({
    mutationFn: () => resyncDeliveredEffects(order.id || order.code),
    onSuccess: () => settleWithin(refresh()),
  });

  const onResync = async () => {
    if (resyncMut.isPending || statusMut.isPending || payMut.isPending) return;
    const ok = await confirm({
      title: 'Chạy lại việc sau giao',
      message:
        `Chạy lại việc sau giao cho đơn ${order.code}?\n\n` +
        'Hệ thống sẽ làm nốt: cộng Điểm Xanh, khoá hoa hồng CTV, thưởng giới thiệu. ' +
        'Chạy lại an toàn, không cộng hai lần: việc nào đã xong thì được bỏ qua.',
      confirmLabel: 'Chạy lại',
      cancelLabel: 'Đóng',
    });
    if (ok && !resyncMut.isPending) resyncMut.mutate();
  };

  const showResync = canResync && needsDeliveredResync(order);
  const resyncText = resyncMut.data ? RESYNC_OUTCOME_TEXT[resyncMut.data.outcome] : null;

  // Đơn đã huỷ/trả mà tiền chuyển khoản về sau: cùng API, nhưng ghi khoản hoàn vào hàng đợi thay vì lật "đã thanh toán".
  const latePayment = canRecordLate && !order.canConfirmPayment && order.canRecordLatePayment === true;

  const payMut = useMutation({
    mutationFn: (amount: number | undefined) =>
      confirmOrderPayment(order.id || order.code, { bankRef, ...(amount !== undefined ? { amount } : {}) }),
    onSuccess: (r) => {
      setPayMsg({ ok: true, text: r.message });
      setBankRef('');
      onPaid?.(r.message, r.alreadyPaid);
      return settleWithin(refresh());
    },
    onError: (e: unknown) => {
      setPayMsg({ ok: false, text: actionErrorText(e) });
      return reloadWhenStale(e, refresh);
    },
    onSettled: () => {
      payInFlight.current = false;
    },
  });

  const onConfirmPayment = async () => {
    if (payInFlight.current || payMut.isPending || statusMut.isPending || resyncMut.isPending) return;
    const amountError = latePayment ? receivedAmountError(received, order.total) : null;
    if (amountError) {
      setPayMsg({ ok: false, text: amountError });
      return;
    }
    const amount = latePayment && received != null ? received : undefined;
    const ok = await confirm(
      latePayment
        ? {
            title: 'Ghi nhận tiền về muộn',
            message:
              `Ghi nhận đã nhận ${formatVnd(amount ?? order.total)} chuyển khoản cho đơn ${order.code} sau khi đơn đã huỷ?\n\n` +
              `Đơn giữ nguyên trạng thái huỷ. Hệ thống ghi khoản hoàn ${formatVnd(amount ?? order.total)} vào hàng đợi Hoàn tiền khách; ` +
              'khách chọn nhận về Ví Tubu hay tài khoản ngân hàng. Chỉ bấm khi đã thấy tiền về tài khoản.',
            confirmLabel: 'Ghi nhận',
            cancelLabel: 'Đóng',
          }
        : {
            title: 'Xác nhận đã nhận tiền',
            message:
              `Xác nhận đã nhận ${formatVnd(order.total)} chuyển khoản cho đơn ${order.code}?\n\n` +
              `Đơn sẽ được ghi nhận "Đã thanh toán"${order.status === 'PENDING_PAYMENT' ? ' và chuyển sang "Đã xác nhận"' : ''}. ` +
              'Không có thao tác huỷ xác nhận — chỉ bấm khi đã thấy tiền về tài khoản.',
            confirmLabel: 'Đã nhận tiền',
          },
    );
    if (!ok || payInFlight.current || payMut.isPending) return;
    payInFlight.current = true;
    setPayMsg(null);
    payMut.mutate(amount);
  };

  const onStatus = async (a: OrderStatusAction) => {
    if (busy) return;
    if (!a.confirm) {
      statusMut.mutate({ status: a.status });
      return;
    }
    const question = confirmQuestion(order, a.status);
    if (question.select) {
      const answer = await askWithChoice(question);
      if (!answer) return;
      statusMut.mutate({ status: a.status, cancelReasonCode: answer.choice, ...(answer.text ? { note: answer.text } : {}) });
      return;
    }
    if (await confirm(question)) statusMut.mutate({ status: a.status });
  };

  const actions = orderStatusActions(order);
  const busy = statusMut.isPending || payMut.isPending || resyncMut.isPending;

  return (
    <div className="space-y-2 border-t border-stone-200 pt-2">
      {canConfirmPayment && (order.canConfirmPayment || latePayment) && (
        <section
          aria-label={latePayment ? 'Ghi nhận tiền về muộn' : 'Xác nhận đã nhận tiền'}
          className="rounded-card border border-warning-fg bg-stone-0 p-2.5"
        >
          <p className="text-xs text-warning-fg">
            {latePayment
              ? 'Đơn đã huỷ khi chưa nhận tiền. Nếu sao kê có khoản chuyển của đơn này, nhập đúng số tiền thực nhận rồi bấm "Ghi nhận tiền về muộn" để đưa vào hàng đợi Hoàn tiền khách.'
              : 'Chuyển khoản chưa ghi nhận thanh toán — chưa giao được đơn. Đối chiếu sao kê rồi bấm "Đã nhận tiền".'}
          </p>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            {latePayment && (
              <label className="flex w-full items-center gap-1.5 text-xs text-stone-700 sm:w-auto">
                <span className="shrink-0">Số tiền thực nhận</span>
                <input
                  type="text"
                  name="receivedAmount"
                  inputMode="numeric"
                  autoComplete="off"
                  value={groupDigits(received)}
                  onChange={(e) => setReceived(parseVndInput(e.target.value))}
                  disabled={busy}
                  className={`${FIELD_XS} w-36 text-right tabular-nums`}
                />
                <span className="shrink-0">đ</span>
              </label>
            )}
            <Field label="Mã giao dịch (tuỳ chọn)" className="grow basis-40">
              <input
                type="text"
                placeholder="vd FT26270…"
                maxLength={DEALER_BANK_REF_MAX}
                value={bankRef}
                onChange={(e) => setBankRef(e.target.value)}
                disabled={busy}
                className={`${FIELD_XS} w-full`}
              />
            </Field>
            {/* Bận bằng aria-busy/aria-disabled chứ không `disabled`: nút vừa đóng hộp xác nhận đang giữ tiêu điểm, vô hiệu thì Chromium thả tiêu điểm về body. */}
            <button
              type="button"
              onClick={onConfirmPayment}
              aria-busy={payMut.isPending || undefined}
              aria-disabled={busy || undefined}
              className={`${BTN_WARNING} aria-disabled:opacity-60`}
            >
              {latePayment ? 'Ghi nhận tiền về muộn' : 'Đã nhận tiền'}
            </button>
          </div>
        </section>
      )}
      {payMsg && (
        <p role={payMsg.ok ? 'status' : 'alert'} className={`text-xs ${payMsg.ok ? 'text-success-fg' : 'text-danger-fg'}`}>
          {payMsg.text}
        </p>
      )}

      {showResync && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onResync}
            aria-busy={resyncMut.isPending || undefined}
            aria-disabled={busy || undefined}
            className={`${ACTION_BASE} border border-stone-300 text-stone-800 hover:bg-stone-100`}
          >
            Chạy lại việc sau giao
          </button>
          <span className="text-xs text-stone-500">Đơn đã giao nhưng chưa xong việc sau giao.</span>
          {resyncMut.isPending && <span className="text-xs text-stone-500">Đang chạy…</span>}
        </div>
      )}
      {resyncText && (
        <p role={resyncText.ok ? 'status' : 'alert'} className={`text-xs ${resyncText.ok ? 'text-success-fg' : 'text-warning-fg'}`}>
          {resyncText.text}
        </p>
      )}
      {resyncMut.isError && (
        <p role="alert" className="text-xs text-danger-fg">
          {actionErrorText(resyncMut.error)}
        </p>
      )}

      {actions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-stone-700">Chuyển trạng thái:</span>
          {actions.map((a) => (
            <button
              key={a.status}
              type="button"
              onClick={() => onStatus(a)}
              aria-busy={(statusMut.isPending && statusMut.variables?.status === a.status) || undefined}
              aria-disabled={busy || undefined}
              className={a.className}
            >
              {a.label}
            </button>
          ))}
          {statusMut.isPending && <span className="text-xs text-stone-500">Đang cập nhật…</span>}
        </div>
      )}
      {statusError && (
        <p role="alert" className="text-xs text-danger-fg">
          {statusError}
        </p>
      )}
      {dialog}
    </div>
  );
}
