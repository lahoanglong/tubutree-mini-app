'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatVnNumber } from '@tubutree/app-core/number-format';
import { loadErrorText } from '@/lib/admin-error-text';
import { formatVnd } from '@/lib/format-vnd';
import type { Tone } from '@/lib/recycling';
import { BTN_SECONDARY, BTN_XS_SECONDARY, chipClass, ListSkeleton, LoadError, Notice, ToneBadge } from '@/components/admin/ui';
import { fetchArticleHealth, type ArticleHealthRow, type HealthVerdict } from './article-health-api';
import { ArticleTitleHelp } from './article-title-help';

/** Thứ tự cũng là thứ tự trong danh sách: việc cần làm đứng trước. */
const VERDICTS: readonly { id: HealthVerdict; label: string; tone: Tone }[] = [
  { id: 'MERGE', label: 'Gộp', tone: 'info' },
  { id: 'REFRESH', label: 'Làm mới', tone: 'warning' },
  { id: 'HIDE', label: 'Ẩn khỏi Google', tone: 'danger' },
  { id: 'KEEP', label: 'Giữ', tone: 'success' },
  { id: 'NOT_ENOUGH_DATA', label: 'Chưa đủ dữ liệu', tone: 'neutral' },
];
const rank = (v: HealthVerdict) => VERDICTS.findIndex((x) => x.id === v);
const PAGE = 50;

/** Bảng "Sức khoẻ bài viết": mỗi bài đang đăng một đề xuất kèm lý do. Chỉ đề xuất; người quản trị tự sửa hoặc gỡ bài. */
export function ArticleHealthCard({ onEdit }: { onEdit: (articleId: string) => void }) {
  const q = useQuery({ queryKey: ['admin', 'article-health'], queryFn: fetchArticleHealth, staleTime: 0 });
  return (
    <section aria-label="Sức khoẻ bài viết" className="flex flex-col gap-3 rounded-card border border-stone-200 bg-stone-0 p-4">
      <h2 className="text-sm font-semibold text-stone-900">Sức khoẻ bài viết</h2>
      {q.isPending ? (
        <ListSkeleton label="Đang tải sức khoẻ bài viết" />
      ) : q.isError ? (
        <LoadError message={loadErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />
      ) : q.data.items.length === 0 ? (
        <p className="text-sm text-stone-600">Chưa có bài nào đang đăng.</p>
      ) : (
        <>
          {!q.data.google && (
            <Notice tone="warning" role="status">
              Chưa có dữ liệu Google của kỳ gần nhất nên chưa xét được tiêu đề và không đề xuất ẩn bài nào. Nhập tệp 28, 56 và 90 ngày ở tab Google.
            </Notice>
          )}
          <HealthList items={q.data.items} titleHelp={q.data.titleHelp} onEdit={onEdit} />
        </>
      )}
    </section>
  );
}

function HealthList({ items, titleHelp, onEdit }: { items: ArticleHealthRow[]; titleHelp: boolean; onEdit: (articleId: string) => void }) {
  const [picked, setFilter] = useState<HealthVerdict | null>(null);
  const filter = items.some((r) => r.verdict === picked) ? picked : null;
  const [limit, setLimit] = useState(PAGE);
  const pick = (v: HealthVerdict | null) => {
    setFilter(v);
    setLimit(PAGE);
  };
  const rows = items.filter((r) => filter === null || r.verdict === filter).sort((a, b) => rank(a.verdict) - rank(b.verdict));
  const rest = rows.length - limit;
  const chips = [{ id: null, label: 'Tất cả', count: items.length }, ...VERDICTS.map((v) => ({ ...v, count: items.filter((r) => r.verdict === v.id).length })).filter((v) => v.count > 0)];
  return (
    <>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc theo đề xuất">
        {chips.map((c) => (
          <button key={c.label} type="button" aria-pressed={filter === c.id} className={chipClass(filter === c.id)} onClick={() => pick(c.id)}>
            {`${c.label} (${c.count})`}
          </button>
        ))}
      </div>
      <ul className="divide-y divide-stone-100" data-testid="article-health-list">
        {rows.slice(0, limit).map((r) => (
          <HealthRow key={r.id} row={r} titleHelp={titleHelp} onEdit={onEdit} />
        ))}
      </ul>
      {rest > 0 && (
        <button type="button" className={`${BTN_SECONDARY} self-center`} onClick={() => setLimit(limit + PAGE)}>
          {`Xem thêm ${Math.min(rest, PAGE)} bài`}
        </button>
      )}
    </>
  );
}

function HealthRow({ row: r, titleHelp, onEdit }: { row: ArticleHealthRow; titleHelp: boolean; onEdit: (articleId: string) => void }) {
  const verdict = VERDICTS[rank(r.verdict)]!;
  const age = [`Đăng ${r.ageDays} ngày`, r.unchangedDays < r.ageDays && `sửa ${r.unchangedDays} ngày trước`, r.milestone ? `mốc ${r.milestone} ngày` : `số liệu ${r.windowDays} ngày qua`].filter(Boolean).join(' · ');
  const numbers = [
    r.google ? `Google hiện ${formatVnNumber(r.google.impressions)}, bấm ${formatVnNumber(r.google.clicks)}` : 'Google: chưa có dữ liệu',
    `Xem ${formatVnNumber(r.views)}`,
    `Bấm sản phẩm ${formatVnNumber(r.productTaps)}`,
    `Thêm giỏ ${formatVnNumber(r.addToCarts)}`,
    `Đơn ${formatVnNumber(r.orders)}`,
    formatVnd(r.revenue),
  ].join(' · ');
  return (
    <li className="flex items-start gap-3 py-3">
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-medium text-stone-900">{r.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <ToneBadge tone={verdict.tone}>{verdict.label}</ToneBadge>
          <span className="text-xs text-stone-600">{age}</span>
        </div>
        {r.reasons.map((reason) => (
          <p key={reason.code} className="mt-1 break-words text-sm text-stone-800">
            {reason.text}
          </p>
        ))}
        <p className="mt-1 text-xs text-stone-600">{numbers}</p>
        {titleHelp && r.reasons.some((x) => x.code === 'LOW_VIEWS' || x.code === 'LOW_CTR') && <ArticleTitleHelp articleId={r.id} title={r.title} />}
      </div>
      <button type="button" className={`${BTN_XS_SECONDARY} shrink-0`} aria-label={`Sửa bài ${r.title}`} onClick={() => onEdit(r.id)}>
        Sửa bài
      </button>
    </li>
  );
}
