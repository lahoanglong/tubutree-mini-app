'use client';

import { useContext, useState, type FormEvent } from 'react';
import { coreHttp } from '@/lib/core-http';
import { actionErrorText } from '@/lib/error-text';
import { BASE, btn, card, Field, input, iso, SavingContext, str, ThemeSelect, type EventRow } from './shared';

/** Mọi cách tạo sự kiện ở một biểu mẫu: trống, hai bộ Giáng Sinh dựng sẵn, hoặc nhân bản sự kiện đang chọn. Bộ dựng sẵn đã có tên và ngày nên không hỏi thêm. */
export function CreateEvent({ current, onCreated }: { current: EventRow | null; onCreated: (id: string, note: string) => void }) {
  const [from, setFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const setSaving = useContext(SavingContext);
  const preset = from === 'christmas-2026' || from === 'xmas-2026';
  // Nhân bản luôn theo sự kiện đang chọn ở đầu trang, đúng tên đang ghi trong ô.
  const clone = from === 'clone' && current !== null;

  const create = async (f: FormData): Promise<[string, string]> => {
    if (from === 'christmas-2026') return [(await coreHttp.post<EventRow>(`${BASE}/seed-christmas`)).id, 'Đã có mẫu Giáng Sinh 2026. Sự kiện đang tắt, bạn xem lại rồi bật.'];
    if (from === 'xmas-2026') {
      const out = await coreHttp.post<{ event: { id: string }; created: boolean; warnings: string[] }>(`${BASE}/presets/xmas-2026`);
      const note = out.created ? 'Đã tạo bộ Giáng sinh Xanh 2026. Sự kiện đang tắt, bạn xem lại rồi bật.' : 'Bộ Giáng sinh Xanh 2026 đã có, mở bản đã có.';
      return [out.event.id, [note, ...out.warnings].join(' ')];
    }
    const body = { title: str(f, 'title'), slug: str(f, 'slug'), themeKey: str(f, 'themeKey'), startsAt: iso(f, 'startsAt'), endsAt: iso(f, 'endsAt') };
    const url = clone ? `${BASE}/events/${current.id}/clone` : `${BASE}/events`;
    return [(await coreHttp.post<EventRow>(url, body)).id, 'Đã tạo sự kiện, đang tắt.'];
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setSaving(true);
    setError('');
    try {
      onCreated(...(await create(f)));
    } catch (x) {
      setError(actionErrorText(x));
    } finally {
      setBusy(false);
      setSaving(false);
    }
  };

  return (
    <form id="tao-su-kien" className={`${card} space-y-3`} onSubmit={(e) => void submit(e)}>
      <Field label="Bắt đầu từ">
        <select name="from" className={input} value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">Sự kiện trống</option>
          {current && <option value="clone">{`Nhân bản “${current.title}”`}</option>}
          <option value="xmas-2026">Bộ Giáng sinh Xanh 2026 (chủ duyệt 20/12)</option>
          <option value="christmas-2026">Mẫu Giáng Sinh 2026</option>
        </select>
      </Field>
      {!preset && (
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Tên sự kiện"><input name="title" maxLength={160} required className={input} /></Field>
          <Field label="Đường dẫn (vd tet-2027)"><input name="slug" maxLength={120} required className={input} /></Field>
          <Field label="Bắt đầu"><input name="startsAt" type="datetime-local" required className={input} /></Field>
          <Field label="Kết thúc"><input name="endsAt" type="datetime-local" required className={input} /></Field>
          <Field label="Mùa"><ThemeSelect key={clone ? `${current.id}:${current.themeKey}` : 'blank'} value={clone ? current.themeKey : 'christmas'} /></Field>
        </div>
      )}
      <button className={btn} disabled={busy}>Tạo</button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </form>
  );
}
