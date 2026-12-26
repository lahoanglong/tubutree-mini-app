'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { LoadError } from '@/components/admin/ui';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import type { Overview } from './prize-rates';
import { BASE, btn, btn2, card, Field, input, num, SaveMessage, str, useSave, type MissionRow, type PanelProps } from './shared';

/**
 * Nhiệm vụ mời bạn tính theo đơn đầu (máy chủ đếm theo thưởng Điểm Xanh đơn đầu, đã chặn tự mời và có trần tháng). Không nằm trong bộ mặc định của
 * mùa mới (chủ chốt 16/12) nên Admin thêm bằng một chạm; sửa số lượt, trần hay tắt ở dòng nhiệm vụ như mọi nhiệm vụ khác.
 */
const FRIEND_FIRST_ORDER = {
  code: 'FRIEND_FIRST_ORDER',
  title: 'Bạn bè đặt đơn đầu',
  url: null,
  targetCount: 1,
  ticketsReward: 2,
  maxCompletions: 5,
  sortOrder: 185,
  isActive: true,
} as const;

const KINDS = [
  ['follow', 'Theo dõi kênh'],
  ['app', 'Việc trong app'],
] as const;

function MissionForm({ m, isActive, busy, onSave }: { m: MissionRow | null; isActive: boolean; busy: boolean; onSave: (body: MissionRow) => void }) {
  return (
    <form
      className="space-y-3 pb-3"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onSave({
          code: m?.code ?? str(f, 'code').toUpperCase(),
          title: str(f, 'title'),
          url: str(f, 'url') || null,
          targetCount: num(f, 'targetCount') ?? 1,
          ticketsReward: num(f, 'ticketsReward') ?? 1,
          maxCompletions: num(f, 'maxCompletions') ?? 1,
          sortOrder: num(f, 'sortOrder') ?? 0,
          isActive: m ? isActive : f.get('isActive') === 'on',
        });
      }}
    >
      {!m && <Field label="Mã (bắt đầu bằng FOLLOW_)"><input name="code" required defaultValue="FOLLOW_" className={input} /></Field>}
      <Field label="Tên nhiệm vụ"><input name="title" maxLength={160} required defaultValue={m?.title ?? ''} className={input} /></Field>
      {(!m || m.code.startsWith('FOLLOW_')) && <Field label="Link kênh (https)"><input name="url" maxLength={500} required defaultValue={m?.url ?? ''} className={input} /></Field>}
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Số lượt thưởng"><input name="ticketsReward" type="number" min={0} defaultValue={m?.ticketsReward ?? 1} className={input} /></Field>
        <Field label="Thứ tự"><input name="sortOrder" type="number" min={0} defaultValue={m?.sortOrder ?? 155} className={input} /></Field>
        <Field label="Cần làm (lần)"><input name="targetCount" type="number" min={1} defaultValue={m?.targetCount ?? 1} className={input} /></Field>
        <Field label="Nhận tối đa (lần)"><input name="maxCompletions" type="number" min={1} defaultValue={m?.maxCompletions ?? 1} className={input} /></Field>
      </div>
      {!m && (
        <label className="flex min-h-[44px] items-center gap-2 text-sm">
          <input name="isActive" type="checkbox" defaultChecked className="h-5 w-5" /> Đang dùng
        </label>
      )}
      <button className={btn} disabled={busy}>{m ? 'Lưu' : 'Thêm'}</button>
    </form>
  );
}

/** Nhiệm vụ của vòng quay: ô đầu dòng để bật tắt nhiều nhiệm vụ rồi lưu một lần, bấm vào tên để sửa chi tiết. */
export function WheelMissions({ eventId, onSaved }: PanelProps) {
  const [data, setData] = useState<{ rows: Overview['missions']; full: MissionRow[] } | null>(null);
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  // Lưu xong thì dựng lại đúng biểu mẫu đó, kể cả khi máy chủ không nhận số vừa gõ (nhiệm vụ kênh chỉ nhận một lần).
  const [saves, setSaves] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const { busy, message, save } = useSave(onSaved);

  const fetchAll = useCallback(async () => {
    const [o, d] = await Promise.all([coreHttp.get<Overview>(`${BASE}/events/${eventId}/campaign`), coreHttp.get<{ missions: MissionRow[] }>(`${BASE}/events/${eventId}`)]);
    return { rows: o.missions, full: d.missions };
  }, [eventId]);
  const load = useCallback(async () => {
    setError('');
    try {
      const next = await fetchAll();
      setData(next);
      setDraft(Object.fromEntries(next.rows.map((r) => [r.code, r.isActive])));
    } catch (e) {
      setError(actionErrorText(e));
    }
  }, [fetchAll]);
  useEffect(() => void load(), [load]);

  if (error) return <LoadError message={error} onRetry={load} />;
  if (!data) return <p role="status" className="text-sm text-stone-600">Đang tải…</p>;

  const isOn = (r: { code: string; isActive: boolean }) => draft[r.code] ?? r.isActive;
  const changed = data.rows.filter((r) => isOn(r) !== r.isActive);
  const put = (body: MissionRow) =>
    void save(
      () => coreHttp.put(`${BASE}/events/${eventId}/missions`, body),
      async () => {
        const next = await fetchAll();
        setData(next);
        setSaves((s) => ({ ...s, [body.code]: (s[body.code] ?? 0) + 1 }));
        // Chỉ nhiệm vụ vừa lưu lấy theo máy chủ; lựa chọn bật tắt chưa lưu ở dòng khác giữ nguyên.
        setDraft((d) => Object.fromEntries(next.rows.map((r) => [r.code, r.code === body.code ? r.isActive : (d[r.code] ?? r.isActive)])));
      },
      'Đã lưu nhiệm vụ.',
    );
  const setAll = (rows: Overview['missions'], on: boolean) => setDraft((d) => ({ ...d, ...Object.fromEntries(rows.map((r) => [r.code, on])) }));

  return (
    <section className={card} aria-label="Nhiệm vụ của vòng quay">
      <SaveMessage>{message}</SaveMessage>
      {KINDS.map(([kind, label]) => {
        const rows = data.rows.filter((r) => r.kind === kind);
        if (rows.length === 0) return null;
        return (
          <div key={kind} className="mb-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{`${label} (${rows.length})`}</h2>
              <div className="flex">
                <button type="button" className="min-h-[44px] px-2 text-xs font-semibold text-forest-700 underline" onClick={() => setAll(rows, true)}>Bật hết</button>
                <button type="button" className="min-h-[44px] px-2 text-xs font-semibold text-forest-700 underline" onClick={() => setAll(rows, false)}>Tắt hết</button>
              </div>
            </div>
            <ul>
              {rows.map((r) => {
                const full = data.full.find((x) => x.code === r.code);
                return (
                  <li key={r.code} data-mission={r.code} className="flex items-start border-t border-stone-100">
                    <label className="flex min-h-[44px] w-11 shrink-0 cursor-pointer items-center">
                      <input type="checkbox" aria-label={`Bật ${r.title}`} className="h-5 w-5" checked={isOn(r)} onChange={(e) => setDraft((d) => ({ ...d, [r.code]: e.target.checked }))} />
                    </label>
                    <details className="min-w-0 flex-1">
                      <summary className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 py-1 text-sm">
                        <span className="min-w-0 break-words">
                          {r.title}
                          <span className="block text-xs text-stone-600">{`+${r.ticketsReward} lượt · ${r.users} người nhận`}</span>
                        </span>
                        <span aria-hidden="true" className="shrink-0 text-xs font-semibold text-forest-700">Sửa</span>
                      </summary>
                      {full && <MissionForm key={`${saves[r.code] ?? 0}${JSON.stringify(full)}`} m={full} isActive={isOn(r)} busy={busy} onSave={put} />}
                    </details>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={btn}
          disabled={busy || changed.length === 0}
          onClick={() =>
            void save(
              () => coreHttp.put<Overview>(`${BASE}/events/${eventId}/missions-active`, { items: changed.map((r) => ({ code: r.code, isActive: isOn(r) })) }),
              (o) => {
                setData((d) => d && { ...d, rows: o.missions });
                setDraft(Object.fromEntries(o.missions.map((r) => [r.code, r.isActive])));
              },
              'Đã lưu nhiệm vụ.',
            )
          }
        >
          Lưu nhiệm vụ{changed.length ? ` (${changed.length})` : ''}
        </button>
        {changed.length > 0 && (
          <button type="button" className={btn2} disabled={busy} onClick={() => setDraft(Object.fromEntries(data.rows.map((r) => [r.code, r.isActive])))}>
            Bỏ thay đổi
          </button>
        )}
      </div>
      <div className="mt-3 border-t border-stone-100">
        <details>
          <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-semibold">+ Thêm nhiệm vụ kênh</summary>
          <MissionForm key={data.full.length} m={null} isActive busy={busy} onSave={put} />
        </details>
        {!data.full.some((x) => x.code === FRIEND_FIRST_ORDER.code) && (
          <button type="button" className={btn2} disabled={busy} onClick={() => put(FRIEND_FIRST_ORDER)}>
            + Thêm nhiệm vụ “{FRIEND_FIRST_ORDER.title}” (+{FRIEND_FIRST_ORDER.ticketsReward} lượt mỗi bạn)
          </button>
        )}
      </div>
    </section>
  );
}
