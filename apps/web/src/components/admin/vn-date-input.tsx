'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { vnDateKey } from '@/lib/week';

/** "2026-10-03" -> "03/10/2026"; chuỗi rỗng hoặc sai dạng -> "". */
export function isoToVn(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/**
 * Gõ số liền nhau cũng được ("03102026" -> "03/10/2026"), hoặc gõ có dấu ngăn mà không cần đệm số 0 ("3/10/2026" -> "03/10/2026").
 * Bỏ ký tự lạ, tối đa 8 số.
 */
export function maskVnDate(raw: string): string {
  const iso = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})\s*$/.exec(raw);
  if (iso) return `${iso[3]!.padStart(2, '0')}/${iso[2]!.padStart(2, '0')}/${iso[1]}`;
  const parts = raw.split(/\D+/);
  if (parts.length > 1 && parts[0] !== '' && parts[0]!.length <= 2 && (parts[1] ?? '').length <= 2 && (parts[2] ?? '').length <= 4 && parts.length <= 3) {
    const pad = (v: string) => (v.length === 1 ? `0${v}` : v);
    const out = [pad(parts[0]!)];
    if (parts.length > 1) out.push(parts.length > 2 ? pad(parts[1]!) : parts[1]!);
    if (parts.length > 2) out.push(parts[2]!);
    return out.join('/');
  }
  const d = raw.replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

/** "03/10/2026" -> "2026-10-03"; null nếu thiếu số hoặc ngày không có thật (31/02). */
export function vnToIso(text: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

/**
 * Ô ngày luôn dd/mm/yyyy, không phụ thuộc ngôn ngữ của trình duyệt (ô `type="date"` gốc hiện mm/dd/yyyy trên Chrome tiếng Anh nên dễ nhập
 * nhầm 03/10 thành 10/03). Giá trị vào/ra vẫn là "yyyy-mm-dd" như ô gốc; chỉ báo lên cha khi gõ đủ một ngày có thật (hoặc xoá hết).
 * Nút lịch mở bộ chọn gốc của trình duyệt cho ai muốn bấm chọn.
 */
export function VnDateInput({
  value,
  onChange,
  min,
  max,
  disabled,
  className,
  ariaLabel,
  onPendingChange,
  rangeMessage,
}: {
  value: string;
  onChange: (iso: string) => void;
  /** true khi ô đang gõ dở hoặc có ngày không có thật: cha đang giữ ngày cũ nên nên khoá nút lưu/tạo. */
  onPendingChange?: (pending: boolean) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  /** Câu báo khi ngày nằm ngoài min/max (nói rõ phải làm gì); `null` = chỉ tô viền, cha đã tự báo bằng câu riêng. Bỏ trống dùng câu chung. */
  rangeMessage?: string | null;
}) {
  const [text, setText] = useState(isoToVn(value));
  const [touched, setTouched] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  // Cha đổi giá trị (nút "Bỏ lọc ngày", bấm chip nhanh) thì ô chữ theo; chỉ khi khác với những gì đang gõ để không giật con trỏ.
  useEffect(() => {
    setText((cur) => (vnToIso(cur) === value || (!value && cur === '') ? cur : isoToVn(value)));
  }, [value]);
  const iso = vnToIso(text);
  const outOfRange = !!iso && ((!!min && iso < min) || (!!max && iso > max));
  const invalid = touched && text !== '' && (iso === null || outOfRange);
  // Đang gõ dở: cha vẫn giữ ngày cũ nên nói rõ bộ lọc chưa đổi.
  const pending = !invalid && text !== '' && iso === null;
  const incomplete = text !== '' && iso === null;
  useEffect(() => {
    onPendingChange?.(incomplete);
  }, [incomplete, onPendingChange]);

  const edit = (raw: string) => {
    const next = maskVnDate(raw);
    setText(next);
    if (next === '') return onChange('');
    // min/max chỉ để tô lỗi: cha vẫn nhận ngày ngược để tự báo "Ngày bắt đầu phải trước ngày kết thúc".
    const parsed = vnToIso(next);
    if (parsed) onChange(parsed);
  };

  return (
    <span className="inline-flex flex-col items-start">
      <span className="relative inline-flex items-center">
        <input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder="dd/mm/yyyy"
          maxLength={10}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          value={text}
          disabled={disabled}
          onChange={(e) => edit(e.target.value)}
          onFocus={() => setTouched(false)}
          onBlur={() => setTouched(true)}
          className={`${className ?? ''} w-36 pr-9 ${invalid ? 'border-danger-fg' : ''}`}
        />
        <button
          type="button"
          aria-label={ariaLabel ? `Chọn ngày: ${ariaLabel}` : 'Chọn ngày từ lịch'}
          disabled={disabled}
          onClick={() => {
            try {
              picker.current?.showPicker?.();
            } catch {
              picker.current?.focus();
            }
          }}
          className="absolute right-0 inline-flex h-11 w-11 items-center justify-center rounded-control text-stone-600 hover:bg-stone-100 disabled:opacity-50 lg:right-1 lg:h-8 lg:w-8"
        >
          <CalendarDays aria-hidden="true" className="h-4 w-4" />
        </button>
        <input
          ref={picker}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          value={value}
          min={min}
          max={max}
          disabled={disabled}
          onChange={(e) => {
            setText(isoToVn(e.target.value));
            onChange(e.target.value);
          }}
          className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
        />
      </span>
      {pending && (
        <span role="status" className="mt-0.5 max-w-[18rem] text-xs text-stone-500">
          {text.length === 10 ? 'Ngày không có thật, chưa áp dụng.' : 'Chưa áp dụng, gõ đủ ngày dd/mm/yyyy.'}
        </span>
      )}
      {invalid && !(outOfRange && rangeMessage === null) && (
        <span role="alert" className="mt-0.5 max-w-[18rem] text-xs text-danger-fg">
          {outOfRange ? (rangeMessage ?? 'Ngày nằm ngoài khoảng cho phép.') : text.length === 10 ? 'Ngày không có thật, chưa áp dụng.' : 'Nhập ngày dạng dd/mm/yyyy, ví dụ 03/10/2026.'}
        </span>
      )}
    </span>
  );
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const QUARTER_MINUTES = ['00', '15', '30', '45'];

function splitDateTime(v: string): { date: string; hh: string; mm: string } | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(v);
  return m ? { date: m[1]!, hh: m[2]!, mm: m[3]! } : null;
}

/**
 * Ngày giờ theo kiểu Việt: ô ngày dd/mm/yyyy + giờ 00-23 + phút 00/15/30/45 (ô `datetime-local` gốc hiện mm/dd và 12 giờ AM/PM).
 * Giá trị vào/ra "yyyy-mm-ddTHH:mm" để cha vẫn `new Date(value)` như trước. Giá trị cũ có phút lẻ (20:07) vẫn hiện đúng phút đó.
 * Chọn giờ trước khi có ngày thì giữ giờ chờ, ghép khi ngày đủ.
 */
export function VnDateTimeInput({
  value,
  onChange,
  className,
  ariaLabel,
  disabled,
  onPendingChange,
  onTimeOnlyChange,
}: {
  value: string;
  onChange: (local: string) => void;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
  onPendingChange?: (pending: boolean) => void;
  /** true khi đã chọn giờ khác 00:00 mà chưa có ngày: `value` vẫn rỗng, nên cha nào coi rỗng là "làm ngay" phải khoá nút. */
  onTimeOnlyChange?: (timeOnly: boolean) => void;
}) {
  const parsed = splitDateTime(value);
  const [held, setHeld] = useState(() => (parsed ? { hh: parsed.hh, mm: parsed.mm } : { hh: '00', mm: '00' }));
  // Cha đổi giá trị từ ngoài thì giờ chờ theo: xoá ngày rồi gõ lại vẫn ghép với giờ đang có, không rơi về 00:00.
  const parsedHh = parsed?.hh;
  const parsedMm = parsed?.mm;
  useEffect(() => {
    if (parsedHh === undefined || parsedMm === undefined) return;
    setHeld((h) => (h.hh === parsedHh && h.mm === parsedMm ? h : { hh: parsedHh, mm: parsedMm }));
  }, [parsedHh, parsedMm]);
  const hh = parsed?.hh ?? held.hh;
  const mm = parsed?.mm ?? held.mm;
  const date = parsed?.date ?? '';
  const minutes = QUARTER_MINUTES.includes(mm) ? QUARTER_MINUTES : [...QUARTER_MINUTES, mm].sort();
  const label = (suffix: string) => (ariaLabel ? `${ariaLabel}: ${suffix}` : suffix);
  const setTime = (nh: string, nm: string) => {
    setHeld({ hh: nh, mm: nm });
    if (date) onChange(`${date}T${nh}:${nm}`);
    else onTimeOnlyChange?.(nh !== '00' || nm !== '00');
  };
  return (
    <span className="inline-flex flex-wrap items-start gap-1">
      <VnDateInput
        value={date}
        ariaLabel={label('ngày')}
        className={className}
        disabled={disabled}
        onPendingChange={onPendingChange}
        onChange={(iso) => {
          onTimeOnlyChange?.(false);
          onChange(iso ? `${iso}T${hh}:${mm}` : '');
        }}
      />
      <select aria-label={label('giờ')} value={hh} disabled={disabled} onChange={(e) => setTime(e.target.value, mm)} className={className}>
        {HOURS.map((h) => (
          <option key={h} value={h}>{h}</option>
        ))}
      </select>
      <select aria-label={label('phút')} value={mm} disabled={disabled} onChange={(e) => setTime(hh, e.target.value)} className={className}>
        {minutes.map((m) => (
          <option key={m} value={m}>{m}</option>
        ))}
      </select>
    </span>
  );
}

const MONTH_NAMES = Array.from({ length: 12 }, (_, i) => `Tháng ${i + 1}`);

/** Ô tháng thành hai ô chọn "Tháng / Năm" (ô `type="month"` gốc hiện "October 2026" trên Chrome tiếng Anh). Giá trị "yyyy-mm". */
export function VnMonthInput({
  value,
  onChange,
  className,
  ariaLabel,
  yearsBack = 5,
}: {
  value: string;
  onChange: (ym: string) => void;
  className?: string;
  ariaLabel?: string;
  yearsBack?: number;
}) {
  const [y, m] = /^(\d{4})-(\d{2})$/.test(value) ? value.split('-') : ['', ''];
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: yearsBack + 2 }, (_, i) => thisYear + 1 - i);
  if (y && !years.includes(Number(y))) years.push(Number(y));
  const emit = (ny: string, nm: string) => onChange(ny && nm ? `${ny}-${nm}` : '');
  return (
    <span role="group" aria-label={ariaLabel} className="inline-flex items-center gap-1">
      <select aria-label={ariaLabel ? `${ariaLabel}: tháng` : 'Tháng'} value={m} onChange={(e) => emit(y || String(thisYear), e.target.value)} className={className}>
        <option value="">Tháng</option>
        {MONTH_NAMES.map((n, i) => (
          <option key={n} value={String(i + 1).padStart(2, '0')}>{n}</option>
        ))}
      </select>
      <select aria-label={ariaLabel ? `${ariaLabel}: năm` : 'Năm'} value={y} onChange={(e) => emit(e.target.value, m || '01')} className={className}>
        <option value="">Năm</option>
        {years.sort((a, b) => b - a).map((yy) => (
          <option key={yy} value={String(yy)}>{yy}</option>
        ))}
      </select>
    </span>
  );
}

/** Lối tắt khoảng ngày cho ô lọc: hôm nay, 7 ngày gần nhất (gồm hôm nay), từ đầu tháng tới hôm nay. Tính theo giờ VN như API, không theo múi giờ máy admin. */
export function datePresets(now: Date = new Date()): { key: 'today' | '7d' | 'month'; label: string; from: string; to: string }[] {
  const today = vnDateKey(now);
  return [
    { key: 'today', label: 'Hôm nay', from: today, to: today },
    { key: '7d', label: '7 ngày', from: vnDateKey(new Date(now.getTime() - 6 * 86_400_000)), to: today },
    { key: 'month', label: 'Tháng này', from: `${today.slice(0, 8)}01`, to: today },
  ];
}
