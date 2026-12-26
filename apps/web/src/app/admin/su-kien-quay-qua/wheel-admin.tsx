'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { LoadError } from '@/components/admin/ui';
import { SegmentedTabs } from '@/components/ui/segmented-tabs';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { CreateEvent } from './create-event';
import { EventWheelDesk } from './event-wheel-desk';
import { PrizeRates } from './prize-rates';
import { PromoRoiBoard } from './promo-roi-board';
import { EventQuestsDesk } from './quests-desk';
import { BASE, btn2, input, SavingContext, type EventRow, type PanelProps } from './shared';
import { WheelHistory } from './wheel-history';
import { WheelMissions } from './wheel-missions';
import { WheelResults } from './wheel-results';

/** `key` nằm trên URL (`?tab=`) và là đích của ba link cũ trong next.config.mjs: đổi tên thì phải đổi cả hai nơi. */
export const WHEEL_TABS = [
  { key: 'qua', label: 'Quà' },
  { key: 'ti-le', label: 'Tỉ lệ trúng' },
  { key: 'nhiem-vu', label: 'Nhiệm vụ' },
  { key: 'lai-lo', label: 'Lãi lỗ' },
  { key: 'nhat-ky', label: 'Nhật ký' },
] as const;
type WheelTab = (typeof WHEEL_TABS)[number]['key'];
const isTab = (v: string | null): v is WheelTab => WHEEL_TABS.some((t) => t.key === v);

const EVENT_PARAM = 'su-kien';
const LAST_EVENT_KEY = 'tubu.admin.wheel.event';
function lastEvent(): string {
  try {
    return window.sessionStorage.getItem(LAST_EVENT_KEY) ?? '';
  } catch {
    return '';
  }
}

function MissionsPanel({ eventId, events, onSaved }: PanelProps & { events: EventRow[] }) {
  // Cảnh báo "còn bật nhiệm vụ kênh cũ" của phần dưới tính theo nhiệm vụ của phần trên, nên lưu ở trên thì phần dưới đọc lại.
  const [saves, setSaves] = useState(0);
  return (
    <div className="space-y-4">
      <WheelMissions
        eventId={eventId}
        onSaved={() => {
          setSaves((n) => n + 1);
          onSaved();
        }}
      />
      <EventQuestsDesk eventId={eventId} events={events} reloadKey={saves} onSaved={onSaved} />
    </div>
  );
}

/** Mọi việc của một đợt quay ở một chỗ: chọn sự kiện một lần, rồi năm tab cùng nói về sự kiện đó. */
export function WheelAdmin() {
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [error, setError] = useState('');
  const [eventId, setEventId] = useState('');
  const [tab, setTab] = useState<WheelTab | null>(null);
  // Tab đã mở thì giữ nguyên trong trang (ẩn đi) để chữ gõ dở còn đó; `revs` tăng là dựng lại tab đó từ đầu.
  const [opened, setOpened] = useState<WheelTab[]>([]);
  const [revs, setRevs] = useState<Partial<Record<WheelTab, number>>>({});
  const [creating, setCreating] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const reads = useRef(0);
  const wanted = useRef('');
  const tabRef = useRef<WheelTab>('qua');
  tabRef.current = tab ?? 'qua';

  /** `null`: đã có lượt đọc mới hơn, bỏ kết quả này. */
  const fetchEvents = useCallback(async () => {
    const mine = ++reads.current;
    const rows = await coreHttp.get<EventRow[]>(`${BASE}/events`);
    return mine === reads.current ? rows : null;
  }, []);
  const load = useCallback(async () => {
    setError('');
    try {
      const rows = await fetchEvents();
      if (!rows) return;
      if (!rows.some((e) => e.id === wanted.current)) wanted.current = (rows.find((e) => e.isActive) ?? rows[0])?.id ?? '';
      setEvents(rows);
      setEventId(wanted.current);
    } catch (e) {
      setError(actionErrorText(e));
    }
  }, [fetchEvents]);

  // Đọc URL sau khi mount: bấm Link thì lúc vẽ lần đầu `window.location` còn là trang cũ.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const asked = q.get('tab');
    const first = isTab(asked) ? asked : 'qua';
    wanted.current = q.get(EVENT_PARAM) || lastEvent();
    setTab(first);
    setOpened([first]);
    void load();
  }, [load]);

  useEffect(() => {
    if (!tab || !eventId) return;
    const q = new URLSearchParams(window.location.search);
    if (tab === 'qua') q.delete('tab');
    else q.set('tab', tab);
    q.set(EVENT_PARAM, eventId);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}?${q.toString()}`);
    try {
      window.sessionStorage.setItem(LAST_EVENT_KEY, eventId);
    } catch {
      // Trình duyệt chặn bộ nhớ: sự kiện đang chọn vẫn nằm trên URL.
    }
  }, [tab, eventId]);

  const openTab = (next: WheelTab) => {
    setTab(next);
    setOpened((o) => (o.includes(next) ? o : [...o, next]));
  };
  const selectEvent = (id: string) => {
    wanted.current = id;
    setEventId(id);
    setOpened([tabRef.current]);
    setNote('');
  };
  /** Các tab khác bỏ số cũ: ô Trọng số ở tab Quà mà còn số cũ thì lần lưu sau sẽ ghi đè tỉ lệ vừa đổi. */
  const saved = (from: WheelTab) => {
    setRevs((r) => Object.fromEntries(WHEEL_TABS.map((t) => [t.key, (r[t.key] ?? 0) + (t.key === from ? 0 : 1)])));
    setOpened([...new Set([from, tabRef.current])]);
  };
  const created = (id: string, text: string) => {
    wanted.current = id;
    setCreating(false);
    setNote(text);
    setTab('qua');
    setOpened(['qua']);
    // Cất màn của sự kiện cũ: tải lại hỏng thì chỉ còn dòng lỗi, không sửa nhầm sự kiện cũ dưới câu "Đã tạo".
    setEvents(null);
    void load();
  };

  const alert = error ? <LoadError message={error} onRetry={load} /> : null;
  if (!events || !tab) return alert ?? <p role="status" className="text-sm text-stone-600">Đang tải…</p>;
  const current = events.find((e) => e.id === eventId) ?? null;

  const renderPanel = (key: WheelTab) => {
    const p: PanelProps = { eventId, onSaved: () => saved(key) };
    if (key === 'ti-le') return <PrizeRates {...p} onOpenGifts={() => openTab('qua')} />;
    if (key === 'nhiem-vu') return <MissionsPanel {...p} events={events} />;
    if (key === 'nhat-ky') return <WheelHistory eventId={eventId} />;
    if (key === 'lai-lo')
      return (
        <div className="space-y-3">
          <PromoRoiBoard eventId={eventId} />
          <WheelResults eventId={eventId} />
        </div>
      );
    return (
      <EventWheelDesk
        {...p}
        onSaved={() => {
          p.onSaved();
          // Tên và trạng thái ở ô chọn đổi theo; lỗi tải lại chỉ làm ô chọn còn tên cũ.
          void fetchEvents().then((rows) => rows && setEvents(rows)).catch(() => undefined);
        }}
      />
    );
  };

  return (
    <SavingContext.Provider value={setSaving}>
    <div className="space-y-2">
      {alert}
      <fieldset disabled={saving} className="min-w-0 space-y-2">
      <div className="flex gap-2">
        {current && (
          <select aria-label="Chọn sự kiện" className={`${input} min-w-0 flex-1`} value={eventId} onChange={(e) => selectEvent(e.target.value)}>
            {events.map((e) => (
              <option key={e.id} value={e.id}>{`${e.title} (${e.isActive ? 'đang bật' : 'đang tắt'})`}</option>
            ))}
          </select>
        )}
        {current && (
          <button type="button" className={`${btn2} shrink-0`} aria-expanded={creating} aria-controls={creating ? 'tao-su-kien' : undefined} onClick={() => setCreating((v) => !v)}>
            {creating ? 'Đóng' : 'Tạo sự kiện'}
          </button>
        )}
      </div>
      {!current && <p className="text-sm text-stone-600">Chưa có sự kiện nào. Tạo sự kiện đầu tiên:</p>}
      {(creating || !current) && <CreateEvent current={current} onCreated={created} />}
      </fieldset>
      {note && <p role="status" className="rounded-lg bg-stone-100 p-3 text-sm">{note}</p>}
      {current && (
        <>
          <SegmentedTabs items={WHEEL_TABS.map((t) => ({ ...t }))} value={tab} onChange={(k) => isTab(k) && openTab(k)} scroll label="Mục của sự kiện" />
          {WHEEL_TABS.filter((t) => opened.includes(t.key)).map((t) => (
            <div key={`${t.key}:${eventId}:${revs[t.key] ?? 0}`} role="tabpanel" aria-label={t.label} hidden={t.key !== tab}>
              <fieldset disabled={saving} className="min-w-0">{renderPanel(t.key)}</fieldset>
            </div>
          ))}
        </>
      )}
    </div>
    </SavingContext.Provider>
  );
}
