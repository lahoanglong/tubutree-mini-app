'use client';

import { useState } from 'react';
import { ChevronDown, ChevronUp, MessageCircle } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { MSS_EVENT_LABEL, mssReasonLabel } from '@/app/admin/mss-order-events-card';
import { getOrderZaloMessages, type AdminOrder, type AdminOrderZaloMessage } from '@/lib/admin-client';
import { loadErrorText } from '@/lib/admin-error-text';
import { formatDateTime } from '@/lib/format-date';
import type { Tone } from '@/lib/recycling';
import { BTN_LINK, ToneBadge } from './ui';

const STATE: Record<string, { tone: Tone; label: string }> = {
  PENDING: { tone: 'neutral', label: 'Chờ gửi' },
  SENDING: { tone: 'info', label: 'Đang gửi' },
  DELIVERED: { tone: 'info', label: 'Đang gửi' },
  RESULT_SENT: { tone: 'success', label: 'Đã tới Zalo' },
  RESULT_SKIPPED: { tone: 'warning', label: 'Không gửi được' },
  RESULT_FAILED: { tone: 'danger', label: 'Gửi lỗi' },
  RESULT_UNKNOWN: { tone: 'warning', label: 'Không rõ kết quả' },
  DEAD: { tone: 'danger', label: 'Gửi lỗi' },
  EXPIRED: { tone: 'warning', label: 'Quá hạn, không gửi' },
  CANCELLED: { tone: 'neutral', label: 'Đã dừng gửi' },
};

const FALLBACK: Record<string, string> = { ZNS: 'đã chuyển sang tin ZNS', IN_APP_ONLY: 'chỉ báo trong app' };

/** Lý do MSS bỏ tin vì nó không còn đúng nữa: nhân viên không phải làm gì, nên không tô như tin hỏng. */
const MOOT_REASONS = new Set(['superseded', 'cancelled_before_sent']);
const isMoot = (m: AdminOrderZaloMessage) => m.status === 'RESULT_SKIPPED' && !!m.reason && MOOT_REASONS.has(m.reason);

function reasonText(m: AdminOrderZaloMessage): string | null {
  if (!m.reason) return null;
  if (!isMoot(m)) return mssReasonLabel(m.reason);
  return m.eventType === 'order.cancelled' ? 'đơn huỷ trước khi tin đi' : 'đơn đã đổi trạng thái trước khi tin đi';
}

function detail(m: AdminOrderZaloMessage): string {
  return [
    reasonText(m),
    m.fallbackChannel && (FALLBACK[m.fallbackChannel] ?? m.fallbackChannel),
    m.phone && `tới ${m.phone}${m.recipientRole === 'recipient' ? ' (người nhận hàng)' : ''}`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** Tin Zalo báo đơn đã gửi cho khách: việc gì, tới hay không, vì sao, lúc nào. Chỉ tải khi mở. */
export function OrderZaloMessages({ order }: { order: AdminOrder }) {
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ['admin-order-zalo-messages', order.id],
    queryFn: () => getOrderZaloMessages(order.id || order.code),
    enabled: open,
  });
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <section aria-label="Tin Zalo của đơn" className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-h-[44px] w-full items-center gap-2 rounded-control text-left">
        <MessageCircle className="h-4 w-4 text-stone-500" aria-hidden />
        <span className="text-xs font-semibold uppercase text-stone-600">Tin Zalo gửi khách</span>
        <Chevron className="ml-auto h-4 w-4 text-stone-500" aria-hidden />
      </button>
      {open && (
        <div className="mt-1">
          {q.isLoading && <p className="text-xs text-stone-500">Đang tải tin Zalo…</p>}
          {q.isError && (
            <p role="alert" className="text-xs text-danger-fg">
              {loadErrorText(q.error)}{' '}
              <button type="button" className={`${BTN_LINK} text-xs`} onClick={() => void q.refetch()}>
                Thử lại
              </button>
            </p>
          )}
          {q.data?.messages.length === 0 && <p className="text-xs text-stone-500">Đơn này chưa có tin Zalo thường nào. Tin ZNS không hiện ở đây.</p>}
          {!!q.data?.messages.length && (
            <ul className="space-y-2">
              {q.data.messages.map((m) => {
                const state = isMoot(m)
                  ? { tone: 'neutral' as const, label: 'Không cần gửi' }
                  : (STATE[m.status] ?? { tone: 'neutral' as const, label: m.status });
                return (
                  <li key={m.id} className="text-xs text-stone-700">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium text-stone-900">{MSS_EVENT_LABEL[m.eventType] ?? m.eventType}</span>
                      <ToneBadge tone={state.tone}>{state.label}</ToneBadge>
                      <span className="text-stone-500">{formatDateTime(m.at ?? m.createdAt)}</span>
                    </div>
                    <div className="break-words text-stone-500">{detail(m)}</div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
