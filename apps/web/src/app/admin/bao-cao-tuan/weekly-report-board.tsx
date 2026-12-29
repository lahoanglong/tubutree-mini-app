'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { WeeklyGrowthDTO, WeeklyGrowthMetric } from '@tubutree/shared-types';
import { getWeeklyGrowth } from '@/lib/admin-client';
import { cancelReasonLabel } from '@/lib/cancel-reason-labels';
import { copyText } from '@/lib/copy-text';
import { formatCount, formatPct } from '@/components/admin/launch-watch-format';
import { sourceLabel } from '@/components/admin/purchase-funnel-source-block';
import { ListSkeleton, LoadError } from '@/components/admin/ui';
import { changeLabel, dropAmount, dropSteps, hasEnoughSessions, METRIC_LABELS, rangeLabel, weeklySummary } from './weekly-summary';

const card = 'rounded-card border border-stone-200 bg-white p-3';

function Kpi({ m, hint }: { m: WeeklyGrowthMetric; hint?: string }) {
  const tone = m.changePct === null || m.changePct === 0 ? 'text-stone-600' : m.changePct > 0 ? 'text-forest-700' : 'text-danger-fg';
  return (
    <div className={card}>
      <p className="text-xs text-stone-600">{METRIC_LABELS[m.key]}</p>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-2 tabular-nums">
        <span className="text-lg font-semibold text-stone-900">{formatCount(m.current)}</span>
        <span className={`text-xs font-medium ${tone}`}>{changeLabel(m)}</span>
      </p>
      {hint && <p className="text-xs text-stone-600">{hint}</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={card} aria-label={title}>
      <h2 className="text-sm font-semibold text-stone-800">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
      <span className="min-w-0 break-words text-stone-700">{label}</span>
      <span className="shrink-0 text-right tabular-nums">
        <span className="font-medium text-stone-900">{value}</span>
        {sub && <span className="block text-xs text-stone-600">{sub}</span>}
      </span>
    </li>
  );
}

function CopySummary({ data }: { data: WeeklyGrowthDTO }) {
  const [state, setState] = useState<'idle' | 'copied' | 'blocked'>('idle');
  const text = weeklySummary(data);
  useEffect(() => {
    if (state !== 'copied') return;
    const t = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(t);
  }, [state]);
  const copy = async () => {
    const ok = await copyText(text);
    setState(ok ? 'copied' : 'blocked');
  };
  return (
    <>
      <button
        type="button"
        onClick={copy}
        className="inline-flex min-h-11 shrink-0 items-center rounded-control bg-forest-700 px-4 text-sm font-semibold text-white hover:bg-forest-800"
      >
        <span aria-live="polite">{state === 'copied' ? 'Đã chép' : 'Chép tóm tắt'}</span>
      </button>
      {state === 'blocked' && (
        <div className="w-full" role="status">
          <p className="text-xs text-stone-600">Trình duyệt chặn chép. Giữ vào đoạn dưới để chép tay.</p>
          <pre className="mt-1 select-all whitespace-pre-wrap break-words rounded-card border border-stone-200 bg-white p-3 font-sans text-xs text-stone-800">{text}</pre>
        </div>
      )}
    </>
  );
}

const TITLES = {
  drop: 'Rơi nhiều nhất',
  sources: 'Khách từ đâu tới',
  articles: 'Bài được bấm sản phẩm nhiều',
  zeroResults: 'Khách tìm không ra',
  cancelReasons: 'Đơn huỷ theo lý do',
};

/** Tab "Tuần" của Báo cáo: tuần đã đóng so với tuần trước. Số bằng 0 cả hai tuần và khối trống gộp thành hai câu cuối. */
export function WeeklyReportBoard() {
  const q = useQuery({ queryKey: ['admin-weekly-growth'], queryFn: getWeeklyGrowth, staleTime: 60_000 });
  const d = q.data;
  if (q.isPending) return <ListSkeleton label="Đang tải báo cáo tuần" rows={4} />;
  if (!d) return <LoadError message="Chưa tải được báo cáo tuần." onRetry={() => q.refetch()} retrying={q.isFetching} />;

  const quiet = (m: WeeklyGrowthMetric) => m.current === 0 && m.previous === 0 && !(m.key === 'orders' && d.pendingOrders > 0);
  const kpis = d.metrics.filter((m) => !quiet(m));
  const hasSources = d.sources.length > 0 || d.unknownSourceSessions > 0;
  const zeros = d.metrics.filter(quiet).map((m) => METRIC_LABELS[m.key]);
  const none = [
    !d.worstDrop && 'bước rơi đủ dữ liệu để so',
    !hasSources && 'nguồn khách',
    d.articles.length === 0 && 'lượt bấm sản phẩm từ bài viết',
    d.zeroResults.length === 0 && 'cụm tìm không ra',
    d.cancelReasons?.length === 0 && 'đơn bị huỷ',
  ].filter((t): t is string => !!t);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-stone-900">{rangeLabel(d.week)}</p>
          <p className="text-xs text-stone-600">So với {rangeLabel(d.previousWeek)}</p>
        </div>
        <CopySummary data={d} />
      </div>
      {!hasEnoughSessions(d) && (
        <p className="rounded-card bg-stone-100 p-3 text-sm text-stone-700">
          Có tuần dưới {d.minSessions} phiên: chưa đủ dữ liệu để so phần trăm với tuần trước.
        </p>
      )}

      {kpis.length > 0 && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          {kpis.map((m) => (
            <Kpi key={m.key} m={m} hint={m.key === 'orders' && d.pendingOrders > 0 ? `Còn ${formatCount(d.pendingOrders)} đơn chưa thu tiền` : undefined} />
          ))}
        </div>
      )}

      {d.worstDrop && (
        <Section title={TITLES.drop}>
          <p className="mt-1 text-sm text-stone-700">
            {dropSteps(d.worstDrop)}: <strong className="tabular-nums text-stone-900">{dropAmount(d.worstDrop)}</strong>
          </p>
        </Section>
      )}

      <div className="grid gap-3 md:grid-cols-2 md:items-start [&:empty]:hidden">
        {hasSources && (
          <Section title={TITLES.sources}>
            <ul className="mt-1 divide-y divide-stone-100">
              {d.sources.map((s) => (
                <Row
                  key={s.key}
                  label={sourceLabel(s.key)}
                  value={`${formatCount(s.sessions)} phiên`}
                  sub={`${formatCount(s.orderSessions)} có đơn ${s.orderRatePct === null ? '· chưa đủ dữ liệu' : `(${formatPct(s.orderRatePct)})`} · tuần trước ${formatCount(s.previousSessions)}`}
                />
              ))}
              {d.unknownSourceSessions > 0 && <Row label="Không rõ nguồn" value={`${formatCount(d.unknownSourceSessions)} phiên`} />}
            </ul>
          </Section>
        )}
        {d.articles.length > 0 && (
          <Section title={TITLES.articles}>
            <ul className="mt-1 divide-y divide-stone-100">
              {d.articles.map((a) => (
                <Row key={a.id} label={a.title} value={`${formatCount(a.productTaps)} lượt`} sub={`${formatCount(a.orders)} đơn`} />
              ))}
            </ul>
          </Section>
        )}
        {d.zeroResults.length > 0 && (
          <Section title={TITLES.zeroResults}>
            <ul className="mt-2 flex flex-wrap gap-2">
              {d.zeroResults.map((z) => (
                <li key={z.term} className="max-w-full break-words rounded-control bg-stone-100 px-2 py-1 text-sm text-stone-800">
                  {z.term} <span className="tabular-nums text-stone-600">{formatCount(z.count)}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {!!d.cancelReasons?.length && (
          <Section title={TITLES.cancelReasons}>
            <ul className="mt-1 divide-y divide-stone-100">
              {d.cancelReasons.map((r) => (
                <Row key={r.key} label={cancelReasonLabel(r.key)} value={`${formatCount(r.orders)} đơn`} />
              ))}
            </ul>
          </Section>
        )}
      </div>

      {zeros.length + none.length > 0 && (
        <div data-weekly-empty className="space-y-1 text-sm text-stone-600">
          {zeros.length > 0 && <p>Bằng 0 cả hai tuần: {zeros.join(', ')}.</p>}
          {none.length > 0 && <p>Tuần này không có: {none.join(', ')}.</p>}
        </div>
      )}
    </div>
  );
}
