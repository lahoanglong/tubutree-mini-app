'use client';

import type { AdminOrder, OrderOpsCounts } from '@/lib/admin-client';
import { cancelReasonLabel } from '@/lib/cancel-reason-labels';
import { formatDateTime } from '@/lib/format-date';
import { useRemaining } from '@/lib/use-remaining';
import { ToneBadge } from './ui';

/** Ô KPI đầu tab Đơn hàng: mỗi ô là một bộ lọc nhanh, bấm lần nữa để tắt. */
export type OrderOpsKey = 'stuck' | 'guest' | 'bankPending' | 'overdueCancelled';

const ACTOR_LABELS: Record<string, string> = {
  ADMIN: 'Quản trị huỷ',
  CUSTOMER: 'Khách huỷ',
  MERCHANT: 'Gian hàng huỷ',
  PANCAKE: 'Sàn báo huỷ',
  SYSTEM: 'Hệ thống huỷ',
};

/** Nhãn ô tự huỷ theo hạn đang cấu hình (mặc định 24 giờ), để nhãn không nói sai khi đổi TTL. */
export const overdueCancelledLabel = (ttlHours?: number) => `Tự huỷ quá hạn chuyển khoản ${ttlHours ?? 24}h`;

const num = (n: number | undefined) => (n === undefined ? '—' : n.toLocaleString('vi-VN'));

export function OrderOpsStrip({
  counts,
  active,
  onToggle,
}: {
  /** Chưa có (đang tải hay lỗi) thì hiện "—", không in 0 để khỏi đọc nhầm là hết việc. */
  counts?: OrderOpsCounts;
  active: Record<OrderOpsKey, boolean>;
  onToggle: (k: OrderOpsKey) => void;
}) {
  // API cũ chưa có số đơn treo và cũng từ chối `queue=stuck`: ẩn ô thay vì để bấm vào báo lỗi.
  const showStuck = !counts || counts.stuckOrders !== undefined;
  const tiles: { k: OrderOpsKey; label: string; value?: number; valueAlert?: boolean; capped?: boolean; sub: string | null; alert: boolean }[] = [
    ...(showStuck
      ? [
          {
            k: 'stuck' as const,
            label: `Quá ${counts?.stuckDays ?? 3} ngày chưa xử lý`,
            value: counts?.stuckOrders,
            valueAlert: (counts?.stuckOrders ?? 0) > 0,
            sub: null,
            alert: false,
          },
        ]
      : []),
    {
      k: 'guest',
      label: 'Khách vãng lai (Web)',
      value: counts?.guestWeb,
      sub: counts ? `${num(counts.guestWebUnmerged)} chưa gộp Zalo` : null,
      alert: false,
    },
    {
      k: 'bankPending',
      label: 'Chờ chuyển khoản',
      value: counts?.bankTransferPending,
      sub: counts && counts.bankTransferOverdue > 0 ? `${num(counts.bankTransferOverdue)} quá hạn` : null,
      alert: (counts?.bankTransferOverdue ?? 0) > 0,
    },
    {
      k: 'overdueCancelled',
      label: overdueCancelledLabel(counts?.ttlHours),
      value: counts?.overdueCancelled,
      capped: counts?.overdueCancelledCapped === true,
      sub: null,
      alert: false,
    },
  ];
  return (
    <div role="group" aria-label="Lọc nhanh vận hành đơn" data-order-ops className={`grid gap-2 ${showStuck ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'}`}>
      {tiles.map((t) => {
        const on = active[t.k];
        return (
          <button
            key={t.k}
            type="button"
            aria-pressed={on}
            data-ops-tile={t.k}
            onClick={() => onToggle(t.k)}
            className={`flex min-h-[44px] min-w-0 flex-col items-start rounded-card border px-2.5 py-2 text-left shadow-card ${
              on ? 'border-forest-600 bg-forest-50' : 'border-stone-200 bg-stone-0 hover:bg-stone-50'
            }`}
          >
            <span className="text-[11px] font-medium leading-tight text-stone-600">{t.label}</span>
            <span className={`mt-0.5 font-display text-xl font-semibold tabular-nums leading-none ${t.valueAlert ? 'text-danger-fg' : 'text-stone-900'}`}>{num(t.value)}{t.capped ? '+' : ''}</span>
            {t.sub && <span className={`mt-1 text-[11px] font-medium tabular-nums leading-tight ${t.alert ? 'text-danger-fg' : 'text-stone-500'}`}>{t.sub}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Số ngày đơn đứng yên ở "đã xác nhận" hoặc "đã đóng gói"; máy chủ chỉ trả khi đã quá mốc cấu hình. */
export function OrderStuckLine({ order: o }: { order: AdminOrder }) {
  if (!o.stuckDays) return null;
  return <span data-stuck-days className="block text-[11px] font-medium tabular-nums text-danger-fg">Treo {o.stuckDays} ngày</span>;
}

/** Badge nguồn khách: đơn vãng lai (chưa gộp) hay đơn vãng lai web đã gộp vào tài khoản Zalo. */
export function OrderGuestBadge({ order: o }: { order: AdminOrder }) {
  if (o.guestSource === 'guest') return <ToneBadge tone="warning">Vãng lai</ToneBadge>;
  if (o.guestSource === 'merged') return <ToneBadge tone="info">Đã gộp Zalo</ToneBadge>;
  return null;
}

/** SĐT hiện ở dòng khách: đơn vãng lai web không có SĐT tài khoản, lấy SĐT khách gõ lúc đặt. */
export function orderCustomerPhone(o: AdminOrder): string | null {
  return o.user?.phone ?? o.guestPhone ?? null;
}

/** Câu số tin MSS đã nhắc chuyển khoản (khối payment_rescue, hợp đồng W4-02). MSS chưa báo (đơn cũ, MSS bản cũ) thì null, không hiện gì. */
export function orderReminderText(o: Pick<AdminOrder, 'paymentRemindersSent' | 'paymentLastRemindedAt'>): string | null {
  const n = o.paymentRemindersSent ?? null;
  const at = o.paymentLastRemindedAt ? formatDateTime(o.paymentLastRemindedAt) : null;
  if (n === null && at === null) return null;
  if (n === 0) return 'Chưa gửi tin nhắc chuyển khoản';
  const head = n === null ? 'Đã nhắc chuyển khoản' : `Đã nhắc chuyển khoản ${n} lần`;
  return at ? `${head} · gần nhất ${at}` : head;
}

function OrderPaymentReminders({ order: o }: { order: AdminOrder }) {
  const text = orderReminderText(o);
  return text ? <span data-payment-reminders className="block text-[11px] tabular-nums leading-snug text-stone-600">{text}</span> : null;
}

/**
 * Dòng hạn chuyển khoản của đơn chờ tiền: còn hạn ghi giờ, đã qua hạn tô đỏ (cron sắp huỷ, hoặc đơn được giữ vì khoản chưa gắn), kèm số
 * tin MSS đã nhắc. Đơn đã trả hay đã huỷ không hiện số nhắc ở đây (đơn tự huỷ quá hạn hiện ở dòng lý do huỷ).
 */
export function OrderPaymentDeadline({ order: o, now = Date.now() }: { order: AdminOrder; now?: number }) {
  const reminders = o.status === 'PENDING_PAYMENT' ? <OrderPaymentReminders order={o} /> : null;
  const partnerDeadline = o.autoCancelAt === undefined ? null : (o.paymentHoldUntil ?? o.paymentDeadline);
  if (partnerDeadline) {
    return (
      <>
        <PartnerDeadlineLine deadline={partnerDeadline} autoCancelAt={o.autoCancelAt ?? null} />
        {reminders}
      </>
    );
  }
  if (!o.paymentDeadline) return reminders;
  const overdue = Date.parse(o.paymentDeadline) <= now;
  return (
    <>
      <span data-payment-deadline className={`block text-[11px] font-medium tabular-nums ${overdue ? 'text-danger-fg' : 'text-stone-600'}`}>
        {overdue ? `Quá hạn CK từ ${formatDateTime(o.paymentDeadline)}` : `Hạn CK ${formatDateTime(o.paymentDeadline)}`}
      </span>
      {reminders}
    </>
  );
}

/** Hạn của đơn hoa chuyển khoản trước, đếm ngược: còn hạn đếm tới hạn khách trả, quá hạn đếm tới lúc hệ thống tự huỷ. */
function PartnerDeadlineLine({ deadline, autoCancelAt }: { deadline: string; autoCancelAt: string | null }) {
  const toDeadline = useRemaining(deadline);
  const toCancel = useRemaining(autoCancelAt);
  const cancelText = !autoCancelAt
    ? 'Hệ thống không tự huỷ, cần xem đơn'
    : toCancel.expired
      ? 'Hệ thống sắp tự huỷ'
      : toCancel.text.replace(/^Còn /, 'Tự huỷ sau ');
  return (
    <span data-payment-deadline className={`block text-[11px] font-medium tabular-nums ${toDeadline.expired ? 'text-danger-fg' : 'text-stone-600'}`}>
      {toDeadline.expired ? `Quá hạn CK từ ${formatDateTime(deadline)} · ${cancelText}` : `Hạn CK ${formatDateTime(deadline)} · ${toDeadline.text}`}
    </span>
  );
}

/** Lý do huỷ và lúc nhả giữ kho (cùng transaction với lần huỷ) của đơn đã huỷ. */
export function OrderCancellationLine({ order: o }: { order: AdminOrder }) {
  const c = o.status === 'CANCELLED' ? o.cancellation : null;
  if (!c) return null;
  const who = c.overdue ? 'Tự huỷ quá hạn CK' : (ACTOR_LABELS[c.actorType] ?? c.actorType);
  // Không lặp lý do đã đọc được ở chỗ khác trên dòng: `who` của đơn quá hạn và đơn gian hàng huỷ, ghi chú của khách tự huỷ, ghi chú của đơn cũ.
  const saidByWho = c.overdue || c.reasonCode === 'SELLER';
  const saidByNote = !!c.note && (!c.reasonCode || c.actorType === 'CUSTOMER');
  const reason = saidByWho || saidByNote ? null : c.reasonCode ? cancelReasonLabel(c.reasonCode) : 'Không rõ lý do';
  return (
    <span data-cancellation className="block text-[11px] leading-snug text-stone-600">
      <span className={c.overdue ? 'font-medium text-danger-fg' : 'font-medium text-stone-700'}>{who}</span>
      <span className="tabular-nums"> · nhả kho {formatDateTime(c.at)}</span>
      {reason && <span className="block text-stone-700">{reason}</span>}
      {c.note && <span className="block break-words text-stone-500">{c.note}</span>}
      {c.overdue && <OrderPaymentReminders order={o} />}
    </span>
  );
}
