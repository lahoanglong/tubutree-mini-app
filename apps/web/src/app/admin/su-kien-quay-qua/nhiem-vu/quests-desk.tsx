'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';

const KINDS = [
  ['ZALO_OA', 'Quan tâm Zalo OA của shop (xác minh khi được)'],
  ['SOCIAL', 'Theo dõi kênh khác (chỉ ghi nhận mở link)'],
  ['SHARE_WIN', 'Chia sẻ thẻ trúng thưởng'],
  ['INVITE', 'Mời bạn mới quay'],
] as const;
const PLATFORMS = ['zalo', 'facebook', 'tiktok', 'youtube', 'instagram', 'shopee', 'lazada', 'other'] as const;

interface EventRow {
  id: string;
  slug: string;
  title: string;
}
interface Quest {
  id: string;
  kind: string;
  platform: string;
  title: string;
  url: string | null;
  ticketsReward: number;
  period: string;
  maxPerPeriod: number;
  sortOrder: number;
  isActive: boolean;
  ticketsGranted: number;
  unverifiedGranted: number;
}
interface Settings {
  dailyBonusCap: number;
  unverifiedDailyCap: number;
  quizEnabled: boolean;
  quizPerDay: number;
  quizPassScore: number;
  quizTickets: number;
  gameEnabled: boolean;
  gameTickets: number;
  gamePassScore: number;
  gameSeconds: number;
}
interface Detail {
  event: EventRow;
  settings: Settings;
  quests: Quest[];
  stats: { ticketsTotal: number; quiz: { attempts: number; passed: number; tickets: number }; game: { runs: number; passed: number; tickets: number } };
  overlapWarnings: string[];
}

const field = 'min-h-11 w-full rounded-lg border border-stone-450 bg-stone-0 px-3 text-sm';
const btn = 'inline-flex min-h-11 items-center justify-center rounded-lg bg-forest-700 px-4 text-sm font-semibold text-stone-0 disabled:opacity-60';
const btn2 = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-stone-450 bg-stone-0 px-4 text-sm font-semibold text-stone-800';
const box = 'mt-4 rounded-xl border border-stone-200 bg-stone-0 p-4';

type QuestDraft = Omit<Quest, 'id' | 'ticketsGranted' | 'unverifiedGranted'> & Partial<Pick<Quest, 'id' | 'ticketsGranted' | 'unverifiedGranted'>>;

const BLANK: QuestDraft = {
  kind: 'SOCIAL',
  platform: 'facebook',
  title: '',
  url: '',
  ticketsReward: 1,
  period: 'ONCE',
  maxPerPeriod: 1,
  sortOrder: 100,
  isActive: false,
};

/** Bàn cấu hình lượt quay thêm theo từng sự kiện: trần mỗi ngày, đố vui, Phân loại rác, nhiệm vụ kênh. */
export function EventQuestsDesk() {
  const [events, setEvents] = useState<EventRow[]>([]);
  const [eventId, setEventId] = useState('');
  const [d, setD] = useState<Detail | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState('');

  useEffect(() => {
    coreHttp
      .get<EventRow[]>('/admin/event-wheel/events')
      .then((rows) => {
        setEvents(rows);
        if (rows[0]) setEventId(rows[0].id);
      })
      .catch((e: unknown) => setMsg(actionErrorText(e)));
  }, []);

  const load = useCallback(() => {
    if (!eventId) return;
    coreHttp
      .get<Detail>(`/admin/event-quests/events/${eventId}`)
      .then(setD)
      .catch((e: unknown) => setMsg(actionErrorText(e)));
  }, [eventId]);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<Detail>, ok: string) => {
    setBusy(true);
    setMsg('');
    try {
      setD(await fn());
      setMsg(ok);
    } catch (e) {
      setMsg(actionErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const saveSettings = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const n = (k: string) => Number(f.get(k));
    const body: Settings = {
      dailyBonusCap: n('dailyBonusCap'),
      unverifiedDailyCap: n('unverifiedDailyCap'),
      quizEnabled: f.get('quizEnabled') === 'on',
      quizPerDay: n('quizPerDay'),
      quizPassScore: n('quizPassScore'),
      quizTickets: n('quizTickets'),
      gameEnabled: f.get('gameEnabled') === 'on',
      gameTickets: n('gameTickets'),
      gamePassScore: n('gamePassScore'),
      gameSeconds: n('gameSeconds'),
    };
    void run(() => coreHttp.put<Detail>(`/admin/event-quests/events/${eventId}/settings`, body), 'Đã lưu cài đặt.');
  };

  const saveQuest = (q: QuestDraft) =>
    run(
      () =>
        coreHttp.put<Detail>(`/admin/event-quests/events/${eventId}/quests`, {
          ...(q.id ? { id: q.id } : {}),
          kind: q.kind,
          platform: q.platform,
          title: q.title,
          url: q.kind === 'ZALO_OA' || q.kind === 'SOCIAL' ? q.url || null : null,
          ticketsReward: Number(q.ticketsReward),
          period: q.kind === 'INVITE' ? 'ONCE' : q.period,
          maxPerPeriod: Number(q.maxPerPeriod),
          sortOrder: Number(q.sortOrder),
          isActive: q.isActive,
        }),
      'Đã lưu nhiệm vụ.',
    );

  return (
    <div>
      <label className="block text-sm font-semibold">
        Sự kiện
        <select className={`${field} mt-1`} value={eventId} onChange={(e) => setEventId(e.target.value)}>
          {events.map((ev) => (
            <option key={ev.id} value={ev.id}>
              {ev.title} ({ev.slug})
            </option>
          ))}
        </select>
      </label>
      {msg && (
        <p role="status" className="mt-3 text-sm text-stone-800">
          {msg}
        </p>
      )}
      {d && (
        <>
          {d.overlapWarnings.length > 0 && (
            <div role="alert" className={`${box} text-sm`}>
              Sự kiện này còn bật nhiệm vụ kênh cũ của vòng quay. Khách sẽ nhận hai lần cho cùng một kênh nếu bật cả nhiệm vụ ở đây. Tắt các dòng sau ở
              trang Sự kiện quay quà trước: {d.overlapWarnings.join(', ')}.
            </div>
          )}
          <div className={box}>
            <h2 className="font-semibold">Số liệu</h2>
            <p className="mt-1 text-sm text-stone-700">
              Tổng lượt thêm đã cấp: {d.stats.ticketsTotal}. Đố vui: {d.stats.quiz.attempts} bài, {d.stats.quiz.passed} bài đạt, {d.stats.quiz.tickets} lượt.
              Phân loại rác: {d.stats.game.runs} ván, {d.stats.game.passed} ván đạt, {d.stats.game.tickets} lượt.
            </p>
          </div>

          <form key={`s-${d.event.id}`} className={box} onSubmit={saveSettings}>
            <h2 className="font-semibold">Trần lượt và trò chơi</h2>
            <div className="mt-2 grid grid-cols-2 gap-3 text-sm">
              <Num name="dailyBonusCap" label="Trần lượt thêm mỗi ngày" v={d.settings.dailyBonusCap} min={0} max={20} />
              <Num name="unverifiedDailyCap" label="Trong đó chưa xác minh tối đa" v={d.settings.unverifiedDailyCap} min={0} max={20} />
              <Check name="quizEnabled" label="Bật đố vui" v={d.settings.quizEnabled} />
              <Num name="quizPerDay" label="Số câu mỗi ngày" v={d.settings.quizPerDay} min={3} max={10} />
              <Num name="quizPassScore" label="Số câu đúng để nhận" v={d.settings.quizPassScore} min={1} max={10} />
              <Num name="quizTickets" label="Lượt thưởng đố vui" v={d.settings.quizTickets} min={1} max={5} />
              <Check name="gameEnabled" label="Bật Phân loại rác" v={d.settings.gameEnabled} />
              <Num name="gameSeconds" label="Thời gian một ván (giây)" v={d.settings.gameSeconds} min={30} max={45} />
              <Num name="gamePassScore" label="Điểm đạt" v={d.settings.gamePassScore} min={1} max={80} />
              <Num name="gameTickets" label="Lượt thưởng trò chơi" v={d.settings.gameTickets} min={1} max={5} />
            </div>
            <button type="submit" className={`${btn} mt-3`} disabled={busy}>
              Lưu cài đặt
            </button>
          </form>

          <div className={box}>
            <h2 className="font-semibold">Nhiệm vụ</h2>
            {d.quests.length === 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  className={btn2}
                  disabled={busy}
                  onClick={() => void run(() => coreHttp.post<Detail>(`/admin/event-quests/events/${eventId}/preset`), 'Đã tạo bộ nhiệm vụ mẫu (đang tắt).')}
                >
                  Tạo từ mẫu
                </button>
                <select className={field} value={source} onChange={(e) => setSource(e.target.value)} aria-label="Chép từ sự kiện">
                  <option value="">Chép từ sự kiện…</option>
                  {events
                    .filter((ev) => ev.id !== eventId)
                    .map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.title}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  className={btn2}
                  disabled={busy || !source}
                  onClick={() => void run(() => coreHttp.post<Detail>(`/admin/event-quests/events/${eventId}/copy-from/${source}`), 'Đã chép nhiệm vụ (đang tắt).')}
                >
                  Chép
                </button>
              </div>
            )}
            {d.quests.map((q) => (
              <QuestForm key={q.id} q={q} busy={busy} onSave={saveQuest} />
            ))}
            <h3 className="mt-4 text-sm font-semibold">Thêm nhiệm vụ</h3>
            <QuestForm key={`new-${d.quests.length}`} q={BLANK} busy={busy} onSave={saveQuest} />
          </div>
        </>
      )}
    </div>
  );
}

function Num({ name, label, v, min, max }: { name: string; label: string; v: number; min: number; max: number }) {
  return (
    <label className="block">
      {label}
      <input name={name} type="number" inputMode="numeric" defaultValue={v} min={min} max={max} className={`${field} mt-1`} />
    </label>
  );
}

function Check({ name, label, v }: { name: string; label: string; v: boolean }) {
  return (
    <label className="flex min-h-11 items-center gap-2">
      <input name={name} type="checkbox" defaultChecked={v} />
      {label}
    </label>
  );
}

function QuestForm({ q, busy, onSave }: { q: QuestDraft; busy: boolean; onSave: (q: QuestDraft) => Promise<void> }) {
  const [v, setV] = useState<QuestDraft>({ ...q, url: q.url ?? '' });
  const set = <K extends keyof QuestDraft>(k: K, val: QuestDraft[K]) => setV((o) => ({ ...o, [k]: val }));
  const needsUrl = v.kind === 'ZALO_OA' || v.kind === 'SOCIAL';
  return (
    <form
      className="mt-3 grid grid-cols-2 gap-2 border-t border-stone-200 pt-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave(v);
      }}
    >
      <label className="col-span-2 block">
        Tiêu đề
        <input className={`${field} mt-1`} value={v.title} maxLength={80} required onChange={(e) => set('title', e.target.value)} />
      </label>
      <label className="block">
        Loại
        <select className={`${field} mt-1`} value={v.kind} onChange={(e) => set('kind', e.target.value)}>
          {KINDS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        Kênh
        <select className={`${field} mt-1`} value={v.platform} onChange={(e) => set('platform', e.target.value)}>
          {PLATFORMS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>
      {needsUrl && (
        <label className="col-span-2 block">
          Link (https://)
          <input className={`${field} mt-1`} type="url" value={v.url ?? ''} maxLength={300} required onChange={(e) => set('url', e.target.value)} />
        </label>
      )}
      <label className="block">
        Lượt thưởng
        <input className={`${field} mt-1`} type="number" min={1} max={5} value={v.ticketsReward} onChange={(e) => set('ticketsReward', Number(e.target.value))} />
      </label>
      <label className="block">
        Kỳ
        <select className={`${field} mt-1`} value={v.kind === 'INVITE' ? 'ONCE' : v.period} disabled={v.kind === 'INVITE'} onChange={(e) => set('period', e.target.value)}>
          <option value="ONCE">1 lần mỗi khách</option>
          <option value="DAILY">Mỗi ngày</option>
        </select>
      </label>
      <label className="block">
        {v.kind === 'INVITE' ? 'Số bạn tối đa' : 'Số lần mỗi kỳ'}
        <input className={`${field} mt-1`} type="number" min={1} max={10} value={v.maxPerPeriod} onChange={(e) => set('maxPerPeriod', Number(e.target.value))} />
      </label>
      <label className="block">
        Thứ tự
        <input className={`${field} mt-1`} type="number" min={0} max={10000} value={v.sortOrder} onChange={(e) => set('sortOrder', Number(e.target.value))} />
      </label>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={v.isActive} onChange={(e) => set('isActive', e.target.checked)} />
        Đang bật
      </label>
      <div className="flex items-center justify-end gap-2">
        {q.id && (
          <span className="text-caption text-stone-600">
            Đã cấp {q.ticketsGranted ?? 0} lượt, chưa xác minh {q.unverifiedGranted ?? 0}
          </span>
        )}
        <button type="submit" className={btn} disabled={busy}>
          {q.id ? 'Lưu' : 'Thêm'}
        </button>
      </div>
    </form>
  );
}
