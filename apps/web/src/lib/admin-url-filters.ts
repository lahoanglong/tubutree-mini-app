import { useEffect } from 'react';

// Ô tìm nhận cả SĐT khách: số lên URL sẽ nằm lại trong log máy chủ và link gửi đi, nên không ghi.
const LOOKS_LIKE_PHONE = /^\+?(?:[\s.-]*\d){9,11}$/;

export function readUrlParam(key: string): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get(key);
}

export function readUrlChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const raw = readUrlParam(key);
  return raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

export const readUrlSearch = (): string => (readUrlParam('q') ?? '').slice(0, 100);

export const urlSearchValue = (search: string): string => (LOOKS_LIKE_PHONE.test(search) ? '' : search);

/** Ghi các tham số của riêng một tab, giữ nguyên `?tab=`. Chuỗi rỗng = bỏ khỏi URL (đang ở mặc định). */
export function useUrlParams(params: Record<string, string>) {
  const entries = JSON.stringify(Object.entries(params));
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    for (const [key, value] of JSON.parse(entries) as [string, string][]) {
      if (value) sp.set(key, value);
      else sp.delete(key);
    }
    const qs = sp.toString();
    const next = qs ? `?${qs}` : '';
    if (next !== window.location.search) window.history.replaceState(null, '', `${window.location.pathname}${next}`);
  }, [entries]);
}
