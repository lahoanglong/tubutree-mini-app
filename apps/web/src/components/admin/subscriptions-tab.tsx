'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getAdminSubscriptionMrr, listAdminSubscriptions, type AdminSubscription, type SubscriptionPauseFilter, type SubscriptionStatus } from '@/lib/admin-client';
import type { SubscriptionMrrReport, SubscriptionMrrRow } from '@tubutree/app-core/api/subscriptions';
import { SUBSCRIPTION_PAUSE_REASONS, subscriptionPauseAdminView } from '@tubutree/app-core/subscription-pause-copy';
import { intervalLabel, subscriptionStatusLabel } from '@/lib/admin-pickers';
import { PageNav } from './page-nav';
import { Notice, ToneBadge, chipClass, LoadError, ListSkeleton } from './ui';
import { formatDate } from '@/lib/format-date';
import { formatVnd } from '@/lib/format-vnd';
import { loadErrorText } from '@/lib/admin-error-text';

const PAGE_SIZE = 20;
const STATUS_CHIPS: { k: SubscriptionStatus | ''; label: string }[] = [
  { k: '', label: 'Tất cả' },
  { k: 'ACTIVE', label: 'Đang chạy' },
  { k: 'PAUSED', label: 'Tạm dừng' },
  { k: 'CANCELLED', label: 'Đã huỷ' },
];
const STATUS_TONE = { ACTIVE: 'success', PAUSED: 'warning', CANCELLED: 'neutral' } as const;
/** Hàng lọc lý do (chỉ khi đang xem Tất cả hoặc Tạm dừng): "Hệ thống tự dừng" gom mọi gói cần CSKH gọi hỗ trợ khách; nhãn từng mã lấy từ cùng bảng với huy hiệu trên thẻ. */
const REASON_CHIPS: { k: SubscriptionPauseFilter | ''; label: string }[] = [
  { k: '', label: 'Mọi lý do' },
  { k: 'system', label: 'Hệ thống tự dừng' },
  ...SUBSCRIPTION_PAUSE_REASONS.map((k) => ({ k, label: subscriptionPauseAdminView(k).label })),
];

const MRR_GROUPS: { group: SubscriptionMrrRow['group']; label: string }[] = [
  { group: 'refill', label: 'Refill' },
  { group: 'food', label: 'Thực phẩm' },
  { group: 'flower', label: 'Hoa' },
];
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Dải số từ báo cáo MRR; null khi máy chủ trả sai dạng (API cũ chưa có đường này): dải ẩn, danh sách vẫn dùng được. */
function mrrView(report: SubscriptionMrrReport | undefined) {
  if (!report || !Array.isArray(report.rows) || !isCount(report.totalMrr) || !isCount(report.totalActive)) return null;
  return {
    totalMrr: report.totalMrr,
    totalActive: report.totalActive,
    tiles: MRR_GROUPS.map(({ group, label }) => {
      const r = report.rows.find((x) => x?.group === group);
      return { group, label, mrr: isCount(r?.mrr) ? r.mrr : 0, active: isCount(r?.active) ? r.active : 0, new30d: isCount(r?.new30d) ? r.new30d : 0, cancelled30d: isCount(r?.cancelled30d) ? r.cancelled30d : 0 };
    }),
  };
}

/** Doanh thu lặp lại mỗi tháng (tiền hàng sau giảm, không gồm phí giao) và số gói theo nhóm. Lỗi tải thì không vẽ gì. */
function MrrStrip() {
  const q = useQuery({ queryKey: ['admin-subscriptions-mrr'], queryFn: getAdminSubscriptionMrr });
  const view = mrrView(q.data);
  if (!view) return null;
  return (
    <section aria-label="Doanh thu định kỳ" data-testid="subscriptions-mrr" className="rounded-card border border-stone-200 bg-stone-0 p-3">
      <p className="text-sm tabular-nums text-stone-900">
        <span className="font-semibold" title="Doanh thu định kỳ mỗi tháng">{`MRR ${formatVnd(view.totalMrr)}`}</span>
        {` · ${view.totalActive} gói đang chạy`}
      </p>
      <ul className="mt-2 grid grid-cols-3 gap-2">
        {view.tiles.map((t) => (
          <li key={t.group} data-group={t.group} className="min-w-0 rounded-control bg-stone-50 p-2 text-xs tabular-nums text-stone-600">
            <div className="font-semibold text-stone-900">{t.label}</div>
            <div className="text-stone-900">{formatVnd(t.mrr)}</div>
            <div>{`${t.active} đang chạy`}</div>
            <div>{`Mới ${t.new30d} · Huỷ ${t.cancelled30d}`}</div>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs text-stone-500">Mới và huỷ tính trong 30 ngày.</p>
    </section>
  );
}

/** Gói mua định kỳ cho CSKH tra cứu — chỉ xem: khách tự tạm dừng/huỷ trong Mini App, cron tự tạo đơn. */
export function SubscriptionsTab() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<SubscriptionStatus | ''>('');
  const [reason, setReason] = useState<SubscriptionPauseFilter | ''>('');
  const showReasons = status === '' || status === 'PAUSED';
  const q = useQuery({
    queryKey: ['admin-subscriptions', page, status, reason],
    queryFn: () => listAdminSubscriptions(page, status || undefined, PAGE_SIZE, reason || undefined),
  });

  return (
    <div className="space-y-3">
      <h2 className="font-display text-lg font-semibold text-stone-900">Gói định kỳ</h2>
      <MrrStrip />
      <Notice>Chỉ xem. Khách tự tạm dừng hoặc huỷ gói trong Mini App; hệ thống tự tạo đơn vào ngày giao kế tiếp của gói đang chạy.</Notice>
      <div role="tablist" aria-label="Lọc gói định kỳ theo trạng thái" className="flex flex-wrap gap-2">
        {STATUS_CHIPS.map((c) => (
          <button
            key={c.k || 'all'}
            type="button"
            role="tab"
            aria-selected={status === c.k}
            onClick={() => {
              setPage(1);
              setStatus(c.k);
              if (c.k === 'ACTIVE' || c.k === 'CANCELLED') setReason('');
            }}
            className={chipClass(status === c.k)}
          >
            {c.label}
          </button>
        ))}
      </div>
      {showReasons && (
        <div role="tablist" aria-label="Lọc gói định kỳ theo lý do tạm dừng" className="flex flex-wrap gap-2">
          {REASON_CHIPS.map((c) => (
            <button
              key={c.k || 'any'}
              type="button"
              role="tab"
              aria-selected={reason === c.k}
              onClick={() => {
                setPage(1);
                setReason(c.k);
              }}
              className={chipClass(reason === c.k)}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}

      {q.isError && (
        <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>
          {loadErrorText(q.error) || 'Không tải được danh sách gói định kỳ.'}
        </LoadError>
      )}
      {q.isLoading && <ListSkeleton label="Đang tải gói định kỳ" rows={3} className="h-20" />}
      {q.data && q.data.data.length === 0 && <p className="rounded-card border border-stone-200 bg-stone-0 p-4 text-sm text-stone-500">Chưa có gói định kỳ nào khớp bộ lọc.</p>}
      <div className="space-y-3">
        {q.data?.data.map((s) => <SubscriptionRow key={s.id} sub={s} />)}
      </div>
      {q.data && <PageNav page={q.data.meta.page} limit={q.data.meta.limit} total={q.data.meta.total} onPage={setPage} noun="gói" />}
    </div>
  );
}

function SubscriptionRow({ sub: s }: { sub: AdminSubscription }) {
  const pause = s.status === 'PAUSED' ? subscriptionPauseAdminView(s.pausedReason) : null;
  return (
    <article className="rounded-card border border-stone-200 bg-stone-0 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <ToneBadge tone={STATUS_TONE[s.status] ?? 'neutral'}>{subscriptionStatusLabel(s.status)}</ToneBadge>
        {pause && (
          <ToneBadge tone={pause.bySystem ? 'danger' : 'neutral'} title={pause.bySystem ? 'Hệ thống tự tạm dừng gói này' : undefined}>
            {pause.label}
          </ToneBadge>
        )}
        <span className="text-xs text-stone-500">{intervalLabel(s.intervalWeeks)}</span>
        {s.status === 'ACTIVE' && (
          <span className="ml-auto text-xs text-stone-500">Giao kế tiếp: {formatDate(s.nextRunAt)}</span>
        )}
      </div>
      <div className="mt-1 font-medium">
        {s.variation.product.name} · {s.variation.name} ({s.variation.sku}) × {s.quantity}
      </div>
      <div className="text-xs text-stone-500">
        {s.user.fullName?.trim() || 'Chưa có tên'} · {s.user.phone || 'chưa có SĐT'}
      </div>
    </article>
  );
}
