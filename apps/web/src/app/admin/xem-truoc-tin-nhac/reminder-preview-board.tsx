'use client';

import { useQueries, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import type { ReminderExcludeReason, ReminderPreviewCounts, ReminderPreviewItem, ReminderPreviewKey, ReminderPreviewTally } from '@tubutree/shared-types';
import { getReminderPreviewCounts, getReminderPreviews } from '@/lib/admin-client';
import { formatUpdatedAt } from '@/components/admin/launch-watch-format';
import { ListSkeleton, LoadError, Notice, ToneBadge } from '@/components/admin/ui';

/** Khai đủ mọi lý do (Record ép compiler báo khi API thêm lý do mới). */
export const REASON_LABELS: Record<ReminderExcludeReason, string> = {
  QUIET_HOURS: 'Ngoài giờ gửi',
  CAP: 'Đủ số tin',
  ALREADY_REMINDED: 'Đã nhắc rồi',
  OPTED_OUT: 'Tắt nhận tin',
  NO_CONSENT: 'Chưa đồng ý nhận tin',
  NO_PHONE: 'Chưa có số điện thoại',
  UNVERIFIED_PHONE: 'Số chưa xác minh',
  BOUGHT_AGAIN: 'Đã mua lại',
  OTHER: 'Lý do khác',
};

const num = (n: number) => n.toLocaleString('vi-VN');
const countsKey = (key: ReminderPreviewKey) => ['admin', 'reminder-previews', key, 'counts'];

function Tally({ label, tally, more }: { label: string; tally: ReminderPreviewTally; more: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-stone-600">{label}</p>
      <p className="text-lg font-semibold tabular-nums">
        {num(tally.eligible)}
        {more && '+'} <span className="text-xs font-normal text-stone-600">khách</span>
      </p>
    </div>
  );
}

function Excluded({ label, tally }: { label: string; tally: ReminderPreviewTally }) {
  if (tally.excluded.length === 0) return null;
  return (
    <p className="text-xs leading-relaxed text-stone-600">
      {label}: {tally.excluded.map((e) => `${REASON_LABELS[e.reason] ?? REASON_LABELS.OTHER} ${num(e.count)}`).join(' · ')}
    </p>
  );
}

function Counts({ q }: { q: UseQueryResult<ReminderPreviewCounts> }) {
  const c = q.data;
  if (!c) {
    if (q.isError) return <LoadError message="Chưa đếm được khách." onRetry={() => q.refetch()} retrying={q.isFetching} />;
    return <ListSkeleton label="Đang đếm khách" rows={1} className="h-14" />;
  }
  return (
    <div className="space-y-2">
      {c.problem && <Notice tone="warning">{c.problem}</Notice>}
      <div className="grid grid-cols-2 gap-2">
        <Tally label="Hôm nay, nếu gửi lúc này" tally={c.today} more={c.truncated} />
        <Tally label="7 ngày qua (ước tính)" tally={c.last7Days} more={c.last7Truncated} />
      </div>
      <Excluded label="Bị loại lúc này" tally={c.today} />
      <Excluded label="Bị loại 7 ngày" tally={c.last7Days} />
      {c.zns && (
        <p className="text-xs leading-relaxed text-stone-600">
          Qua ZNS hôm nay: {num(c.zns.eligible)} khách{c.zns.delayed ? ', chờ hết giờ nghỉ' : ''}
        </p>
      )}
      {c.zns && <Excluded label="Không gửi ZNS" tally={c.zns} />}
      <p className="text-xs text-stone-600">Đếm lúc {formatUpdatedAt(c.countedAt)}</p>
    </div>
  );
}

function Card({ item, q }: { item: ReminderPreviewItem; q: UseQueryResult<ReminderPreviewCounts> }) {
  return (
    <section aria-label={item.name} className="flex min-w-0 flex-col gap-3 rounded-card border border-stone-200 bg-white p-3">
      <div>
        <div className="flex items-start justify-between gap-2">
          <h2 className="min-w-0 text-sm font-semibold text-stone-800">{item.name}</h2>
          <ToneBadge tone={item.on ? 'success' : 'neutral'}>{item.on ? 'Đang bật' : 'Đang tắt'}</ToneBadge>
        </div>
        <p className="text-xs text-stone-600">{item.channel}</p>
      </div>
      <p className={`whitespace-pre-line break-words rounded-control bg-stone-50 px-3 py-2 text-sm ${item.sampleText ? 'text-stone-900' : 'text-stone-600'}`}>
        {item.sampleText ?? item.sampleNote}
      </p>
      {item.sampleText && item.sampleNote && <p className="text-xs leading-relaxed text-stone-600">{item.sampleNote}</p>}
      <Counts q={q} />
      <details className="group mt-auto border-t border-stone-100">
        <summary className="flex min-h-[44px] cursor-pointer items-center justify-between text-xs font-medium text-stone-700">
          Điều kiện và cờ
          <ChevronDown className="h-4 w-4 shrink-0 group-open:rotate-180" aria-hidden="true" />
        </summary>
        <ul className="list-disc space-y-1 pl-4 text-xs text-stone-700">
          {item.conditions.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <ul className="mt-2 space-y-1 text-xs text-stone-600">
          {item.flags.map((f) => (
            <li key={f.key} className="flex justify-between gap-2">
              <code className="min-w-0 break-all">{f.key}</code>
              <span className="shrink-0">{f.on ? 'Bật' : 'Tắt'}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

export function ReminderPreviewBoard() {
  const client = useQueryClient();
  const list = useQuery({ queryKey: ['admin', 'reminder-previews'], queryFn: getReminderPreviews });
  const items = list.data ?? [];
  // API đếm lần lượt từng loại: hỏi cùng lúc thì yêu cầu cuối chờ cả năm lượt trước và có thể quá hạn của proxy.
  const settled = (key: ReminderPreviewKey) => (client.getQueryState(countsKey(key))?.status ?? 'pending') !== 'pending';
  const counts = useQueries({
    queries: items.map((item, i) => ({
      queryKey: countsKey(item.key),
      queryFn: () => getReminderPreviewCounts(item.key),
      enabled: items.slice(0, i).every((p) => settled(p.key)),
      staleTime: 10 * 60_000,
      refetchOnWindowFocus: false,
      retry: false,
    })),
  });
  if (list.isError) return <LoadError message="Chưa tải được danh sách tin." onRetry={() => list.refetch()} retrying={list.isFetching} />;
  if (!list.data) return <ListSkeleton label="Đang tải danh sách tin" rows={3} className="h-40" />;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {items.map((item, i) => (
        <Card key={item.key} item={item} q={counts[i]!} />
      ))}
    </div>
  );
}
