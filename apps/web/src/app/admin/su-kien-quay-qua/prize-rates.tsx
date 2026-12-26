'use client';

import { useCallback, useEffect, useState } from 'react';
import { LoadError } from '@/components/admin/ui';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { BASE, btn, card, SaveMessage, useSave, type PanelProps } from './shared';

export interface Overview {
  /**
   * `ratePct`: tỉ lệ trúng thực lúc này. `setPct`: phần đã đặt trên mọi giải sửa được, kể cả giải hết suất (ô nhập dùng số này để Lưu không xoá mức cũ).
   * `editable`: giải đang bật, không phải quà rương (máy chủ đòi % cho đủ tập này). `soldOut`: đã phát hết suất, không trúng được nữa.
   */
  rates: { id: string; label: string; ratePct: number; setPct: number; inPool: boolean; editable: boolean; soldOut: boolean; spins: number }[];
  missions: { code: string; title: string; ticketsReward: number; isActive: boolean; kind: 'follow' | 'app'; users: number; times: number }[];
  /** Vòng quay chia trọng số theo hạng khách: % một hàng không đúng với tỉ lệ thật, máy chủ từ chối Lưu tỉ lệ. */
  ratesByTier: boolean;
}

/** Cộng theo điểm cơ bản (0,01%) để 33,33 + 33,33 + 33,34 ra đúng 100, không lệch số thực. */
export const sumBasis = (draft: Record<string, string>) =>
  Object.values(draft).reduce((s, v) => s + (v.trim() === '' || !Number.isFinite(Number(v)) ? 0 : Math.round(Number(v) * 100)), 0);

export function PrizeRates({ eventId, onSaved, onOpenGifts }: PanelProps & { onOpenGifts: () => void }) {
  const [data, setData] = useState<Overview | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const { busy, message, save } = useSave(onSaved);

  const apply = useCallback((o: Overview) => {
    setData(o);
    setDraft(Object.fromEntries(o.rates.filter((r) => r.editable).map((r) => [r.id, String(r.setPct)])));
  }, []);
  const load = useCallback(async () => {
    setError('');
    try {
      apply(await coreHttp.get<Overview>(`${BASE}/events/${eventId}/campaign`));
    } catch (e) {
      setError(actionErrorText(e));
    }
  }, [eventId, apply]);
  useEffect(() => void load(), [load]);

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <p role="status" className="text-sm text-stone-600">Đang tải…</p>;
  if (data.ratesByTier)
    return (
      <p className={`${card} text-sm text-stone-700`}>
        Sự kiện này chia tỉ lệ theo hạng khách.{' '}
        <button type="button" onClick={onOpenGifts} className="inline-flex min-h-[44px] items-center font-semibold text-forest-700 underline">
          Sửa trọng số từng quà
        </button>
      </p>
    );

  const editable = data.rates.filter((r) => r.editable);
  const total = sumBasis(draft);
  const totalOk = total === 10_000;
  return (
    <section className={card} aria-label="Tỉ lệ trúng">
      <SaveMessage>{message}</SaveMessage>
      <ul className="space-y-2">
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
              value={draft[r.id] ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, [r.id]: e.target.value }))}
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
        onClick={() => void save(() => coreHttp.put<Overview>(`${BASE}/events/${eventId}/rates`, { rates: editable.map((r) => ({ id: r.id, ratePct: Number(draft[r.id] || 0) })) }), apply, 'Đã lưu tỉ lệ trúng.')}
      >
        Lưu tỉ lệ
      </button>
      <p className="mt-2 text-xs text-stone-600">Giải trong rương không nằm ở đây. Tổng phải đúng 100%. Đặt 0% để giải ngừng trúng mà không xoá.</p>
    </section>
  );
}
