'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { readSearchFor, readUrlChoice, readUrlPage, urlSearchValue, useSearchPersistence, useUrlParams } from '@/lib/admin-url-filters';
import {
  dismissCustomerRefund,
  listCustomerRefunds,
  releaseCustomerRefund,
  verifyCustomerRefund,
  type AdminCustomerRefund,
  type AdminCustomerRefundFilter,
  type AdminCustomerRefundKind,
  invalidateInbox,
} from '@/lib/admin-client';
import { formatVnd } from '@/lib/shop-client';
import { parseVndInput } from '@/lib/loyalty-pos';
import {
  CUSTOMER_REFUNDS_QUERY_KEY,
  CUSTOMER_REFUND_EMPTY,
  CUSTOMER_REFUND_FILTERS,
  CUSTOMER_REFUND_KINDS,
  CUSTOMER_REFUND_STALE_HINT,
  CUSTOMER_REFUND_VIEW_LABEL,
  CUSTOMER_REFUND_VIEW_TONE,
  DISMISS_REASON_MIN,
  TAKE_OVER_REASON_MIN,
  claimHolderSuffix,
  customerRefundView,
  markPaidFailure,
  needsBankAccount,
  overpaidAmountError,
  overpaymentFailure,
  refundKindLabel,
  refundReasonLabel,
  takeOverFrom,
  type RefundAction,
} from '@/lib/customer-refunds-admin';
import { CopyButton } from '@/components/copy-button';
import { BTN_LINK, BTN_SECONDARY, BTN_SMALL, BTN_WARNING, FIELD_CLASS, FIELD_XS, Notice, TOUCH_H, ToneBadge, chipClass } from './ui';
import { CustomerRefundPaidDialog, type MarkPaidOutcome } from './customer-refund-paid-dialog';

export { CustomerRefundsPendingBadge } from './customer-refunds-badge';
import { useConfirm } from './confirm-dialog';
import { formatDateTime } from '@/lib/format-date';
import { useDebounced } from '@/lib/use-debounced';
import { loadErrorText } from '@/lib/admin-error-text';
import { settleWithin } from '@/lib/settle-within';
import { reloadWhenStale } from '@/lib/stale-write-rejection';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { searchEmptyHint } from './search-empty-hint';

const PAGE_SIZE = 20;

/** "450000" → "450.000" để admin đọc đúng số tiền đang nhập. */
const groupDigits = (n: number | null) => (n == null ? '' : String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'));

const fmtDate = formatDateTime;

/** Nút đang chạy báo bận bằng aria-disabled thay `disabled` DOM: Chromium thả tiêu điểm về body khi nút đang giữ tiêu điểm bị disabled. */
const BUSY_CLASS = 'aria-disabled:opacity-60';

const COD_RETURN_REF = 'cod-return-unverified';
const HELD_RETURN_REF = 'pancake-partial-return-held';

/**
 * Khoản `RETURN` sinh từ đơn COD đã giao rồi bị hoàn mà chưa rõ hãng vận chuyển đã thu tiền (API refKey cod-return-unverified,
 * phần không hoàn thêm hậu tố `:rest`). Nhận bằng refKey để khoản vẫn là COD sau khi đối soát (chờ chuyển khoản, đã chuyển,
 * không hoàn); API cũ chưa trả refKey thì chỉ khoản RETURN còn chờ đối soát là COD (mọi RETURN khác đã có yêu cầu trả hàng).
 */
const isCodReturn = (r: AdminCustomerRefund) =>
  r.kind === 'RETURN' && (r.refKey !== undefined ? r.refKey.startsWith(COD_RETURN_REF) : r.status === 'UNVERIFIED');

/**
 * Khoản `RETURN` của đơn đã giao mà Pancake báo "Hoàn một phần" lúc Tubu không có yêu cầu trả rồi "Đã hoàn": nhân viên có thể đã hoàn tay
 * phần bị trả nên hệ thống giữ lại cả đơn chờ Kế toán trừ phần đó (API refKey pancake-partial-return-held, phần không hoàn thêm `:rest`).
 * Khác COD: đơn có thể đã trả trước, nên chữ không nhắc hãng vận chuyển hay COD.
 */
const isHeldReturn = (r: AdminCustomerRefund) => r.kind === 'RETURN' && r.refKey !== undefined && r.refKey.startsWith(HELD_RETURN_REF);

/** Khoản COD chờ đối soát mà nhân viên cũng có thể đã hoàn tay (API handRefundPossible): hai việc kiểm gộp một chỗ, không chỉ "hãng đã thu COD". */
const isCodHand = (r: AdminCustomerRefund) => isCodReturn(r) && r.handRefundPossible === true;

/**
 * Việc tiếp theo sau khi Kế toán xác nhận khoản đơn đã giao, theo cách khách đã trả: đơn Ví hoàn thẳng về Ví, đơn khác thành "Chờ chuyển khoản"
 * và khách chưa được báo. API cũ chưa trả phương thức thì nói cả hai khả năng.
 */
const CHOOSE_LATER = 'khoản chuyển sang "Chờ chuyển khoản"; khách chưa được báo nên hãy liên hệ để khách chọn nhận về Ví Tubu hay tài khoản ngân hàng';
const refundNextStep = (r: AdminCustomerRefund, after?: Pick<AdminCustomerRefund, 'status' | 'method' | 'userId'>): string => {
  // Sau xác nhận: nói theo khoản API trả về (đơn Ví của tài khoản đã xoá không cộng Ví được nên ở lại Chờ chuyển khoản, không chủ tài khoản).
  if (after?.status === 'COMPLETED' && after.method === 'WALLET') return 'đơn trả bằng Ví nên đã hoàn thẳng về Ví khách, khách được báo';
  if (after?.status === 'PENDING' && (after.userId !== undefined ? after.userId : r.userId) === null) return `khoản chuyển sang "Chờ chuyển khoản": ${COD_END_CUSTOMER_NEXT}`;
  if (after?.status === 'PENDING') return CHOOSE_LATER;
  if (r.userId === null) return `đơn CTV lên hộ: ${COD_END_CUSTOMER_NEXT}`;
  if (r.paymentMethod === 'WALLET') return 'đơn trả bằng Ví nên hoàn thẳng về Ví khách, khách được báo';
  if (r.paymentMethod === undefined) return `đơn trả bằng Ví hoàn thẳng về Ví khách, đơn khác ${CHOOSE_LATER}`;
  return CHOOSE_LATER;
};

/** Khách cuối của đơn CTV lên hộ không có tài khoản nên không có lựa chọn Ví Tubu: Tubu chuyển khoản tay theo SĐT. */
const COD_END_CUSTOMER_NEXT = 'khách cuối không có tài khoản và không được báo, Tubu chuyển khoản tay theo SĐT khách cuối';

const VERIFY_LABEL = 'Xác nhận tiền dư';
const DISMISS_LABEL = 'Không phải tiền dư';
const COD_VERIFY_LABEL = 'Xác nhận đã thu COD, hoàn cho khách';
const COD_DISMISS_LABEL = 'Không hoàn';
const COD_HAND_VERIFY_LABEL = 'Xác nhận đã thu COD, hoàn số còn lại';
const COD_DISMISSED_STATUS_LABEL = 'Không hoàn (COD)';
const HELD_VERIFY_LABEL = 'Xác nhận số còn phải hoàn';
const HELD_DISMISS_LABEL = 'Không hoàn';
const HELD_DISMISSED_STATUS_LABEL = 'Không hoàn (đã hoàn tay)';
const HELD_KIND_LABEL = 'Trả hàng, có thể đã hoàn tay';
const HELD_CANCEL_KIND_LABEL = 'Huỷ đơn, có thể đã hoàn tay';

function codAmountError(n: number | null, max: number): string | null {
  if (n == null || n <= 0) return 'Nhập số tiền hoàn cho khách (lớn hơn 0đ).';
  if (n > max) return `Số tiền hoàn không vượt quá ${formatVnd(max)} (phần chưa hoàn của đơn).`;
  return null;
}

/**
 * Hàng đợi hoàn tiền chuyển khoản tay. Mỗi dòng MANUAL_TRANSFER PENDING là tiền Tubu đang nợ khách:
 * - khách cuối của đơn CTV lên hộ (PA-1 / Q-01), chuyển theo SĐT;
 * - khách chọn "Tài khoản ngân hàng" khi huỷ/trả đơn đã trả tiền (D2), chuyển về tài khoản khách đã nhập;
 * - tiền về sau khi đơn đã huỷ/hết hạn (D2), chờ khách chọn nơi nhận hoặc admin nhập tài khoản khách cung cấp.
 * Khoản của khách có tài khoản: admin bấm "Bắt đầu chuyển khoản" (khoá nơi nhận, khách không rút về Ví được nữa) TRƯỚC khi
 * chuyển tiền bên ngoài, rồi xác nhận kèm mã giao dịch để sổ khớp. Màn này chỉ ghi sổ, không chuyển tiền thật.
 *
 * `phoneMasked`: máy chủ che SĐT (nhân viên không có CSKH/KHO, cùng luật seesFullOrderPhones) nên ô tìm chỉ khớp đủ 10 số.
 */
export function CustomerRefundsTab({ meId, isAdmin = true, phoneMasked = !isAdmin }: { meId?: string; isAdmin?: boolean; phoneMasked?: boolean } = {}) {
  const [filter, setFilter] = useState(() => readUrlChoice<AdminCustomerRefundFilter>('status', CUSTOMER_REFUND_FILTERS.map((f) => f.status), 'OPEN'));
  const [kind, setKind] = useState(() => readUrlChoice<AdminCustomerRefundKind | ''>('kind', CUSTOMER_REFUND_KINDS.map((k) => k.kind), ''));
  const [page, setPage] = useState(readUrlPage);
  const [searchInput, setSearchInput] = useState(() => readSearchFor('customerRefunds', meId));
  const search = useDebounced(searchInput.trim(), 300);
  useSearchPersistence('customerRefunds', search);
  useUrlParams({ status: filter === 'OPEN' ? '' : filter, kind, q: urlSearchValue(search), page: page > 1 ? String(page) : '' });
  const [target, setTarget] = useState<{ refund: AdminCustomerRefund; mode: RefundAction } | null>(null);
  const [flash, setFlash] = useState<{ tone: 'success' | 'warning'; text: string } | null>(null);
  // Dòng vừa ghi xong: BE đã COMPLETED nhưng danh sách chưa tải lại xong, ẩn nút để không mở hộp lần hai.
  const [recorded, setRecorded] = useState<ReadonlySet<string>>(() => new Set());
  const q = useQuery({
    queryKey: [CUSTOMER_REFUNDS_QUERY_KEY, filter, kind, page, search],
    queryFn: () => listCustomerRefunds(filter, page, PAGE_SIZE, kind || undefined, search || undefined),
  });

  const total = q.data?.meta.total ?? 0;
  const totalPages = q.data ? Math.max(1, Math.ceil(total / (q.data.meta.limit || PAGE_SIZE))) : 1;
  // Xử lý xong dòng cuối của trang cuối thì trang đó rỗng: lùi về trang cuối còn dữ liệu thay vì kẹt ở màn rỗng.
  const outOfRange = !!q.data && page > totalPages;
  useEffect(() => {
    if (outOfRange) setPage(totalPages);
  }, [outOfRange, totalPages]);

  const rows = outOfRange ? [] : (q.data?.data ?? []);

  const qc = useQueryClient();
  const { ask, confirm, dialog } = useConfirm();
  // Lệnh ghi giữ khoá tới khi danh sách làm mới về (tối đa 4 giây): nhả sớm thì dòng vừa xử lý còn nút và bấm lại ra lỗi "không còn chờ".
  // Quy tắc 400/404/409 chỉ quyết định việc CHỜ tải lại trước khi nhả khoá (khoản đã đổi thì dòng còn nút cũ); lỗi khác nhả khoá ngay vì 5xx/403/mất mạng không nói gì về trạng thái thật.
  // Trên production MutationCache vẫn làm cũ mọi khoá admin-* sau mỗi lệnh kể cả lỗi 5xx, nên lệnh đã ghi trước khi lỗi vẫn được tải lại ở nền (không ai chờ).
  // Khoá theo id khoản (ref đồng bộ): chạm đúp cùng khung hình chỉ gửi một lệnh. Lời báo ở cấp tab nên không mất khi dòng bị gỡ.
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: [CUSTOMER_REFUNDS_QUERY_KEY] }), invalidateInbox(qc)]);
  const release = useLockedMutation(
    {
      mutationFn: ({ refund: r, takeOverReason }: { refund: AdminCustomerRefund; takeOverReason?: string }) =>
        releaseCustomerRefund(r.id, takeOverReason ? { takeOverReason } : undefined),
      onSuccess: (_d, { refund: r }) => {
        setFlash({ tone: 'success', text: `Đã trả khoản ${formatVnd(r.amount)} (đơn ${r.orderCode}) về hàng chờ. Khách lại đổi được nơi nhận.` });
        return settleWithin(refresh());
      },
      onError: (e) => {
        setFlash({ tone: 'warning', text: markPaidFailure(e, 'claim').message });
        return reloadWhenStale(e, refresh);
      },
    },
    (v) => v.refund.id,
  );

  const onRelease = async (r: AdminCustomerRefund) => {
    if (release.isPending) return;
    setFlash(null);
    const from = takeOverFrom(r, meId);
    if (!from) {
      release.mutate({ refund: r });
      return;
    }
    const reason = await ask({
      title: 'Tiếp quản khoản đang chuyển khoản',
      message:
        `Khoản ${formatVnd(r.amount)} (đơn ${r.orderCode}) đang do ${from.holder} chuyển khoản${from.since ? ` từ ${fmtDate(from.since)}` : ''}.\n\n` +
        `Chỉ trả về hàng chờ khi chắc chắn ${from.holder} chưa chuyển và sẽ không chuyển nữa: khách sẽ đổi được sang Ví Tubu, ` +
        'nếu tiền đã đi là hoàn hai lần. Lý do được lưu vào lịch sử đơn.',
      confirmLabel: 'Trả về hàng chờ',
      cancelLabel: 'Đóng',
      tone: 'danger',
      input: { label: 'Lý do tiếp quản', placeholder: `Vd: ${from.holder} báo chưa chuyển được`, maxLength: 300, required: true },
    });
    if (reason === null) return;
    if (reason.length < TAKE_OVER_REASON_MIN) {
      setFlash({ tone: 'warning', text: `Ghi lý do tiếp quản ít nhất ${TAKE_OVER_REASON_MIN} ký tự rồi bấm lại.` });
      return;
    }
    release.mutate({ refund: r, takeOverReason: reason });
  };

  const verify = useLockedMutation(
    {
      mutationFn: ({ refund: r, amount }: { refund: AdminCustomerRefund; amount: number }) => verifyCustomerRefund(r.id, { amount }),
      onSuccess: (after, { refund: r, amount }) => {
        setFlash({
          tone: 'success',
          text: isHeldReturn(r) || isCodHand(r)
            ? `Đã xác nhận hoàn ${formatVnd(amount)} cho đơn ${r.orderCode}${isCodHand(r) ? ' (hãng đã thu COD, đã trừ phần nhân viên hoàn tay)' : ''}: ${refundNextStep(r, after)}.`
            : isCodReturn(r)
            ? `Đã xác nhận hoàn ${formatVnd(amount)} cho đơn COD ${r.orderCode}: ${refundNextStep(r, after)}.`
            : `Đã xác nhận tiền trả dư ${formatVnd(amount)} (đơn ${r.orderCode}). Khách được báo để chọn nhận về Ví Tubu hay tài khoản ngân hàng; khoản chuyển sang "Chờ chuyển khoản".`,
        });
        return settleWithin(refresh());
      },
      onError: (e) => {
        setFlash({ tone: 'warning', text: overpaymentFailure(e) });
        return reloadWhenStale(e, refresh);
      },
    },
    (v) => v.refund.id,
  );
  const dismiss = useLockedMutation(
    {
      mutationFn: ({ refund: r, reason }: { refund: AdminCustomerRefund; reason: string }) => dismissCustomerRefund(r.id, reason),
      onSuccess: (_d, { refund: r }) => {
        setFlash({
          tone: 'success',
          text: isHeldReturn(r)
            ? `Đã ghi không hoàn ${formatVnd(r.amount)} cho đơn ${r.orderCode} (nhân viên đã hoàn tay). Khách không được báo.`
            : isCodHand(r)
            ? `Đã ghi không hoàn ${formatVnd(r.amount)} cho đơn COD ${r.orderCode} (hãng chưa thu tiền hoặc nhân viên đã hoàn tay đủ). Khách không được báo.`
            : isCodReturn(r)
            ? `Đã ghi không hoàn ${formatVnd(r.amount)} cho đơn COD ${r.orderCode} (hãng vận chuyển chưa thu tiền). Khách không được báo.`
            : `Đã đánh dấu khoản ${formatVnd(r.amount)} (đơn ${r.orderCode}) không phải tiền dư. Khách không được báo.`,
        });
        return settleWithin(refresh());
      },
      onError: (e) => {
        setFlash({ tone: 'warning', text: overpaymentFailure(e) });
        return reloadWhenStale(e, refresh);
      },
    },
    (v) => v.refund.id,
  );
  const deciding = verify.isPending || dismiss.isPending;

  const onVerify = async (r: AdminCustomerRefund, amount: number | null) => {
    if (deciding) return;
    setFlash(null);
    const cod = isCodReturn(r);
    const held = isHeldReturn(r);
    const codHand = isCodHand(r);
    const checkAmount = cod || held ? codAmountError : overpaidAmountError;
    const error = checkAmount(amount, r.amount);
    if (error || amount == null) {
      setFlash({ tone: 'warning', text: error ?? checkAmount(null, r.amount)! });
      return;
    }
    const ok = await confirm(
      held || codHand
        ? {
            title: 'Xác nhận số còn phải hoàn',
            message:
              (codHand
                ? `Hãng vận chuyển đã thu COD của đơn ${r.orderCode}, và sau khi trừ phần nhân viên đã hoàn tay, Tubu còn phải hoàn ${formatVnd(amount)} cho khách?\n\n`
                : `Đơn ${r.orderCode} ${r.reason === 'CANCELLED' ? 'đã huỷ' : 'đã trả hàng'}. Sau khi trừ phần nhân viên đã hoàn tay, Tubu còn phải hoàn ${formatVnd(amount)} cho khách?\n\n`) +
              `${refundNextStep(r)}. ` +
              (codHand
                ? 'Phần còn lại được ghi là không hoàn (nhân viên đã hoàn tay hoặc hãng chưa thu). Chỉ bấm khi đã đối chiếu với hãng và nhân viên.'
                : 'Phần còn lại được ghi là đã hoàn tay. Chỉ bấm khi đã đối chiếu với nhân viên.'),
            confirmLabel: codHand ? COD_HAND_VERIFY_LABEL : HELD_VERIFY_LABEL,
            cancelLabel: 'Đóng',
          }
        : cod
        ? {
            title: 'Xác nhận đã thu COD',
            message:
              `Hãng vận chuyển đã thu COD của đơn ${r.orderCode} và khách đã trả hàng, nên hoàn ${formatVnd(amount)} cho khách?\n\n` +
              `${refundNextStep(r)}. ` +
              'Chỉ bấm khi đã đối chiếu với hãng vận chuyển.',
            confirmLabel: COD_VERIFY_LABEL,
            cancelLabel: 'Đóng',
          }
        : {
            title: 'Xác nhận tiền trả dư',
            message:
              `Sao kê có khoản khách chuyển dư ${formatVnd(amount)} cho đơn ${r.orderCode}?\n\n` +
              'Khoản chuyển sang "Chờ chuyển khoản" và khách được báo để chọn nhận về Ví Tubu (cộng ngay, dùng trả đơn sau) hay tài khoản ' +
              'ngân hàng. Chỉ bấm khi sao kê có khoản này.',
            confirmLabel: VERIFY_LABEL,
            cancelLabel: 'Đóng',
          },
    );
    if (!ok || verify.isPending) return;
    verify.mutate({ refund: r, amount });
  };

  const onDismiss = async (r: AdminCustomerRefund) => {
    if (deciding) return;
    setFlash(null);
    const cod = isCodReturn(r);
    const held = isHeldReturn(r);
    const codHand = isCodHand(r);
    const reason = await ask({
      title: held ? 'Không hoàn tiền đơn này' : cod ? 'Không hoàn tiền đơn COD' : DISMISS_LABEL,
      message: held
        ? `Không hoàn thêm ${formatVnd(r.amount)} cho đơn ${r.orderCode} vì nhân viên đã hoàn tay đủ cho khách?\n\n` +
          'Khách sẽ không được báo và không nhận khoản này. Lý do được lưu vào khoản và lịch sử đơn.'
        : codHand
        ? `Không hoàn ${formatVnd(r.amount)} cho đơn COD ${r.orderCode} vì hãng vận chuyển chưa thu tiền hoặc nhân viên đã hoàn tay đủ cho khách?\n\n` +
          'Khách sẽ không được báo và không nhận khoản này. Lý do được lưu vào khoản và lịch sử đơn.'
        : cod
        ? `Không hoàn ${formatVnd(r.amount)} cho đơn COD ${r.orderCode} vì hãng vận chuyển chưa thu tiền của khách?\n\n` +
          'Khách sẽ không được báo và không nhận khoản này. Lý do được lưu vào khoản và lịch sử đơn.'
        : `Đánh dấu khoản ${formatVnd(r.amount)} (đơn ${r.orderCode}) không phải tiền khách trả dư?\n\n` +
          'Khách sẽ không được báo và không nhận khoản này; Pancake báo lại cùng số không tạo việc mới. Lý do được lưu vào khoản và lịch sử đơn.',
      confirmLabel: held ? HELD_DISMISS_LABEL : cod ? COD_DISMISS_LABEL : DISMISS_LABEL,
      cancelLabel: 'Đóng',
      tone: 'danger',
      input: {
        label: 'Lý do',
        placeholder: held
          ? 'Vd: Nhân viên đã chuyển khoản tay đủ cho khách'
          : codHand
          ? 'Vd: Hãng báo chưa thu COD, hoặc nhân viên đã hoàn tay đủ'
          : cod
          ? 'Vd: Hãng báo chưa thu tiền COD của đơn này'
          : 'Vd: Cùng một lần chuyển, sao kê chỉ có một khoản',
        maxLength: 300,
        required: true,
      },
    });
    if (reason === null) return;
    if (reason.length < DISMISS_REASON_MIN) {
      setFlash({ tone: 'warning', text: `Ghi lý do ít nhất ${DISMISS_REASON_MIN} ký tự rồi bấm lại.` });
      return;
    }
    if (dismiss.isPending) return;
    dismiss.mutate({ refund: r, reason });
  };

  const onDone = (r: AdminCustomerRefund, outcome: MarkPaidOutcome) => {
    setTarget(null);
    if (outcome.kind === 'claimed') {
      setFlash({
        tone: 'success',
        text: `Đã khoá nơi nhận khoản ${formatVnd(r.amount)} (đơn ${r.orderCode}). Chuyển khoản rồi bấm "Đã chuyển khoản" ở mục Đang chuyển khoản.`,
      });
      setFilter('PROCESSING');
      setPage(1);
    } else if (outcome.kind === 'paid') {
      setRecorded((prev) => new Set(prev).add(r.id));
      setFlash({
        tone: 'success',
        text: `Đã ghi nhận chuyển khoản ${formatVnd(r.amount)} cho ${r.recipientName || r.bankAccountName || r.phone || 'khách'} (đơn ${r.orderCode}).`,
      });
    } else {
      setFlash({ tone: 'warning', text: `${outcome.message} ${CUSTOMER_REFUND_STALE_HINT}` });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-stone-900">Hoàn tiền khách</h2>
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="search"
            aria-label="Tìm khoản hoàn theo mã đơn hoặc SĐT khách"
            placeholder={phoneMasked ? 'Mã đơn hoặc đủ 10 số SĐT' : 'Mã đơn hoặc SĐT khách'}
            maxLength={100}
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setPage(1);
            }}
            className={`${FIELD_CLASS} ${TOUCH_H} w-full sm:w-56`}
          />
          <select
            aria-label="Lọc theo loại khoản hoàn"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as AdminCustomerRefundKind | '');
              setPage(1);
            }}
            className={`${FIELD_CLASS} ${TOUCH_H}`}
          >
            {CUSTOMER_REFUND_KINDS.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Lọc theo trạng thái">
            {CUSTOMER_REFUND_FILTERS.map((f) => (
              <button
                key={f.status}
                type="button"
                role="tab"
                aria-selected={filter === f.status}
                onClick={() => {
                  setFilter(f.status);
                  setPage(1);
                }}
                className={chipClass(filter === f.status)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="text-xs text-stone-600">
        Bấm &quot;Bắt đầu chuyển khoản&quot; để khoá nơi nhận (khách không đổi sang Ví được nữa), chuyển khoản tay về tài khoản
        khách đã chọn (đơn CTV lên hộ: theo SĐT khách cuối), miễn phí và không giới hạn số tiền, rồi bấm &quot;Đã chuyển
        khoản&quot; kèm mã giao dịch. Màn này chỉ ghi sổ, không tự chuyển tiền. Khoản &quot;Chờ đối soát&quot; là tiền dư Pancake
        báo, đơn COD đã giao rồi bị hoàn mà chưa rõ hãng vận chuyển đã thu tiền, hoặc đơn đã trả hàng mà nhân viên có thể đã hoàn
        tay một phần; khách chưa thấy: đối chiếu sao kê (hoặc với hãng vận chuyển, nhân viên) rồi xác nhận hoặc bỏ qua.
      </p>

      {flash && (
        <Notice tone={flash.tone} role={flash.tone === 'success' ? 'status' : 'alert'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words">{flash.text}</span>
            <button type="button" className={`${BTN_LINK} text-xs`} onClick={() => setFlash(null)}>
              Đóng
            </button>
          </div>
        </Notice>
      )}

      {q.isLoading && (
        <div role="status" aria-busy="true" aria-label="Đang tải danh sách hoàn tiền" className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-card bg-stone-100" />
          ))}
        </div>
      )}
      {q.isError && (
        <Notice tone="danger" role="alert">
          <div className="flex flex-wrap items-center gap-2">
            <span>Không tải được danh sách hoàn tiền. {loadErrorText(q.error)}</span>
            <button type="button" className={BTN_SECONDARY} disabled={q.isFetching} onClick={() => void q.refetch()}>
              Thử lại
            </button>
          </div>
        </Notice>
      )}

      <div className="space-y-2">
        {rows.map((r) => (
          <CustomerRefundRow
            key={r.id}
            refund={r}
            meId={meId}
            callContacts={q.data?.callContacts}
            recorded={recorded.has(r.id)}
            releasing={release.isPending && release.variables?.refund.id === r.id}
            releaseLocked={release.isPending}
            onAction={(mode) => {
              setFlash(null);
              setTarget({ refund: r, mode });
            }}
            onRelease={() => void onRelease(r)}
            deciding={deciding}
            verifying={verify.isPending && verify.variables?.refund.id === r.id}
            dismissing={dismiss.isPending && dismiss.variables?.refund.id === r.id}
            onVerify={(amount) => void onVerify(r, amount)}
            onDismiss={() => void onDismiss(r)}
          />
        ))}
        {q.data && !outOfRange && rows.length === 0 && (
          <p className="rounded-card border border-stone-200 bg-stone-0 p-6 text-center text-sm text-stone-500">
            {search ? `Không có khoản hoàn nào khớp "${search}". ${searchEmptyHint(search, { phoneMasked }) ?? ''}`.trim() : CUSTOMER_REFUND_EMPTY[filter]}
          </p>
        )}
      </div>

      {q.data && total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-2 text-sm text-stone-600">
          <span>
            Tổng: <b className="tabular-nums text-stone-900">{total}</b> khoản
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className={BTN_SMALL}
              >
                ← Trước
              </button>
              <span className="text-xs tabular-nums">
                Trang {page}/{totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className={BTN_SMALL}
              >
                Sau →
              </button>
            </div>
          )}
        </div>
      )}

      {target && (
        <CustomerRefundPaidDialog
          refund={target.refund}
          mode={target.mode}
          takeOverFrom={target.mode === 'paid' ? takeOverFrom(target.refund, meId) : null}
          canEnterBank={isAdmin}
          onClose={() => setTarget(null)}
          onDone={(outcome) => onDone(target.refund, outcome)}
        />
      )}
      {dialog}
    </div>
  );
}

export function CustomerRefundRow({
  refund: r,
  meId,
  callContacts,
  recorded = false,
  releasing = false,
  releaseLocked = false,
  onAction,
  onRelease,
  deciding = false,
  verifying = false,
  dismissing = false,
  onVerify,
  onDismiss,
}: {
  refund: AdminCustomerRefund;
  meId?: string;
  /** Tên nhân viên CSKH để nhờ gọi khách, khi người xem bị che SĐT. */
  callContacts?: string[];
  recorded?: boolean;
  releasing?: boolean;
  /** Đang có lệnh "Trả về hàng chờ" chạy ở dòng nào đó: nút của mọi dòng báo bận. */
  releaseLocked?: boolean;
  onAction: (mode: RefundAction) => void;
  onRelease?: () => void;
  /** Đang gửi "Xác nhận tiền dư" / "Không phải tiền dư" (ở dòng nào đó, kể cả lúc chờ danh sách làm mới). */
  deciding?: boolean;
  /** Dòng này là dòng đang xác nhận / đang bỏ qua. */
  verifying?: boolean;
  dismissing?: boolean;
  onVerify?: (amount: number | null) => void;
  onDismiss?: () => void;
}) {
  const view = customerRefundView(r);
  const [overpaid, setOverpaid] = useState<number | null>(r.amount);
  const undecided = view === 'UNVERIFIED' || view === 'DISMISSED';
  const codReturn = isCodReturn(r);
  const heldReturn = isHeldReturn(r);
  const codHand = isCodHand(r);
  const manual = r.method === 'MANUAL_TRANSFER';
  const from = takeOverFrom(r, meId);
  const takeOverTag = from ? ' (tiếp quản)' : '';

  return (
    <div data-refund-id={r.id} className="min-w-0 rounded-card border border-stone-200 bg-stone-0 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-semibold tabular-nums text-stone-900">{formatVnd(r.amount)}</span>
            <span data-refund-status={view}>
              <ToneBadge tone={CUSTOMER_REFUND_VIEW_TONE[view]}>
                {view === 'DISMISSED' && heldReturn
                  ? HELD_DISMISSED_STATUS_LABEL
                  : codReturn && view === 'DISMISSED'
                  ? COD_DISMISSED_STATUS_LABEL
                  : CUSTOMER_REFUND_VIEW_LABEL[view]}
              </ToneBadge>
            </span>
            <ToneBadge tone="neutral">
              {heldReturn ? (r.reason === 'CANCELLED' ? HELD_CANCEL_KIND_LABEL : HELD_KIND_LABEL) : codHand ? 'Trả hàng COD, có thể đã hoàn tay' : codReturn ? 'Trả hàng COD' : r.kind && r.kind !== 'END_CUSTOMER' ? refundKindLabel(r.kind) : refundReasonLabel(r.reason)}
            </ToneBadge>
          </div>
          <div className="mt-1 text-sm text-stone-600">
            Đơn <span className="break-all font-mono text-xs font-medium text-stone-800">{r.orderCode}</span>
          </div>
        </div>
        <span className="text-xs tabular-nums text-stone-500">Tạo lúc: {fmtDate(r.createdAt)}</span>
      </div>

      <div className="mt-2 space-y-1 text-sm text-stone-600">
        {view === 'WALLET' || undecided ? null : needsBankAccount(r) ? (
          <BankAccountLines refund={r} callContacts={callContacts} />
        ) : (
          <>
            <div>
              Người nhận:{' '}
              {r.recipientName ? (
                <span className="break-words font-medium text-stone-800">{r.recipientName}</span>
              ) : (
                <span className="text-stone-500">Chưa có tên</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span>SĐT:</span>
              {r.phone ? (
                <>
                  <span className="font-medium text-stone-800">{r.phone}</span>
                  {/* Kế toán nhận SĐT đã che (API), chép số che chỉ gây nhầm. */}
                  {!r.phone.includes('*') && <CopyButton text={r.phone} label="Chép SĐT" />}
                </>
              ) : (
                <span className="text-warning-fg">Chưa có SĐT</span>
              )}
            </div>
            {r.mustCall && r.phone?.includes('*') && <AskToCall refund={r} callContacts={callContacts} />}
          </>
        )}
        {!undecided && <div>Phương thức: {manual ? 'Chuyển khoản thủ công' : 'Ví Tubu'}</div>}
      </div>

      {view === 'UNVERIFIED' && (
        <div className="mt-3 space-y-2 border-t border-stone-200 pt-3">
          {heldReturn ? (
            <p className="text-xs text-warning-fg">
              Pancake báo hoàn một phần rồi hoàn cả đơn, trong khi Tubu không có yêu cầu trả hàng nào, nên nhân viên có thể đã hoàn tay một
              phần tiền. Hệ thống giữ lại cả khoản này; khách chưa thấy. Trừ phần nhân viên đã hoàn tay rồi nhập số còn phải hoàn (
              {refundNextStep(r)}
              ); đã hoàn đủ thì bấm &quot;{HELD_DISMISS_LABEL}&quot;.
            </p>
          ) : codHand ? (
            <p className="text-xs text-warning-fg">
              Đơn COD đã giao rồi bị hoàn, hệ thống chưa rõ hãng vận chuyển đã thu tiền chưa; Pancake còn báo hoàn một phần trong khi Tubu không có
              yêu cầu trả hàng nào, nên nhân viên có thể đã hoàn tay một phần. Khách chưa thấy khoản này. Đối chiếu với hãng và nhân viên: đã thu COD thì
              trừ phần đã hoàn tay rồi nhập số còn phải hoàn ({refundNextStep(r)}); hãng chưa thu hoặc đã hoàn tay đủ thì bấm &quot;{COD_DISMISS_LABEL}&quot;.
            </p>
          ) : codReturn ? (
            <p className="text-xs text-warning-fg">
              Đơn COD đã giao rồi bị hoàn, hệ thống chưa rõ hãng vận chuyển đã thu tiền của khách chưa. Khách chưa thấy khoản này. Đối
              chiếu với hãng: đã thu COD thì xác nhận số hoàn (
              {r.userId === null
                ? `đơn CTV lên hộ: ${COD_END_CUSTOMER_NEXT}`
                : 'khách chưa được báo, liên hệ khách để chọn nhận về Ví hay ngân hàng'}
              ); hãng chưa thu thì bấm &quot;
              {COD_DISMISS_LABEL}&quot;.
            </p>
          ) : (
            <p className="text-xs text-warning-fg">
              Pancake báo khách đã trả nhiều hơn tổng đơn. Khách chưa thấy khoản này. Đối chiếu sao kê: đúng là khách chuyển dư thì
              xác nhận số dư thực nhận (
              {r.userId === null
                ? 'đơn CTV lên hộ: khách cuối không được báo, Tubu chuyển khoản tay theo SĐT'
                : 'khách được báo để chọn nhận về Ví hay ngân hàng'}
              ); cùng một lần chuyển hoặc nhân viên sửa đơn trên Pancake thì bấm &quot;{DISMISS_LABEL}&quot;.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex w-full items-center gap-1.5 text-xs text-stone-700 sm:w-auto">
              <span className="shrink-0">{codReturn || heldReturn ? 'Số tiền hoàn cho khách' : 'Số tiền dư thực nhận'}</span>
              <input
                type="text"
                name="overpaidAmount"
                inputMode="numeric"
                autoComplete="off"
                value={groupDigits(overpaid)}
                onChange={(e) => setOverpaid(parseVndInput(e.target.value))}
                disabled={deciding}
                className={`${FIELD_XS} w-36 text-right`}
              />
              <span className="shrink-0">đ</span>
            </label>
            {/* Bận bằng aria-busy/aria-disabled chứ không `disabled`: nút vừa đóng hộp xác nhận đang giữ tiêu điểm, vô hiệu thì Chromium thả tiêu điểm về body. */}
            <button
              type="button"
              className={`${BTN_WARNING} ${BUSY_CLASS}`}
              aria-busy={verifying || undefined}
              aria-disabled={deciding || undefined}
              onClick={() => onVerify?.(overpaid)}
            >
              {heldReturn ? HELD_VERIFY_LABEL : codHand ? COD_HAND_VERIFY_LABEL : codReturn ? COD_VERIFY_LABEL : VERIFY_LABEL}
            </button>
            <button
              type="button"
              className={`${BTN_SECONDARY} ${BUSY_CLASS}`}
              aria-busy={dismissing || undefined}
              aria-disabled={deciding || undefined}
              onClick={onDismiss}
            >
              {heldReturn ? HELD_DISMISS_LABEL : codReturn ? COD_DISMISS_LABEL : DISMISS_LABEL}
            </button>
          </div>
        </div>
      )}

      {view === 'DISMISSED' && (
        <div className="mt-2 space-y-0.5 border-t border-stone-200 pt-2 text-xs text-stone-500">
          {r.completedAt && <div>Bỏ qua lúc: {fmtDate(r.completedAt)}</div>}
          {r.adminNote && (
            <div>
              Lý do: <span className="break-words text-stone-700">{r.adminNote}</span>
            </div>
          )}
          {r.completedBy && (
            <div>
              Admin bỏ qua: <span className="break-words text-stone-700">{r.completedByName || r.completedBy}</span>
            </div>
          )}
        </div>
      )}

      {(view === 'PENDING' || view === 'PROCESSING') && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone-200 pt-3">
          {recorded ? (
            <span className="text-xs text-stone-500">Đã ghi nhận, đang cập nhật danh sách…</span>
          ) : view === 'PENDING' ? (
            <>
              <button type="button" className={BTN_WARNING} onClick={() => onAction('claim')}>
                Bắt đầu chuyển khoản
              </button>
              <span className="text-xs text-stone-500">Khoá nơi nhận trước khi chuyển tiền.</span>
            </>
          ) : (
            <>
              {r.claimedAt && (
                <span className="w-full text-xs text-stone-500">
                  Bắt đầu chuyển lúc {fmtDate(r.claimedAt)}
                  {claimHolderSuffix(r, meId)} — khách không đổi được nơi nhận.
                </span>
              )}
              {from && (
                <span className="w-full text-xs text-warning-fg">
                  Chỉ {from.holder} được xác nhận hoặc trả về hàng chờ. Chắc chắn {from.holder} không chuyển nữa thì tiếp quản
                  kèm lý do (lưu vào lịch sử đơn).
                </span>
              )}
              <button type="button" className={BTN_WARNING} onClick={() => onAction('paid')}>
                {`Đã chuyển khoản${takeOverTag}`}
              </button>
              {onRelease && (
                <button
                  type="button"
                  className={`${BTN_SECONDARY} ${BUSY_CLASS}`}
                  aria-busy={releasing || undefined}
                  aria-disabled={releasing || releaseLocked || undefined}
                  onClick={onRelease}
                >
                  {releasing ? 'Đang trả…' : `Trả về hàng chờ${takeOverTag}`}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {r.status === 'COMPLETED' && (
        <div className="mt-2 space-y-0.5 border-t border-stone-200 pt-2 text-xs text-stone-500">
          {r.completedAt && (
            <div>
              {manual ? 'Đã chuyển lúc' : 'Hoàn lúc'}: {fmtDate(r.completedAt)}
            </div>
          )}
          {r.bankRef && (
            <div>
              Mã tham chiếu: <span className="break-all font-medium text-stone-800">{r.bankRef}</span>
            </div>
          )}
          {r.adminNote && (
            <div>
              Ghi chú: <span className="break-words text-stone-700">{r.adminNote}</span>
            </div>
          )}
          {manual && r.completedBy && (
            <div>
              {r.completedByName ? (
                <>
                  Admin xác nhận: <span className="break-words text-stone-700">{r.completedByName}</span>
                </>
              ) : (
                <>
                  Admin xác nhận (mã): <span className="break-all text-stone-700">{r.completedBy}</span>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Người bị che SĐT không tự gọi được: nói nhờ ai gọi (tra khách bằng mã đơn) và ai nhập tài khoản. */
function AskToCall({ refund: r, callContacts = [] }: { refund: AdminCustomerRefund; callContacts?: string[] }) {
  const who = callContacts.length > 0 ? `${callContacts.join(', ')} (CSKH)` : 'quản trị viên';
  return (
    <div className="break-words text-stone-800">
      Nhờ {who} gọi khách theo mã đơn {r.orderCode} để hỏi tài khoản nhận, rồi quản trị viên nhập khi bấm &quot;Bắt đầu chuyển khoản&quot;.
    </div>
  );
}

function BankAccountLines({ refund: r, callContacts }: { refund: AdminCustomerRefund; callContacts?: string[] }) {
  if (!r.bankAccountNo && r.mustCall) {
    return (
      <div className="text-warning-fg">
        Khách đặt không đăng nhập nên không tự chọn nơi nhận được.
        {r.phone?.includes('*') ? (
          <AskToCall refund={r} callContacts={callContacts} />
        ) : (
          <div className="text-stone-800">Gọi {r.phone} để hỏi tài khoản nhận, nhập khi bấm &quot;Bắt đầu chuyển khoản&quot;.</div>
        )}
      </div>
    );
  }
  if (!r.bankAccountNo) {
    return (
      <div className="text-warning-fg">
        Khách chưa chọn nơi nhận. Khách tự chọn ở chi tiết đơn; nếu khách gửi tài khoản qua hỗ trợ, nhập khi bấm &quot;Bắt đầu chuyển khoản&quot;.
        {r.mustCall === undefined && r.phone && <div className="text-stone-800">Khách đặt không đăng nhập, gọi {r.phone} để hỏi tài khoản nhận.</div>}
      </div>
    );
  }
  return (
    <>
      <div>
        Ngân hàng: <span className="break-words font-medium text-stone-800">{r.bankName || 'Chưa ghi tên ngân hàng'}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span>Số tài khoản:</span>
        <span className="break-all font-medium text-stone-800">{r.bankAccountNo}</span>
        <CopyButton text={r.bankAccountNo} label="Chép STK" />
      </div>
      <div>
        Chủ tài khoản: <span className="break-words font-medium text-stone-800">{r.bankAccountName || 'Chưa có tên'}</span>
      </div>
    </>
  );
}
