'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';

const BASE = '/admin/event-wheel';

interface EventRow {
  id: string;
  title: string;
  isActive: boolean;
}
export interface Overview {
  event: { id: string; title: string; isActive: boolean; freeshipThresholdVnd: number };
  /**
   * `ratePct`: tỉ lệ trúng thực lúc này. `setPct`: phần đã đặt trên mọi giải sửa được, kể cả giải hết suất (ô nhập dùng số này để Lưu không xoá mức cũ).
   * `editable`: giải đang bật, không phải quà rương (máy chủ đòi % cho đủ tập này). `soldOut`: đã phát hết suất, không trúng được nữa.
   */
  rates: { id: string; label: string; ratePct: number; setPct: number; inPool: boolean; editable: boolean; soldOut: boolean; spins: number }[];
  missions: { code: string; title: string; ticketsReward: number; isActive: boolean; kind: 'follow' | 'app'; users: number; times: number }[];
  stats: { spins: number; players: number; daily: { day: string; spins: number }[]; giftOrders: number; giftOrdersOverThreshold: number; upsellRate: number | null };
  /** Vòng quay chia trọng số theo hạng khách: % một hàng không đúng với tỉ lệ thật, máy chủ từ chối Lưu tỉ lệ. */
  ratesByTier: boolean;
}

const card = 'rounded-xl border border-stone-200 bg-white p-3';
const btn = 'min-h-[44px] rounded-lg bg-forest-700 px-4 text-sm font-semibold text-white disabled:opacity-50';
const btn2 = 'min-h-[44px] rounded-lg border border-stone-300 bg-white px-4 text-sm font-semibold disabled:opacity-50';

const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;
const pct = (n: number | null) => (n === null ? 'Chưa có đơn' : `${(n * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`);
/** Cộng theo điểm cơ bản (0,01%) để 33,33 + 33,33 + 33,34 ra đúng 100, không lệch số thực. */
export const sumBasis = (draft: Record<string, string>) =>
  Object.values(draft).reduce((s, v) => s + (v.trim() === '' || !Number.isFinite(Number(v)) ? 0 : Math.round(Number(v) * 100)), 0);

export function CampaignManager() {
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [eventId, setEventId] = useState('');
  const [data, setData] = useState<Overview | null>(null);
  const [rateDraft, setRateDraft] = useState<Record<string, string>>({});
  const [activeDraft, setActiveDraft] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const apply = useCallback((o: Overview) => {
    setData(o);
    setRateDraft(Object.fromEntries(o.rates.filter((r) => r.editable).map((r) => [r.id, String(r.setPct)])));
    setActiveDraft(Object.fromEntries(o.missions.map((m) => [m.code, m.isActive])));
  }, []);

  useEffect(() => {
    coreHttp
      .get<EventRow[]>(`${BASE}/events`)
      .then((rows) => {
        setEvents(rows);
        setEventId((cur) => cur || rows.find((e) => e.isActive)?.id || rows[0]?.id || '');
      })
      .catch((e: unknown) => setMessage(actionErrorText(e)));
  }, []);

  useEffect(() => {
    if (!eventId) return;
    let live = true;
    coreHttp
      .get<Overview>(`${BASE}/events/${eventId}/campaign`)
      .then((o) => live && apply(o))
      .catch((e: unknown) => live && setMessage(actionErrorText(e)));
    return () => {
      live = false;
    };
  }, [eventId, apply]);

  const run = async (work: () => Promise<Overview>, ok: string) => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      apply(await work());
      setMessage(ok);
    } catch (e) {
      setMessage(actionErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const editable = useMemo(() => (data ? data.rates.filter((r) => r.editable) : []), [data]);
  const total = sumBasis(rateDraft);
  const totalOk = total === 10_000;
  const changed = data ? data.missions.filter((m) => activeDraft[m.code] !== m.isActive) : [];

  if (!events) return <p className="text-sm text-stone-600">{message || 'Đang tải…'}</p>;
  if (events.length === 0) return <p className="text-sm text-stone-600">Chưa có sự kiện. Tạo ở trang Sự kiện quay quà.</p>;

  return (
    <div className="space-y-4">
      <label className="block text-xs font-semibold text-stone-600">
        Sự kiện
        <select className="mt-1 min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 text-sm font-normal text-stone-900" value={eventId} onChange={(e) => setEventId(e.target.value)}>
          {events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
              {e.isActive ? '' : ' (tắt)'}
            </option>
          ))}
        </select>
      </label>
      <p role="status" aria-live="polite" className="min-h-[1.25rem] text-sm text-stone-700">
        {message}
      </p>
      {data && (
        <>
          <section className={card} aria-labelledby="cm-stats">
            <h2 id="cm-stats" className="text-base font-semibold">Thống kê</h2>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
              <Stat label="Lượt quay" value={data.stats.spins.toLocaleString('vi-VN')} />
              <Stat label="Người chơi" value={data.stats.players.toLocaleString('vi-VN')} />
              <Stat label="Đơn có quà" value={data.stats.giftOrders.toLocaleString('vi-VN')} />
              <Stat label={`Nâng đơn từ ${vnd(data.event.freeshipThresholdVnd)}`} value={pct(data.stats.upsellRate)} note={`${data.stats.giftOrdersOverThreshold}/${data.stats.giftOrders} đơn`} />
            </dl>
            <ul className="mt-3 space-y-1" aria-label="Lượt quay 14 ngày gần nhất">
              {data.stats.daily.map((d) => {
                const max = Math.max(1, ...data.stats.daily.map((x) => x.spins));
                return (
                  <li key={d.day} className="flex items-center gap-2 text-xs text-stone-700">
                    <span className="w-14 shrink-0 tabular-nums">{d.day.slice(8)}/{d.day.slice(5, 7)}</span>
                    <span className="h-2 min-w-0 flex-1 rounded bg-stone-100">
                      <span className="block h-2 rounded bg-forest-700" style={{ width: `${(d.spins / max) * 100}%` }} />
                    </span>
                    <span className="w-8 shrink-0 text-right tabular-nums">{d.spins}</span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className={card} aria-labelledby="cm-rates">
            <h2 id="cm-rates" className="text-base font-semibold">Tỉ lệ trúng</h2>
            {data.ratesByTier ? (
              <p className="mt-1 text-sm text-stone-700">
                Sự kiện này chia tỉ lệ theo hạng khách.{' '}
                <Link href="/admin/su-kien-quay-qua" className="inline-flex min-h-[44px] items-center font-semibold text-forest-700 underline">
                  Sửa ở Sự kiện quay quà
                </Link>
              </p>
            ) : (
              <>
            <p className="mt-1 text-xs text-stone-600">Giải trong rương không nằm ở đây. Tổng phải đúng 100%. Đặt 0% để giải ngừng trúng mà không xoá.</p>
            <ul className="mt-2 space-y-2">
              {editable.map((r) => (
                <li key={r.id} className="flex items-center gap-2">
                  <label htmlFor={`rate-${r.id}`} className="min-w-0 flex-1 break-words text-sm">
                    {r.label}
                    <span className="block text-xs text-stone-600">
                      {r.spins} lượt trúng{r.soldOut ? ' · Hết suất' : ''}
                    </span>
                  </label>
                  <input
                    id={`rate-${r.id}`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={100}
                    step={0.01}
                    className="min-h-[44px] w-24 rounded-lg border border-stone-300 bg-white px-2 text-right text-sm"
                    value={rateDraft[r.id] ?? ''}
                    onChange={(e) => setRateDraft((d) => ({ ...d, [r.id]: e.target.value }))}
                  />
                  <span className="text-sm">%</span>
                </li>
              ))}
            </ul>
            <p className={`mt-2 text-sm font-semibold ${totalOk ? 'text-forest-700' : 'text-red-800'}`}>Tổng: {(total / 100).toLocaleString('vi-VN')}%{totalOk ? '' : ' (cần 100%)'}</p>
            <button
              type="button"
              className={`${btn} mt-2`}
              disabled={busy || !totalOk}
              onClick={() => run(() => coreHttp.put<Overview>(`${BASE}/events/${eventId}/rates`, { rates: editable.map((r) => ({ id: r.id, ratePct: Number(rateDraft[r.id] || 0) })) }), 'Đã lưu tỉ lệ trúng.')}
            >
              Lưu tỉ lệ
            </button>
              </>
            )}
          </section>

          <section className={card} aria-labelledby="cm-missions">
            <h2 id="cm-missions" className="text-base font-semibold">Nhiệm vụ nhận lượt quay</h2>
            {(['follow', 'app'] as const).map((kind) => {
              const rows = data.missions.filter((m) => m.kind === kind);
              return (
                <div key={kind} className="mt-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-stone-700">{kind === 'follow' ? `Follow kênh (${rows.length})` : `Việc trong app (${rows.length})`}</h3>
                    <div className="flex gap-2">
                      <button type="button" className="min-h-[44px] px-2 text-xs font-semibold text-forest-700 underline" onClick={() => setActiveDraft((d) => ({ ...d, ...Object.fromEntries(rows.map((m) => [m.code, true])) }))}>Bật hết</button>
                      <button type="button" className="min-h-[44px] px-2 text-xs font-semibold text-forest-700 underline" onClick={() => setActiveDraft((d) => ({ ...d, ...Object.fromEntries(rows.map((m) => [m.code, false])) }))}>Tắt hết</button>
                    </div>
                  </div>
                  <ul>
                    {rows.map((m) => (
                      <li key={m.code} className="border-t border-stone-100">
                        <label className="flex min-h-[44px] cursor-pointer items-center gap-3 py-1">
                          <input type="checkbox" className="h-5 w-5 shrink-0" checked={activeDraft[m.code] ?? false} onChange={(e) => setActiveDraft((d) => ({ ...d, [m.code]: e.target.checked }))} />
                          <span className="min-w-0 flex-1 break-words text-sm">
                            {m.title}
                            <span className="block text-xs text-stone-600">+{m.ticketsReward} lượt · {m.users} người nhận</span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            <div className="mt-3 flex gap-2">
              <button type="button" className={btn} disabled={busy || changed.length === 0} onClick={() => run(() => coreHttp.put<Overview>(`${BASE}/events/${eventId}/missions-active`, { items: changed.map((m) => ({ code: m.code, isActive: activeDraft[m.code] })) }), 'Đã lưu nhiệm vụ.')}>
                Lưu nhiệm vụ{changed.length ? ` (${changed.length})` : ''}
              </button>
              <button type="button" className={btn2} disabled={busy || changed.length === 0} onClick={() => setActiveDraft(Object.fromEntries(data.missions.map((m) => [m.code, m.isActive])))}>Bỏ thay đổi</button>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg bg-stone-50 p-2">
      <dt className="break-words text-xs text-stone-600">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
      {note && <dd className="text-xs text-stone-600">{note}</dd>}
    </div>
  );
}
