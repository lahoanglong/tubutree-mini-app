'use client';

import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatVnNumber } from '@tubutree/app-core/number-format';
import { actionErrorText, loadErrorText } from '@/lib/admin-error-text';
import { BTN_LINK, BTN_LINK_DANGER, BTN_PRIMARY, chipClass, Field, FIELD_CLASS, INPUT_CLASS, ListSkeleton, LoadError, Notice } from '@/components/admin/ui';
import { useConfirm } from './confirm-dialog';
import {
  deleteSearchStats,
  downloadSearchStats,
  fetchSearchStats,
  importSearchStats,
  readSearchFile,
  SEARCH_RANGES,
  SearchFileError,
  searchRangeFor,
  type SearchNumbers,
  type SearchPeriod,
  type SearchStatKind,
  type SearchStatsOverview,
  type SearchStatTable,
} from './search-stats-api';

const dateText = (iso: string) => iso.split('-').reverse().join('/');
const periodText = (p: SearchPeriod) => `${dateText(p.from)} đến ${dateText(p.to)}`;
const periodKey = (p: SearchPeriod) => `${p.from}_${p.to}`;
const errorText = (e: unknown) => (e instanceof SearchFileError ? e.message : actionErrorText(e));
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Số liệu Google Tìm kiếm: nhập tệp Search Console, xem trang và truy vấn, so với kỳ trước. */
export function SearchStatsCard() {
  const [picked, setPicked] = useState<SearchPeriod | null>(null);
  const q = useQuery({ queryKey: ['admin', 'search-stats', picked && periodKey(picked)], queryFn: () => fetchSearchStats(picked), staleTime: 0, placeholderData: keepPreviousData });
  return (
    <section aria-label="Số liệu Google" className="flex flex-col gap-4 rounded-card border border-stone-200 bg-stone-0 p-4">
      <h2 className="text-sm font-semibold text-stone-900">Google Tìm kiếm</h2>
      {q.isPending ? (
        <ListSkeleton label="Đang tải số liệu Google" />
      ) : q.isError ? (
        <LoadError message={loadErrorText(q.error)} onRetry={() => q.refetch()} retrying={q.isFetching} />
      ) : (
        <>
          <ImportForm open={q.data.period === null} onImported={setPicked} />
          {q.data.period && <Overview data={q.data} period={q.data.period} onPick={setPicked} />}
        </>
      )}
    </section>
  );
}

function useRefresh() {
  const client = useQueryClient();
  return () => Promise.all([client.invalidateQueries({ queryKey: ['admin', 'search-stats'] }), client.invalidateQueries({ queryKey: ['admin', 'article-health'] })]);
}

function ImportForm({ open, onImported }: { open: boolean; onImported: (period: SearchPeriod) => void }) {
  const [period, setPeriod] = useState(() => searchRangeFor(SEARCH_RANGES[0]));
  const [files, setFiles] = useState<File[]>([]);
  // Đổi khoá để ô chọn tệp trống lại sau khi nhập xong.
  const [round, setRound] = useState(0);
  const refresh = useRefresh();
  const run = useMutation({
    mutationFn: async () => {
      if (files.length > 2) throw new SearchFileError('Chỉ chọn tệp Trang và tệp Truy vấn.');
      return importSearchStats(period, await Promise.all(files.map(readSearchFile)));
    },
    onSuccess: async () => {
      setFiles([]);
      setRound(round + 1);
      onImported(period);
      await refresh();
    },
  });
  const set = (next: SearchPeriod) => {
    setPeriod(next);
    run.reset();
  };
  return (
    <>
      <details open={open} className="rounded-control border border-stone-200 px-3 text-sm">
        <summary className="flex min-h-[44px] cursor-pointer items-center font-medium text-stone-900">Nhập tệp Search Console</summary>
        <form
          className="flex flex-col gap-3 pb-3"
          onSubmit={(e) => {
            e.preventDefault();
            run.mutate();
          }}
        >
          <p className="text-xs text-stone-600">Trong Search Console, chọn đúng khoảng ngày, không bật bộ lọc, bấm Xuất › CSV rồi giải nén.</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Chọn nhanh khoảng ngày">
            {SEARCH_RANGES.map((days) => {
              const range = searchRangeFor(days);
              const active = periodKey(range) === periodKey(period);
              return (
                <button key={days} type="button" aria-pressed={active} className={chipClass(active)} onClick={() => set(range)}>
                  {`${days} ngày`}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Từ ngày">
              <input type="date" required className={INPUT_CLASS} value={period.from} max={period.to} onChange={(e) => set({ ...period, from: e.target.value })} />
            </Field>
            <Field label="Đến ngày">
              <input type="date" required className={INPUT_CLASS} value={period.to} min={period.from} onChange={(e) => set({ ...period, to: e.target.value })} />
            </Field>
          </div>
          <Field label="Tệp Trang và tệp Truy vấn (CSV)">
            <input
              key={round}
              type="file"
              multiple
              accept=".csv,text/csv"
              className="block min-h-[44px] w-full text-xs"
              onChange={(e) => {
                setFiles([...(e.target.files ?? [])]);
                run.reset();
              }}
            />
          </Field>
          <button type="submit" className={`${BTN_PRIMARY} self-start`} disabled={files.length === 0 || run.isPending}>
            {run.isPending ? 'Đang nhập…' : 'Nhập'}
          </button>
          {run.isError && (
            <Notice tone="danger" role="alert">
              {errorText(run.error)}
            </Notice>
          )}
        </form>
      </details>
      {run.isSuccess && (
        <Notice tone="success" role="status">
          {`Đã nhập ${run.data.imported.map((x) => `${formatVnNumber(x.rows)} ${x.kind === 'PAGE' ? 'trang' : 'truy vấn'}`).join(', ')}.`}
        </Notice>
      )}
    </>
  );
}

function Overview({ data, period, onPick }: { data: SearchStatsOverview; period: SearchPeriod; onPick: (p: SearchPeriod | null) => void }) {
  const { confirm, dialog } = useConfirm();
  const refresh = useRefresh();
  const remove = useMutation({
    mutationFn: () => deleteSearchStats(period),
    onSuccess: async () => {
      onPick(null);
      await refresh();
    },
  });
  const askRemove = async () => {
    if (await confirm({ title: 'Xoá số liệu kỳ này', message: `Số liệu Google từ ${periodText(period)} sẽ bị xoá. Nhập lại tệp thì có lại.`, confirmLabel: 'Xoá', tone: 'danger' })) remove.mutate();
  };
  const lowCtr = `${formatVnNumber(data.lowCtrPct)}%`;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Kỳ số liệu" className={`${FIELD_CLASS} min-h-[44px] sm:min-h-[36px]`} value={periodKey(period)} onChange={(e) => onPick(data.periods.find((p) => periodKey(p) === e.target.value) ?? null)}>
          {data.periods.map((p) => (
            <option key={periodKey(p)} value={periodKey(p)}>
              {periodText(p)}
            </option>
          ))}
        </select>
        <button type="button" className={`${BTN_LINK_DANGER} text-xs`} disabled={remove.isPending} onClick={() => void askRemove()}>
          Xoá kỳ này
        </button>
      </div>
      {remove.isError && (
        <Notice tone="danger" role="alert">
          {actionErrorText(remove.error)}
        </Notice>
      )}
      <StatTable title="Trang hiện nhiều nhất" kind="PAGE" table={data.pages} period={period} empty="Chưa có trang nào được Google hiện." />
      <StatTable title={`Truy vấn ít người bấm (dưới ${lowCtr})`} kind="QUERY" table={data.queries} period={period} empty={`Không có truy vấn nào dưới ${lowCtr}.`} />
      {dialog}
    </>
  );
}

function StatTable({ title, kind, table, period, empty }: { title: string; kind: SearchStatKind; table: SearchStatTable | null; period: SearchPeriod; empty: string }) {
  const download = useMutation({ mutationFn: () => downloadSearchStats(period, kind) });
  return (
    <section aria-label={title} data-testid={`search-${kind.toLowerCase()}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="min-w-0 text-sm font-semibold text-stone-900">{title}</h3>
        {table && (
          <button type="button" className={`${BTN_LINK} shrink-0 text-xs`} aria-label={`Tải CSV: ${title}`} disabled={download.isPending} onClick={() => download.mutate()}>
            Tải CSV
          </button>
        )}
      </div>
      {download.isError && (
        <Notice tone="danger" role="alert">
          {actionErrorText(download.error)}
        </Notice>
      )}
      {!table ? (
        <p className="text-sm text-stone-600">{`Kỳ này chưa nhập tệp ${kind === 'PAGE' ? 'Trang' : 'Truy vấn'}.`}</p>
      ) : (
        <>
          <p className="text-xs text-stone-600">
            {`Cả kỳ: hiện ${formatVnNumber(table.totals.impressions)}, bấm ${formatVnNumber(table.totals.clicks)}. `}
            {table.previous ? `So với ${periodText(table.previous)}: hiện ${delta(table.totals.impressions - table.previous.totals.impressions)}, bấm ${delta(table.totals.clicks - table.previous.totals.clicks)}.` : 'Chưa có kỳ trước cùng độ dài để so.'}
          </p>
          {table.truncated && <p className="text-xs text-stone-600">Google chỉ xuất 1.000 dòng đầu, tệp này có thể còn thiếu.</p>}
          {table.items.length === 0 ? (
            <p className="mt-2 text-sm text-stone-600">{empty}</p>
          ) : (
            <ul className="divide-y divide-stone-100">
              {table.items.map((r) => (
                <li key={r.label} className="py-2">
                  <p className="break-words text-sm font-medium text-stone-900">{r.label}</p>
                  <dl className="mt-1 grid grid-cols-4 gap-x-2">
                    <Stat label="Hiện" value={r.impressions} old={r.previous?.impressions} />
                    <Stat label="Bấm" value={r.clicks} old={r.previous?.clicks} />
                    <Stat label="Tỉ lệ bấm" value={percent(r)} old={r.previous && percent(r.previous)} unit="%" />
                    <Stat label="Vị trí" value={round1(r.position)} old={r.previous && round1(r.previous.position)} />
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

/** Làm tròn xuống: 0,97% không được hiện thành "1%" ngay dưới tiêu đề "dưới 1%". Làm tròn 6 số trước để 0,29 × 100 không thành 28,999. */
const percent = (n: SearchNumbers) => Math.floor(Number((n.ctr * 1000).toFixed(6))) / 10;
const delta = (n: number) => (n > 0 ? `+${formatVnNumber(n)}` : n < 0 ? `−${formatVnNumber(-n)}` : 'không đổi');

function Stat({ label, value, old, unit = '' }: { label: string; value: number; old?: number | null; unit?: string }) {
  const change = old === undefined || old === null ? 0 : round1(value - old);
  return (
    <div className="min-w-0">
      <dt className="text-xs text-stone-600">{label}</dt>
      <dd className="text-sm text-stone-900">
        {`${formatVnNumber(value)}${unit}`}
        {change !== 0 && <span className="block text-xs text-stone-600">{delta(change)}</span>}
      </dd>
    </div>
  );
}
