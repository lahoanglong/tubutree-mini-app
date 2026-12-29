'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { getAdminSubscriptionMrr, listAdminSubscriptions, type AdminSubscription, type SubscriptionPauseFilter, type SubscriptionStatus } from '@/lib/admin-client';
import type { SubscriptionMrrReport, SubscriptionMrrRow } from '@tubutree/app-core/api/subscriptions';
import { SUBSCRIPTION_PAUSE_REASONS, subscriptionPauseAdminView } from '@tubutree/app-core/subscription-pause-copy';
import { intervalLabel, subscriptionStatusLabel } from '@/lib/admin-pickers';
import { PageNav } from './page-nav';
import { BTN_LINK, FIELD_CLASS, ListSkeleton, LoadError, TOUCH_H, ToneBadge, chipClass } from './ui';
import { formatDate } from '@/lib/format-date';
import { formatVnd } from '@/lib/format-vnd';
import { loadErrorText } from '@/lib/admin-error-text';
import { joinVariationLine, variationLabel } from '@/lib/variation-label';

const PAGE_SIZE = 20;
const STATUS_CHIPS: { k: SubscriptionStatus | ''; label: string }[] = [
  { k: '', label: 'Tất cả' },
  { k: 'ACTIVE', label: 'Đang chạy' },
  { k: 'PAUSED', label: 'Tạm dừng' },
  { k: 'CANCELLED', label: 'Đã huỷ' },
];
const STATUS_TONE = { ACTIVE: 'success', PAUSED: 'warning', CANCELLED: 'neutral' } as const;
/** "Hệ thống tự dừng" gom mọi gói cần CSKH gọi hỗ trợ khách; nhãn từng mã lấy từ cùng bảng với lý do trên thẻ. */
const REASON_OPTIONS: { k: SubscriptionPauseFilter | ''; label: string }[] = [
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

/** Dải số từ báo cáo MRR; null khi máy chủ trả sai dạng: không vẽ dòng tiền, danh sách vẫn dùng được. */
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

/**
 * Tiền lặp lại mỗi tháng (tiền hàng sau giảm, không gồm phí giao) trên một dòng, bấm mở số theo nhóm hàng; nhóm chưa có gói nào thì bỏ.
 * Lỗi tải thì nói rõ để không tưởng là 0đ; máy chủ trả sai dạng thì không vẽ gì.
 */
function MonthlyMoney() {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const q = useQuery({ queryKey: ['admin-subscriptions-mrr'], queryFn: getAdminSubscriptionMrr });
  const view = mrrView(q.data);
  if (q.isError && !q.data) {
    return (
      <p role="alert" className="ml-auto flex min-h-[44px] items-center gap-2 text-xs text-danger-fg sm:min-h-[36px]">
        Không tải được tiền định kỳ.
        <button type="button" className={BTN_LINK} disabled={q.isFetching} onClick={() => void q.refetch()}>
          Thử lại
        </button>
      </p>
    );
  }
  if (!view) return null;
  const groups = view.tiles.filter((t) => t.mrr || t.active || t.new30d || t.cancelled30d);
  return (
    <>
      <button
        type="button"
        data-testid="subscriptions-mrr"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="ml-auto flex min-h-[44px] items-center gap-2 rounded-control px-2 text-left text-sm tabular-nums text-stone-600 hover:bg-stone-100 sm:min-h-[36px]"
      >
        <span className="flex flex-col leading-tight sm:flex-row sm:gap-1.5">
          <span className="max-sm:text-xs">Tiền định kỳ mỗi tháng</span>
          <span>
            <span className="font-semibold text-stone-900">{formatVnd(view.totalMrr)}</span>
            {` · ${view.totalActive} gói đang chạy`}
          </span>
        </span>
        <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul id={listId} className="w-full divide-y divide-stone-200 rounded-card border border-stone-200 bg-stone-0 px-3 text-sm tabular-nums text-stone-600">
          {groups.length === 0 && <li className="py-2">Chưa có gói nào.</li>}
          {groups.map((t) => (
            <li key={t.group} data-group={t.group} className="flex flex-wrap gap-x-2 py-2">
              <span className="font-medium text-stone-900">{t.label}</span>
              <span className="text-stone-900">{formatVnd(t.mrr)}</span>
              <span className="sm:ml-auto">{`${t.active} đang chạy · 30 ngày: mới ${t.new30d}, huỷ ${t.cancelled30d}`}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Gói mua định kỳ cho CSKH tra cứu — chỉ xem: khách tự tạm dừng/huỷ trong Mini App, cron tự tạo đơn. */
export function SubscriptionsTab() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<SubscriptionStatus | ''>('');
  const [reason, setReason] = useState<SubscriptionPauseFilter | ''>('');
  const q = useQuery({
    queryKey: ['admin-subscriptions', page, status, reason],
    queryFn: () => listAdminSubscriptions(page, status || undefined, PAGE_SIZE, reason || undefined),
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-display text-lg font-semibold text-stone-900">Gói định kỳ</h2>
        <MonthlyMoney />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Lọc gói định kỳ theo trạng thái" className="flex flex-wrap gap-2 max-sm:gap-1.5">
          {STATUS_CHIPS.map((c) => (
            <button
              key={c.k || 'all'}
              type="button"
              role="tab"
              aria-selected={status === c.k}
              onClick={() => {
                setPage(1);
                setStatus(c.k);
                if (c.k !== 'PAUSED') setReason('');
              }}
              className={chipClass(status === c.k)}
            >
              {c.label}
            </button>
          ))}
        </div>
        {/* Lý do chỉ có ở gói tạm dừng nên ô này đi cùng "Tạm dừng". */}
        {status === 'PAUSED' && (
          <select
            aria-label="Lọc gói định kỳ theo lý do tạm dừng"
            value={reason}
            onChange={(e) => {
              setPage(1);
              setReason(e.target.value as SubscriptionPauseFilter | '');
            }}
            className={`${FIELD_CLASS} ${TOUCH_H}`}
          >
            {REASON_OPTIONS.map((c) => (
              <option key={c.k || 'any'} value={c.k}>
                {c.label}
              </option>
            ))}
          </select>
        )}
      </div>

      {q.isError && (
        <LoadError onRetry={() => void q.refetch()} retrying={q.isFetching}>
          {loadErrorText(q.error) || 'Không tải được danh sách gói định kỳ.'}
        </LoadError>
      )}
      {q.isLoading && <ListSkeleton label="Đang tải gói định kỳ" rows={3} className="h-20" />}
      {q.data && q.data.data.length === 0 && <p className="rounded-card border border-stone-200 bg-stone-0 p-4 text-sm text-stone-500">Chưa có gói định kỳ nào khớp bộ lọc.</p>}
      <div className="space-y-2">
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
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 break-words font-medium">
          {joinVariationLine(s.variation.product.name, variationLabel(s.variation.name, 1, s.variation.product.name))} ({s.variation.sku}) × {s.quantity}
        </div>
        <span className="shrink-0">
          <ToneBadge tone={STATUS_TONE[s.status] ?? 'neutral'}>{subscriptionStatusLabel(s.status)}</ToneBadge>
        </span>
      </div>
      <div className="mt-0.5 text-xs text-stone-600">
        {s.user.fullName?.trim() || 'Chưa có tên'} · {s.user.phone || 'chưa có SĐT'} · {intervalLabel(s.intervalWeeks)}
        {s.status === 'ACTIVE' && ` · Giao ${formatDate(s.nextRunAt)}`}
        {pause && (
          <>
            {' · '}
            <span className={pause.bySystem ? 'font-medium text-danger-fg' : undefined} title={pause.bySystem ? 'Hệ thống tự tạm dừng gói này' : undefined}>
              {pause.label}
            </span>
          </>
        )}
      </div>
    </article>
  );
}
