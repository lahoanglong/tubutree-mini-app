'use client';

import { ORDER_STATUS_CHIPS } from '@/app/admin/_tabs/order-status';
import type { AdminOrder, InboxKey, OrderOpsCounts, OrderQueue } from '@/lib/admin-client';
import { cancelReasonLabel } from '@/lib/cancel-reason-labels';
import { formatDateTime } from '@/lib/format-date';
import { useRemaining } from '@/lib/use-remaining';
import { FIELD_CLASS, ToneBadge, TOUCH_H } from './ui';

const ACTOR_LABELS: Record<string, string> = {
  ADMIN: 'Quản trị huỷ',
  CUSTOMER: 'Khách huỷ',
  MERCHANT: 'Gian hàng huỷ',
  PANCAKE: 'Sàn báo huỷ',
  SYSTEM: 'Hệ thống huỷ',
};

/** Nhãn ô tự huỷ theo hạn đang cấu hình (mặc định 24 giờ), để nhãn không nói sai khi đổi TTL. */
export const overdueCancelledLabel = (ttlHours?: number) => `Tự huỷ quá hạn chuyển khoản ${ttlHours ?? 24}h`;

const num = (n: number) => n.toLocaleString('vi-VN');

/** Nhãn kèm số đơn; chưa có số (đang tải, lỗi) hoặc bằng 0 thì chỉ còn nhãn, không in "(0)". */
export const labelWithCount = (label: string, count: number | undefined, note = '') => (count ? `${label} (${num(count)}${note})` : label);

const QUEUE_PREFIX = 'queue:';

/** Giá trị của ô trạng thái: một trạng thái đơn, hoặc `queue:<hàng đợi>` (kèm trạng thái khi thu hẹp đơn treo). */
export function parseOrderStatusValue(value: string): { queue: OrderQueue | ''; status: string } {
  if (!value.startsWith(QUEUE_PREFIX)) return { queue: '', status: value };
  const [queue, status = ''] = value.slice(QUEUE_PREFIX.length).split(':');
  return { queue: queue as OrderQueue, status };
}

/**
 * Ô trạng thái của tab Đơn hàng, kèm số đơn. Hàng đợi việc nằm chung ô vì mỗi hàng đợi tự đặt trạng thái của nó: chọn cái này là bỏ cái
 * kia. Riêng đơn treo gồm hai trạng thái nên khi đang chọn thì có thêm hai lựa chọn thu hẹp.
 */
export function OrderStatusSelect({
  status,
  queue,
  counts,
  statusCount,
  inboxCount,
  onChange,
  className = '',
}: {
  status: string;
  queue: OrderQueue | '';
  counts?: OrderOpsCounts;
  statusCount: (k: string) => number | undefined;
  inboxCount: (k: InboxKey) => number | undefined;
  onChange: (value: string) => void;
  className?: string;
}) {
  const stuckDays = counts?.stuckDays ?? 3;
  // API cũ chưa có số đơn treo và cũng từ chối `queue=stuck`: ẩn lựa chọn thay vì để chọn vào báo lỗi.
  const showStuck = queue === 'stuck' || !counts || counts.stuckOrders !== undefined;
  const queues: { value: string; label: string }[] = [
    { value: 'to_pack', label: labelWithCount('Cần đóng gói', inboxCount('ordersToPack')) },
    {
      value: 'bank_transfer_to_confirm',
      label: labelWithCount('Chờ chuyển khoản', counts?.bankTransferPending, counts?.bankTransferOverdue ? `, ${num(counts.bankTransferOverdue)} quá hạn` : ''),
    },
    { value: 'partner_transfer_to_confirm', label: labelWithCount('Đơn hoa chờ tiền', inboxCount('partnerTransferToConfirm')) },
    { value: 'dealer_transfer_to_confirm', label: labelWithCount('Đại lý chờ tiền', inboxCount('dealerTransferToConfirm')) },
    ...(showStuck ? [{ value: 'stuck', label: labelWithCount(`Quá ${stuckDays} ngày chưa xử lý`, counts?.stuckOrders) }] : []),
    ...(queue === 'stuck'
      ? [
          { value: 'stuck:CONFIRMED', label: `Quá ${stuckDays} ngày, đã xác nhận` },
          { value: 'stuck:PACKED', label: `Quá ${stuckDays} ngày, đã đóng gói` },
        ]
      : []),
    {
      value: 'bank_transfer_overdue_cancelled',
      label: labelWithCount(overdueCancelledLabel(counts?.ttlHours), counts?.overdueCancelled, counts?.overdueCancelledCapped ? '+' : ''),
    },
  ];
  const narrowed = queue === 'stuck' && (status === 'CONFIRMED' || status === 'PACKED') ? `:${status}` : '';
  return (
    <select
      aria-label="Lọc đơn theo trạng thái"
      value={queue ? `${QUEUE_PREFIX}${queue}${narrowed}` : status}
      onChange={(e) => onChange(e.target.value)}
      className={`${FIELD_CLASS} ${TOUCH_H} text-ellipsis ${className}`}
    >
      <optgroup label="Trạng thái">
        {ORDER_STATUS_CHIPS.map((c) => (
          <option key={c.k || 'all'} value={c.k}>
            {labelWithCount(c.k ? c.label : 'Mọi đơn', statusCount(c.k))}
          </option>
        ))}
      </optgroup>
      <optgroup label="Cần xử lý">
        {queues.map((q) => (
          <option key={q.value} value={`${QUEUE_PREFIX}${q.value}`}>
            {q.label}
          </option>
        ))}
      </optgroup>
    </select>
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
