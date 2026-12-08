'use client';

import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { RETENTION_DEFAULT_DAYS, RETENTION_WINDOW_DAYS, type CustomerRetentionDto, type RetentionWindowDays } from '@tubutree/shared-types';
import { BTN_LINK, ListSkeleton, LoadError, ToneBadge } from '@/components/admin/ui';
import { loadErrorText } from '@/lib/admin-error-text';
import { formatVnd } from '@/lib/format-vnd';
import { getCustomerRetention } from './customer-retention-api';

/** Tỷ lệ phần trăm làm tròn; mẫu số 0 thì "—" (chưa có đơn nào để so), không phải "0%". */
export function pct(part: number, whole: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return '—';
  return `${Math.round((part / whole) * 100)}%`;
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5 text-sm">
      <dt className="min-w-0 break-words text-stone-700">
        {label}
        {hint ? <span className="block text-xs text-stone-500">{hint}</span> : null}
      </dt>
      <dd className="m-0 shrink-0 text-right font-semibold tabular-nums text-stone-900">{value}</dd>
    </div>
  );
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="py-2 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 min-w-0 text-sm font-semibold text-stone-800">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

function Body({ d, onOpenCoupons }: { d: CustomerRetentionDto; onOpenCoupons?: () => void }) {
  const o = d.orders;
  const r = d.refill;
  return (
    <div className="divide-y divide-stone-100">
      <Section title="Khách cũ và voucher">
        {o.truncated ? <p role="note" className="mt-1 text-xs text-warning-700">Có nhiều đơn hơn mức đọc được; số liệu chỉ tính trên phần đã đọc.</p> : null}
        <dl className="m-0">
          <Stat label="Đơn trong kỳ" value={o.orders} hint={`${o.customers} khách mua`} />
          <Stat label="Khách cũ quay lại mua" value={pct(o.returningCustomers, o.customers)} hint={`${o.returningCustomers}/${o.customers} khách đã mua từ trước kỳ này`} />
          <Stat label="Đơn khách cũ có dùng voucher" value={pct(o.returningOrdersWithVoucher, o.returningOrders)} hint={`${o.returningOrdersWithVoucher}/${o.returningOrders} đơn`} />
          <Stat label="Đơn khách mới có dùng voucher" value={pct(o.newOrdersWithVoucher, o.newOrders)} hint={`${o.newOrdersWithVoucher}/${o.newOrders} đơn`} />
          <Stat label="Tiền voucher đã giảm" value={formatVnd(o.couponDiscountTotal)} />
        </dl>
      </Section>
      <Section title="Giá thành viên">
        <p role="status" className="mt-1 flex flex-wrap items-start gap-2 text-sm text-stone-700">
          <ToneBadge tone={d.memberPricing.enabled ? 'success' : 'neutral'}>{d.memberPricing.enabled ? 'Đang bật' : 'Đang tắt'}</ToneBadge>
          <span className="min-w-0 flex-1 break-words">
            {d.memberPricing.enabled ? `${d.memberPricing.cartsWithAutoCoupon} giỏ đang giữ mã tự áp cho khách đã đăng nhập.` : 'Khách chưa thấy giá thành viên; chỉ số này chờ bật tính năng.'}
          </span>
        </p>
      </Section>
      <Section title="Refill và đổi rác">
        <dl className="m-0">
          <Stat label="Tin nhắc đặt lại Refill" value={r.remindersSent} hint={r.remindersSent > 0 ? `${pct(r.remindersReordered, r.remindersSent)} đã đặt lại (${r.remindersReordered})` : undefined} />
          <Stat label="Lượt đổi rác hoàn tất" value={r.wasteCompleted} hint={`${r.wasteCompletedCustomers} khách · ${r.pointsAwarded} Điểm Xanh đã thưởng`} />
        </dl>
      </Section>
      <Section
        title="Voucher dùng nhiều nhất"
        action={
          onOpenCoupons ? (
            <button type="button" onClick={onOpenCoupons} className={`${BTN_LINK} shrink-0 text-xs`}>
              Mở Mã giảm giá
            </button>
          ) : null
        }
      >
        {d.topVouchers.length === 0 ? (
          <p className="mt-1 text-sm text-stone-500">Chưa có lượt dùng voucher nào trong kỳ.</p>
        ) : (
          <ol aria-label="Voucher dùng nhiều nhất" className="m-0 list-none divide-y divide-stone-100 p-0">
            {d.topVouchers.map((v) => (
              <li key={v.code} className="flex items-start justify-between gap-2 py-1.5 text-sm text-stone-800">
                <span className="min-w-0 break-words">
                  <span className="font-medium">{v.code}</span>
                  {v.title ? <span className="block text-xs text-stone-500">{v.title}</span> : null}
                </span>
                <span className="shrink-0 tabular-nums">{v.uses} lượt</span>
              </li>
            ))}
          </ol>
        )}
      </Section>
    </div>
  );
}

/** Thẻ chỉ đọc "Giữ chân khách" ở trang Tổng quan chỉ số: khách cũ có dùng voucher không, Refill, đổi rác, voucher nào được dùng. Đổi kỳ 7/30/90 ngày bằng ba nút. */
export function CustomerRetentionCard({ onOpen }: { onOpen?: (t: 'coupons') => void }) {
  const [days, setDays] = useState<RetentionWindowDays>(RETENTION_DEFAULT_DAYS);
  const q = useQuery({ queryKey: ['admin-customer-retention', days], queryFn: () => getCustomerRetention(days), placeholderData: keepPreviousData });
  return (
    <section aria-labelledby="customer-retention-title" className="rounded-card border border-stone-200 bg-stone-0 p-3 shadow-card" aria-busy={q.isFetching || undefined}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="customer-retention-title" className="m-0 font-display text-lg font-semibold text-stone-900">
          Giữ chân khách
        </h2>
        <div role="group" aria-label="Kỳ xem" className="flex gap-1">
          {RETENTION_WINDOW_DAYS.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={days === n}
              onClick={() => setDays(n)}
              className={`min-h-11 min-w-11 rounded-full border px-3 text-xs font-medium ${days === n ? 'border-forest-700 bg-forest-700 text-white' : 'border-stone-300 bg-stone-0 text-stone-700'}`}
            >
              {n} ngày
            </button>
          ))}
        </div>
      </div>
      {q.isLoading ? (
        <ListSkeleton label="Đang tải số liệu giữ chân khách" rows={3} className="h-12" />
      ) : q.isError || !q.data ? (
        <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>
          {`Không tải được số liệu giữ chân khách. ${loadErrorText(q.error)}`}
        </LoadError>
      ) : (
        <Body d={q.data} onOpenCoupons={onOpen ? () => onOpen('coupons') : undefined} />
      )}
    </section>
  );
}
