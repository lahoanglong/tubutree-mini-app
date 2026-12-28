'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/client-api';
import { actionErrorText } from '@/lib/error-text';

export const BASE = '/admin/event-wheel';

const THEMES = [
  ['christmas', 'Giáng Sinh'],
  ['tet-am', 'Tết Nguyên đán'],
  ['womens_day', '8/3, 20/10'],
  ['custom', 'Khác'],
] as const;
/** Mùa cũ đã thôi mời chọn, chỉ hiện ở sự kiện đang lưu nó. */
const OLD_THEMES: Record<string, string> = { tet: 'Tết' };

export interface EventRow {
  id: string;
  slug: string;
  title: string;
  themeKey: string;
  isActive: boolean;
}
export interface MissionRow {
  code: string;
  title: string;
  url: string | null;
  targetCount: number;
  ticketsReward: number;
  maxCompletions: number;
  sortOrder: number;
  isActive: boolean;
}
export interface Stats {
  spins: number;
  players: number;
  gifts: Record<string, number>;
  giftStock?: { variationId: string; label: string; sku: string | null; stock: number; sellable: boolean; held: number; open: number | null; missing: number }[];
  bySource?: { source: string; campaign: string; spins: number; players: number; claims: number; orders: number }[];
}
/** Bảng của một tab: `eventId` do trang chọn, `onSaved` báo các tab khác tải lại. */
export interface PanelProps {
  eventId: string;
  onSaved: () => void;
}

export const nf = (n: number) => new Intl.NumberFormat('vi-VN').format(n);
export const input = 'min-h-[44px] w-full rounded-lg border border-stone-300 bg-white px-3 text-sm';
export const btn = 'min-h-[44px] rounded-lg bg-forest-700 px-4 text-sm font-semibold text-white disabled:opacity-50';
export const btn2 = 'min-h-[44px] rounded-lg border border-stone-300 bg-white px-4 text-sm font-semibold disabled:opacity-50';
export const card = 'rounded-xl border border-stone-200 bg-white p-3';

export const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
export const num = (f: FormData, k: string) => (str(f, k) === '' ? undefined : Number(str(f, k)));
export const iso = (f: FormData, k: string) => (str(f, k) ? new Date(str(f, k)).toISOString() : undefined);

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-xs font-semibold text-stone-600">
      {label}
      <span className="mt-1 block font-normal text-stone-900">{children}</span>
    </label>
  );
}

/** Giá trị không có trong danh sách phải thành một dòng riêng: thiếu dòng, trình duyệt tự chọn dòng đầu và bấm Lưu là đổi sang Giáng Sinh. */
export function ThemeSelect({ value }: { value: string }) {
  return (
    <select name="themeKey" defaultValue={value} className={input}>
      {!THEMES.some(([k]) => k === value) && <option value={value}>{OLD_THEMES[value] ?? value}</option>}
      {THEMES.map(([k, l]) => (
        <option key={k} value={k}>{l}</option>
      ))}
    </select>
  );
}

/** Báo cho trang biết đang có một lượt ghi, để khoá ô chọn sự kiện và mọi tab: hai tab cùng ghi một giải thì số cũ có thể đè số mới. */
export const SavingContext = createContext<(on: boolean) => void>(() => undefined);

/** Mất mạng, hết giờ chờ hay lỗi 5xx: không biết máy chủ đã ghi hay chưa. */
const maybeWritten = (e: unknown) => !(e instanceof ApiError) || e.status >= 500;

/** Một việc ghi mỗi lúc. `work` hỏng thì báo lỗi; ghi xong mà `after` (tải lại) hỏng thì vẫn nói là đã lưu, kẻo người dùng bấm lưu lần hai. */
export function useSave(onSaved: () => void) {
  const setSaving = useContext(SavingContext);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const save = async <T,>(work: () => Promise<T>, after: (out: T) => void | Promise<void>, ok = 'Đã lưu.') => {
    if (busy) return;
    setBusy(true);
    setSaving(true);
    setMessage('');
    try {
      const out = await work();
      onSaved();
      try {
        await after(out);
        setMessage(ok);
      } catch {
        setMessage(`${ok} Chưa tải lại được số mới, hãy tải lại trang.`);
      }
    } catch (e) {
      setMessage(actionErrorText(e));
      if (maybeWritten(e)) onSaved();
    } finally {
      setBusy(false);
      setSaving(false);
    }
  };
  return { busy, message, save };
}

export function SaveMessage({ children }: { children: string }) {
  return (
    <p role="status" aria-live="polite" className={children ? 'rounded-lg bg-stone-100 p-3 text-sm' : 'sr-only'}>
      {children}
    </p>
  );
}
