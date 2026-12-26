'use client';

import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  approvePayout,
  getPitReport,
  listPayouts,
  markPayoutPaid,
  rejectPayout,
  type AdminPayout,
  type AdminPayoutStatus,
} from '@/lib/admin-client';
import { formatVnd } from '@/lib/shop-client';
import { PAYOUT_STATUS_LABEL, PAYOUT_STATUS_ORDER, payoutActions, rejectPayoutReasonError } from '@/lib/payout-admin';
import { BTN_DANGER_OUTLINE, BTN_LINK, BTN_PRIMARY, BTN_SMALL, FIELD_CLASS, INPUT_CLASS, ScrollRegion, TOUCH_H, ToneBadge, chipClass, LoadError, Field, ListSkeleton, TableSkeleton } from './ui';
import { SideDrawer, useNarrowScreen } from './side-drawer';
import { RowMenu } from '@/app/merchant/row-menu';
import { useConfirm } from './confirm-dialog';
import { VnMonthInput } from './vn-date-input';
import type { Tone } from '@/lib/recycling';
import { formatDateTime } from '@/lib/format-date';
import { actionErrorText } from '@/lib/admin-error-text';
import { ApiError } from '@/lib/client-api';
import { settleWithin } from '@/lib/settle-within';
import { useLockedMutation } from '@/components/game/use-locked-mutation';
import { peekPayoutSeed, seedPayoutFilter } from './inbox-filter-seeds';

const PAID_RELOAD_HINT = 'Tải lại danh sách để xem lệnh đã sang "Đã chi" chưa trước khi chi lần nữa.';
const RELOAD_HINT = 'Tải lại danh sách để xem trạng thái hiện tại của lệnh.';

const STATUS_TONE: Record<AdminPayoutStatus, Tone> = {
  REQUESTED: 'warning',
  APPROVED: 'info',
  PAID: 'success',
  REJECTED: 'danger',
};

export { seedPayoutFilter };

/** Lời lỗi theo id lệnh rút: đặt hoặc thay lời của đúng lệnh đó, `null` thì gỡ; lời của lệnh khác giữ nguyên. */
function withNotice(all: Record<string, string>, id: string, message: string | null): Record<string, string> {
  if (message === null) {
    if (!(id in all)) return all;
    const next = { ...all };
    delete next[id];
    return next;
  }
  return { ...all, [id]: message };
}

/**
 * Tab "Thuế" của mục Hoa hồng: bảng khấu trừ theo tháng, và các lệnh rút ngân hàng cũ (hoa hồng / Ví Tubu → ngân hàng; rút đã bỏ, chỉ còn lệnh tạo
 * trước đó) khi còn lệnh chờ duyệt hoặc chờ chi. Lệnh đã xong xem ở "Thêm", "Lịch sử chi hoa hồng".
 * `canReview=false` (nhân viên KE_TOAN): chỉ chi lệnh đã được ADMIN duyệt, nên ưu tiên mở hàng "Đã duyệt, chờ chuyển khoản".
 * `standalone`: không có hàng tab ở trên (người xem chỉ mở được tab này) nên tiêu đề phải hiện.
 */
export function PayoutAdminTab({ canReview = true, standalone = false }: { canReview?: boolean; standalone?: boolean }) {
  const [seed] = useState(peekPayoutSeed);
  useEffect(() => {
    seedPayoutFilter(null);
  }, []);
  const [history, setHistory] = useState(false);
  const pending = useQuery({
    queryKey: ['admin-payouts', 'pending-counts'],
    queryFn: async () => {
      const [requested, approved] = await Promise.all([listPayouts('REQUESTED', 1, 1), listPayouts('APPROVED', 1, 1)]);
      return { REQUESTED: requested.meta.total, APPROVED: approved.meta.total };
    },
  });
  // Đã hiện thì giữ tới khi rời màn: xử lý xong lệnh cuối mà khối biến mất thì mất luôn lời báo lỗi của lệnh chi tiền vừa rồi.
  const [legacyFilter, setLegacyFilter] = useState<AdminPayoutStatus | null>(seed);
  // Đang đọc lại thì đợi: số trong bộ nhớ đệm có thể từ trước khi chủ duyệt lệnh, mở theo nó là đứng ở hàng rỗng.
  if (!legacyFilter && pending.data && !pending.isFetching) {
    const order = canReview ? (['REQUESTED', 'APPROVED'] as const) : (['APPROVED', 'REQUESTED'] as const);
    const waiting = order.find((s) => pending.data[s] > 0);
    if (waiting) setLegacyFilter(waiting);
  }
  const legacy = legacyFilter ? (
    <section className="space-y-3">
      <h3 className="text-base font-semibold text-stone-900">Lệnh rút ngân hàng cũ</h3>
      <p className="text-xs text-stone-600">Tubu Tree đã bỏ rút tiền về ngân hàng; đây là các lệnh tạo trước đó còn phải xử lý.</p>
      <PayoutList canReview={canReview} initialFilter={legacyFilter} />
    </section>
  ) : (
    pending.isError && (
      <LoadError onRetry={() => void pending.refetch()} retrying={pending.isFetching}>
        Không đọc được số lệnh rút ngân hàng cũ còn chờ.
      </LoadError>
    )
  );

  return (
    <div className="space-y-4">
      {seed && legacy}
      <PitReportSection standalone={standalone} onOpenHistory={() => setHistory(true)} />
      {!seed && legacy}
      {history && (
        <SideDrawer title="Lịch sử chi hoa hồng" onClose={() => setHistory(false)}>
          <PayoutList canReview={canReview} initialFilter="PAID" readOnly />
        </SideDrawer>
      )}
    </div>
  );
}

/**
 * Danh sách lệnh chi hoa hồng theo trạng thái. Từ chối BẮT BUỘC lý do và TỰ ĐỘNG hoàn tiền/commission (BE: AffiliateService.rejectPayout), không cần
 * thao tác hoàn tiền thủ công nào thêm ở đây. `readOnly`: ngăn lịch sử đóng được bất cứ lúc nào nên không có nút duyệt hay chi, tránh mất lời báo lỗi.
 */
function PayoutList({ canReview, initialFilter, readOnly = false }: { canReview: boolean; initialFilter: AdminPayoutStatus; readOnly?: boolean }) {
  const [filter, setFilter] = useState<AdminPayoutStatus | ''>(initialFilter);
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['admin-payouts', filter, page],
    queryFn: () => listPayouts(filter || undefined, page),
  });
  const totalPages = q.data ? Math.max(1, Math.ceil(q.data.meta.total / q.data.meta.limit)) : 1;
  // Lời lỗi của lệnh ghi nằm ở đây, ngoài dòng: tải lại làm dòng rời bộ lọc (lệnh đã được xử lý ở máy khác) thì lời lỗi vẫn còn.
  // Mỗi lệnh một lời: lệnh ở dòng khác (thành công hay lỗi) không được xoá hay thay lời nhắc tải lại của lệnh chi tiền vừa gặp lỗi.
  const [notices, setNotices] = useState<Record<string, string>>({});

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Lọc theo trạng thái">
        {[...PAYOUT_STATUS_ORDER, ''].map((s) => (
          <button
            key={s || 'all'}
            type="button"
            role="tab"
            aria-selected={filter === s}
            onClick={() => {
              setFilter(s as AdminPayoutStatus | '');
              setPage(1);
              setNotices({});
            }}
            className={chipClass(filter === s)}
          >
            {s ? PAYOUT_STATUS_LABEL[s as AdminPayoutStatus] : 'Tất cả'}
          </button>
        ))}
      </div>
      {Object.entries(notices).map(([id, text]) => (
        <p key={id} role="alert" className="text-sm text-danger-fg">
          {text}
        </p>
      ))}
      {q.isLoading && <ListSkeleton label="Đang tải danh sách lệnh rút" rows={4} className="h-16" />}
      {q.isError && (
        <p className="text-sm text-danger-fg">
          Không tải được danh sách lệnh rút.{' '}
          <button type="button" className={`${BTN_LINK} text-sm`} onClick={() => void q.refetch()}>
            Thử lại
          </button>
        </p>
      )}
      <div className="space-y-2">
        {q.data?.data.map((p) => (
          <PayoutRow key={p.id} payout={p} canReview={canReview} readOnly={readOnly} onError={(message) => setNotices((all) => withNotice(all, p.id, message))} />
        ))}
        {q.data?.data.length === 0 && (
          <p className="rounded-card border border-stone-200 bg-stone-0 p-6 text-center text-sm text-stone-500">
            Không có lệnh rút nào{filter ? ` ở trạng thái "${PAYOUT_STATUS_LABEL[filter]}"` : ''}.
          </p>
        )}
      </div>

      {q.data && totalPages > 1 && (
        <div className="flex items-center justify-between px-2 text-sm text-stone-600">
          <span>
            Tổng: <b className="text-stone-900">{q.data.meta.total}</b> lệnh rút
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className={BTN_SMALL}>
              ← Trước
            </button>
            <span className="text-xs">
              Trang {page}/{totalPages}
            </span>
            <button type="button" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages} className={BTN_SMALL}>
              Sau →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Tháng hiện tại theo giờ VN, dạng YYYY-MM (mặc định của ô chọn tháng). */
function currentVnMonth(now = new Date()): string {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 7);
}

type PitRow = Awaited<ReturnType<typeof getPitReport>>['rows'][number];

function TaxId({ row: r }: { row: PitRow }) {
  if (r.taxId) return <>{r.taxId}</>;
  return r.taxWithheld > 0 ? <span className="font-medium text-danger-fg">Thiếu MST/CCCD</span> : <span className="text-stone-500">—</span>;
}

/** Màn hẹp: mỗi người nhận một thẻ, đủ các cột của bảng mà không phải kéo ngang. */
function PitCards({ rows }: { rows: PitRow[] }) {
  return (
    <ul aria-label="Báo cáo khấu trừ thuế thu nhập cá nhân theo người nhận" className="divide-y divide-stone-100 rounded-card border border-stone-200 bg-stone-0 text-xs text-stone-600">
      {rows.map((r) => (
        <li key={r.userId} data-pit-row className="space-y-0.5 px-3 py-2">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className="min-w-0 break-words font-medium text-stone-900">{r.fullName || r.userId}</span>
            <span className="shrink-0 font-semibold text-stone-900">Thuế {formatVnd(r.taxWithheld)}</span>
          </div>
          <div>
            {r.phone && `${r.phone} · `}
            {r.taxId && 'MST/CCCD '}
            {(r.taxId || r.taxWithheld > 0) && (
              <>
                <TaxId row={r} /> ·{' '}
              </>
            )}
            {r.payoutCount} lần chi
          </div>
          <div>
            Thu nhập {formatVnd(r.grossAmount)} · Thực nhận {formatVnd(r.netAmount)}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Báo cáo khấu trừ thuế thu nhập cá nhân theo tháng: số liệu để kế toán kê khai và cấp chứng từ khấu trừ cho cộng tác viên (SELLER-11). */
function PitReportSection({ standalone, onOpenHistory }: { standalone: boolean; onOpenHistory: () => void }) {
  const narrow = useNarrowScreen();
  const [month, setMonth] = useState(currentVnMonth);
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const q = useQuery({ queryKey: ['admin-pit-report', month], queryFn: () => getPitReport(month), enabled: valid });
  const [y, m] = month.split('-');

  return (
    <section aria-label="Thuế thu nhập cá nhân theo tháng" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={standalone ? 'text-base font-semibold text-stone-900' : 'sr-only'}>Thuế</h2>
        <VnMonthInput ariaLabel="Tháng báo cáo" value={month} onChange={setMonth} className={`${FIELD_CLASS} ${TOUCH_H}`} />
        {q.data && !narrow && <PitTotals month={`${m}/${y}`} totals={q.data.totals} className="min-w-0 flex-1" />}
        <div className="ml-auto shrink-0">
          <RowMenu label="Thêm" showLabel items={[{ label: 'Lịch sử chi hoa hồng', onSelect: onOpenHistory }]} />
        </div>
      </div>
      {!valid && <p className="text-sm text-stone-600">Chọn đủ tháng và năm để xem báo cáo.</p>}
      {q.isLoading && valid && <TableSkeleton label="Đang tải báo cáo thuế" rows={5} />}
      {q.isError && <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>Không tải được báo cáo thuế.</LoadError>}
      {q.data && (
        <>
          {q.data.rows.length === 0 ? (
            <p className="rounded-card border border-stone-200 bg-stone-0 p-4 text-center text-sm text-stone-500">
              Không có lần chi hoa hồng nào trong tháng này.
            </p>
          ) : narrow ? (
            <PitCards rows={q.data.rows} />
          ) : (
            <ScrollRegion
              label="Báo cáo khấu trừ thuế thu nhập cá nhân theo người nhận"
              className="rounded-card border border-stone-200 bg-stone-0 shadow-card"
            >
              <table className="w-full min-w-[720px] text-left text-xs">
                <thead className="bg-stone-50 text-stone-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Người nhận</th>
                    <th className="px-3 py-2 font-medium">MST/CCCD</th>
                    <th className="px-3 py-2 text-right font-medium">Số lần chi</th>
                    <th className="px-3 py-2 text-right font-medium">Thu nhập</th>
                    <th className="px-3 py-2 text-right font-medium">Thuế đã khấu trừ</th>
                    <th className="px-3 py-2 text-right font-medium">Thực nhận</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {q.data.rows.map((r) => (
                    <tr key={r.userId}>
                      <td className="px-3 py-2">
                        <span className="font-medium text-stone-900">{r.fullName || r.userId}</span>
                        {r.phone && <span className="block text-stone-500">{r.phone}</span>}
                      </td>
                      <td className="px-3 py-2">
                        <TaxId row={r} />
                      </td>
                      <td className="px-3 py-2 text-right">{r.payoutCount}</td>
                      <td className="px-3 py-2 text-right">{formatVnd(r.grossAmount)}</td>
                      <td className="px-3 py-2 text-right font-semibold">{formatVnd(r.taxWithheld)}</td>
                      <td className="px-3 py-2 text-right">{formatVnd(r.netAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollRegion>
          )}
          {narrow && <PitTotals month={`${m}/${y}`} totals={q.data.totals} />}
        </>
      )}
      <p className="text-xs text-stone-600">
        Gộp mọi lần chi hoa hồng trong tháng (giờ Việt Nam) theo người nhận, để kê khai thuế thu nhập cá nhân; MST/CCCD do người nhận tự khai.
      </p>
    </section>
  );
}

function PitTotals({ month, totals: t, className = '' }: { month: string; totals: Awaited<ReturnType<typeof getPitReport>>['totals']; className?: string }) {
  return (
    <p className={`text-sm text-stone-700 ${className}`}>
      Tổng tháng {month}: {t.recipients} người nhận · thu nhập {formatVnd(t.grossAmount)} · thuế đã khấu trừ {formatVnd(t.taxWithheld)} · thực chi{' '}
      {formatVnd(t.netAmount)}
    </p>
  );
}

type Action = 'approve' | 'reject' | 'markPaid';

/** Người nhận, số tiền, ngân hàng và STK: để người bấm đối chiếu đúng lệnh, không nhầm với lệnh cùng số tiền của người khác. */
function recipientLines(p: AdminPayout): string {
  const who = p.user?.fullName || p.user?.phone || p.userId;
  const bank = p.bankInfo;
  const lines = [`Cộng tác viên: ${who}${p.user?.referralCode ? ` (mã ${p.user.referralCode})` : ''}`, `Số tiền: ${formatVnd(p.amount)}`];
  lines.push(bank && (bank.bankName || bank.accountNumber) ? `Ngân hàng: ${bank.bankName ?? ''} · STK ${bank.accountNumber ?? ''} · ${bank.accountName ?? ''}` : 'Ngân hàng: cộng tác viên chưa khai tài khoản');
  return lines.join('\n');
}

/**
 * `onError` có thì lời lỗi của lệnh ghi (máy chủ từ chối) đi lên danh sách thay vì nằm trong dòng, vì tải lại có thể gỡ dòng khỏi bộ lọc;
 * ở đó nó đứng riêng cho từng lệnh nên phải nêu số tiền, người nhận và mã lệnh. Lỗi nhập liệu (thiếu lý do) luôn hiện ngay trên dòng.
 */
export function PayoutRow({ payout: p, canReview = true, readOnly = false, onError }: { payout: AdminPayout; canReview?: boolean; readOnly?: boolean; onError?: (message: string | null) => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [bankRef, setBankRef] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const flow = payoutActions(p.status);
  const acts = canReview ? flow : { ...flow, approve: false, reject: false };
  const { confirm, dialog } = useConfirm();

  const userLabel = p.user?.fullName || p.user?.phone || p.userId;
  const reportServerError = (message: string | null) => {
    if (!onError) return setErr(message);
    onError(message === null ? null : `Lệnh rút ${formatVnd(p.amount)} của ${userLabel} (mã ${p.id.slice(-6)}): ${message}`);
  };
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-payouts'] });
  // Khoá giữ tới khi danh sách làm mới về (tối đa 4 giây): nhả sớm thì lệnh vừa duyệt/chi còn nút của trạng thái cũ và bấm lại được.
  const mut = useLockedMutation({
    mutationFn: (a: Action) => {
      if (a === 'approve') return approvePayout(p.id, text, p.amount);
      if (a === 'reject') return rejectPayout(p.id, text);
      return markPayoutPaid(p.id, bankRef, text, p.amount);
    },
    onSuccess: () => {
      setErr(null);
      reportServerError(null);
      setText('');
      setBankRef('');
      return settleWithin(refresh());
    },
    onError: (e, a) => {
      const text = actionErrorText(e);
      // Chữ của máy chủ không cho biết thao tác đã ghi hay chưa (5xx vẫn có thể mang lời tiếng Việt), nên cần nhắc tải lại khi
      // lỗi không phải 4xx; 4xx là lời nghiệp vụ đã nói rõ kết quả.
      const unsure = !(e instanceof ApiError) || e.status >= 500;
      reportServerError(unsure ? `${text} ${a === 'markPaid' ? PAID_RELOAD_HINT : RELOAD_HINT}` : text);
      // Khác quy tắc chung (chỉ 400/404/409 mới CHỜ tải lại trước khi nhả khoá): lệnh duyệt/chi tiền nào lỗi cũng chờ tải lại xong rồi mới nhả khoá, vì trạng thái có thể vừa bị admin khác đổi
      // hoặc lệnh đã ghi rồi mới lỗi mạng/5xx, và nhả sớm thì nút còn hiện với trạng thái cũ. Trên production MutationCache vẫn làm cũ khoá admin-* ở mọi lỗi, nhưng không chờ.
      return settleWithin(refresh());
    },
  });
  const acting = (a: Action) => mut.isPending && mut.variables === a;

  const recipient = recipientLines(p);

  const run = async (a: Action) => {
    if (mut.isPending) return;
    setErr(null);
    reportServerError(null);
    if (a === 'approve') {
      // Sau khi duyệt, lệnh chỉ còn đường chi: không từ chối hay hoàn lại được nữa.
      const ok = await confirm({
        title: 'Duyệt lệnh rút tiền',
        message: `${recipient}\n\nSau khi duyệt, lệnh KHÔNG còn từ chối hay hoàn tiền cho cộng tác viên được nữa; kế toán sẽ chuyển khoản theo thông tin trên.`,
        confirmLabel: 'Duyệt lệnh rút',
        cancelLabel: 'Chưa duyệt',
        tone: 'danger',
      });
      if (!ok) return;
    }
    if (a === 'reject') {
      const e = rejectPayoutReasonError(text);
      if (e) return setErr(e);
      const ok = await confirm({
        title: 'Từ chối lệnh rút tiền',
        message: `Từ chối lệnh rút ${formatVnd(p.amount)}? Tiền/hoa hồng sẽ được HOÀN LẠI cho cộng tác viên.`,
        confirmLabel: 'Từ chối',
        cancelLabel: 'Không từ chối',
        tone: 'danger',
      });
      if (!ok) return;
    }
    if (a === 'markPaid') {
      const ok = await confirm({
        title: 'Xác nhận đã chuyển khoản',
        message: `Xác nhận ĐÃ CHUYỂN KHOẢN ${formatVnd(p.amount)} cho cộng tác viên?\n\n${recipient}\nMã giao dịch: ${bankRef.trim() || 'chưa nhập'}`,
        confirmLabel: 'Đã chuyển khoản',
        tone: 'danger',
      });
      if (!ok) return;
    }
    mut.mutate(a);
  };

  const bank = p.bankInfo;
  const actionable = !readOnly && (acts.approve || acts.reject || acts.markPaid);

  return (
    <div className="rounded-card border border-stone-200 bg-stone-0 p-4 tabular-nums">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-stone-900">{formatVnd(p.amount)}</span>
            {p.fee > 0 && <span className="text-xs text-stone-500">(đã trừ phí {formatVnd(p.fee)})</span>}
            <ToneBadge tone={STATUS_TONE[p.status]}>{PAYOUT_STATUS_LABEL[p.status]}</ToneBadge>
            {p.method === 'WALLET_BALANCE' && <ToneBadge tone="info">Chuyển vào Ví Tubu</ToneBadge>}
          </div>
          <div className="mt-0.5 text-sm text-stone-600">
            Cộng tác viên: <span className="font-medium text-stone-800">{userLabel}</span>
            {p.user?.referralCode ? ` · mã ${p.user.referralCode}` : ''}
          </div>
          {(p.taxWithheld ?? 0) > 0 && (
            <div className="mt-0.5 text-xs text-stone-600">
              Hoa hồng {formatVnd(p.grossAmount ?? p.amount + (p.taxWithheld ?? 0))} · khấu trừ thuế thu nhập cá nhân {formatVnd(p.taxWithheld ?? 0)}
              {(p.taxRefunded ?? 0) > 0 ? ` · đã hoàn ${formatVnd(p.taxRefunded ?? 0)} vào Ví` : ''}
              {p.taxId ? ` · MST/CCCD ${p.taxId}` : ''}
            </div>
          )}
          {bank && (bank.bankName || bank.accountNumber) && (
            <div className="mt-0.5 text-xs text-stone-600">
              {bank.bankName} · STK {bank.accountNumber} · {bank.accountName}
            </div>
          )}
        </div>
        <span className="text-xs text-stone-500">{formatDateTime(p.requestedAt)}</span>
      </div>

      {(p.rejectionReason || p.adminNote || p.reviewedAt || p.paidAt || p.bankRef) && (
        <div className="mt-2 space-y-0.5 text-xs text-stone-500">
          {p.rejectionReason && (
            <div>
              Lý do từ chối: <span className="font-medium text-danger-fg">{p.rejectionReason}</span>
            </div>
          )}
          {p.adminNote && (
            <div>
              Ghi chú admin: <span className="text-stone-700">{p.adminNote}</span>
            </div>
          )}
          {p.reviewedAt && <div>Xử lý lúc: {formatDateTime(p.reviewedAt)}</div>}
          {p.bankRef && (
            <div>
              Mã giao dịch NH: <span className="font-medium text-stone-800">{p.bankRef}</span>
            </div>
          )}
          {p.paidAt && <div>Đã chuyển khoản lúc: {formatDateTime(p.paidAt)}</div>}
        </div>
      )}

      {!canReview && flow.approve && <p className="mt-2 text-xs text-stone-500">Chờ quản trị viên duyệt trước khi chuyển khoản.</p>}

      {actionable && (
        <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-stone-200 pt-3">
          <Field label={acts.reject ? 'Ghi chú / lý do (bắt buộc khi từ chối)' : 'Ghi chú (tuỳ chọn)'} className="min-w-[200px] flex-1">
            <input
              value={text}
              maxLength={500}
              onChange={(e) => setText(e.target.value)}
              className={INPUT_CLASS}
              disabled={mut.isPending}
            />
          </Field>
          {acts.markPaid && (
            <Field label="Mã giao dịch ngân hàng (tuỳ chọn)" className="min-w-[160px] flex-1">
              <input
                value={bankRef}
                maxLength={100}
                onChange={(e) => setBankRef(e.target.value)}
                className={INPUT_CLASS}
                disabled={mut.isPending}
              />
            </Field>
          )}
          {acts.approve && (
            <button
              type="button"
              onClick={() => run('approve')}
              aria-busy={acting('approve') || undefined}
              aria-disabled={mut.isPending || undefined}
              className={`${BTN_PRIMARY} aria-disabled:opacity-60`}
            >
              Duyệt
            </button>
          )}
          {acts.reject && (
            <button
              type="button"
              onClick={() => run('reject')}
              aria-busy={acting('reject') || undefined}
              aria-disabled={mut.isPending || undefined}
              className={`${BTN_DANGER_OUTLINE} aria-disabled:opacity-60`}
            >
              Từ chối (hoàn tiền)
            </button>
          )}
          {acts.markPaid && (
            <button
              type="button"
              onClick={() => run('markPaid')}
              aria-busy={acting('markPaid') || undefined}
              aria-disabled={mut.isPending || undefined}
              className={`${TOUCH_H} rounded-control bg-info-fg px-3.5 py-1.5 text-sm font-medium text-stone-0 hover:brightness-90 aria-disabled:opacity-60`}
            >
              Đã chuyển khoản
            </button>
          )}
          {mut.isPending && <span className="text-xs text-stone-500">Đang lưu…</span>}
        </div>
      )}
      {err && (
        <p role="alert" className="mt-2 text-sm text-danger-fg">
          {err}
        </p>
      )}
      {dialog}
    </div>
  );
}
