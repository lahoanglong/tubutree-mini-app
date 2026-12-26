'use client';

import { useCallback, useEffect, useState } from 'react';
import { LoadError } from '@/components/admin/ui';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { BASE, card, nf, type Stats } from './shared';

type Daily = { day: string; spins: number }[];

/** Phần người chơi của tab Lãi lỗ: lượt quay, 14 ngày gần nhất, nguồn mời. Tiền và đơn nằm ở `PromoRoiBoard` ngay trên. */
export function WheelResults({ eventId }: { eventId: string }) {
  const [data, setData] = useState<{ stats: Stats; daily: Daily } | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try {
      const [stats, campaign] = await Promise.all([coreHttp.get<Stats>(`${BASE}/events/${eventId}/stats`), coreHttp.get<{ stats: { daily: Daily } }>(`${BASE}/events/${eventId}/campaign`)]);
      setData({ stats, daily: campaign.stats.daily });
    } catch (e) {
      setError(actionErrorText(e));
    }
  }, [eventId]);
  useEffect(() => void load(), [load]);

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <p role="status" className="text-sm text-stone-600">Đang tải…</p>;
  const { stats, daily } = data;
  const max = Math.max(...daily.map((d) => d.spins), 0);
  return (
    <>
      <section className={card} aria-label="Lượt quay">
        <h2 className="text-sm font-semibold text-stone-800">Lượt quay</h2>
        <dl className="mt-2 divide-y divide-stone-100 text-sm">
          {[
            ['Lượt quay', stats.spins],
            ['Người tham gia', stats.players],
            ['Quà hiện vật đã trúng', Object.values(stats.gifts).reduce((a, b) => a + b, 0)],
          ].map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-3 py-1.5">
              <dt className="min-w-0 text-stone-700">{k}</dt>
              <dd className="shrink-0 font-medium tabular-nums">{nf(Number(v))}</dd>
            </div>
          ))}
        </dl>
        {max > 0 && (
          <ul className="mt-3 space-y-1" aria-label="Lượt quay 14 ngày gần nhất">
            {daily.map((d) => (
              <li key={d.day} className="flex items-center gap-2 text-xs text-stone-700">
                <span className="w-14 shrink-0 tabular-nums">{d.day.slice(8)}/{d.day.slice(5, 7)}</span>
                <span className="h-2 min-w-0 flex-1 rounded bg-stone-100">
                  <span className="block h-2 rounded bg-forest-700" style={{ width: `${(d.spins / max) * 100}%` }} />
                </span>
                <span className="w-10 shrink-0 text-right tabular-nums">{nf(d.spins)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {stats.bySource && stats.bySource.length > 0 && (
        <section className={`${card} overflow-x-auto`} aria-label="Theo nguồn mời">
          <h2 className="text-sm font-semibold text-stone-800">Theo nguồn mời</h2>
          <table data-testid="wheel-by-source" className="mt-2 w-full text-left text-sm">
            <thead className="text-xs text-stone-600">
              <tr>
                <th className="py-1 pr-2">Nguồn</th>
                <th className="py-1 pr-2">Chiến dịch</th>
                <th className="py-1 pr-2">Lượt quay</th>
                <th className="py-1 pr-2">Người chơi</th>
                <th className="py-1 pr-2">Quà vào giỏ</th>
                <th className="py-1">Đơn có quà</th>
              </tr>
            </thead>
            <tbody>
              {stats.bySource.map((r) => (
                <tr key={`${r.source}|${r.campaign}`} className="border-t border-stone-200">
                  <td className="py-1 pr-2">{r.source}</td>
                  <td className="py-1 pr-2">{r.campaign || '—'}</td>
                  <td className="py-1 pr-2 tabular-nums">{nf(r.spins)}</td>
                  <td className="py-1 pr-2 tabular-nums">{nf(r.players)}</td>
                  <td className="py-1 pr-2 tabular-nums">{nf(r.claims)}</td>
                  <td className="py-1 tabular-nums">{nf(r.orders)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
