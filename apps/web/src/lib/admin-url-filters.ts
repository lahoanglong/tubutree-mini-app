import { useEffect } from 'react';
import { ANY_TUBU_ORDER_CODE_RE } from '@tubutree/shared-types';

// Ô tìm nhận tên, SĐT (cả một phần) và email của khách. URL đi tới máy chủ khi F5, nằm trong link gửi đi và lịch sử trình duyệt,
// nên chỉ mã không phải dữ liệu cá nhân mới được ghi lên URL. Chuỗi khác chỉ nằm trong sessionStorage của tab trình duyệt.
const PANCAKE_NUMBER = /^#\d{1,6}$/;
const TRACKING_CODE = /^(?=.*[A-Za-z])(?=.*\d)[A-Za-z0-9]{8,40}$/;
// Dải số có hình SĐT di động VN (0/84 + đầu 3,5,7,8,9 + 8 số). Một SĐT gõ dính chữ ("sdt0912345678", "0912345678a") lọt TRACKING_CODE; mã vận đơn
// có dải số kiểu này chỉ bị giữ trong tab thay vì lên URL (mất link gửi đồng nghiệp, không mất dữ liệu).
const PHONE_SHAPED = /(?:^|[^0-9])(?:(?:00)?(?:84)?0?[35789]\d{8}|0?2\d{9})(?:[^0-9]|$)/;
// Mã bưu kiện chuẩn UPU S10 (VNPost/EMS: 2 chữ, 9 số, 2 chữ quốc gia): 9 số có thể trùng hình SĐT nhưng không phải SĐT.
const UPU_S10 = /^[A-Z]{2}\d{9}[A-Z]{2}$/;

export function isUrlSafeSearch(q: string): boolean {
  const s = q.trim();
  if (!s) return false;
  if (UPU_S10.test(s.toUpperCase())) return true;
  if (PHONE_SHAPED.test(s)) return false;
  return ANY_TUBU_ORDER_CODE_RE.test(s.toUpperCase()) || PANCAKE_NUMBER.test(s) || TRACKING_CODE.test(s);
}

export const MAX_URL_PAGE = 1000;

const SEARCH_PREFIX = 'tubu-admin-search:';
// Chủ của các chuỗi đã giữ (id tài khoản). Khoá này KHÔNG bắt đầu bằng SEARCH_PREFIX nên không bị quét chung với chuỗi tìm.
const SEARCH_OWNER_KEY = 'tubu-admin-search-owner';
const storageKey = (tab: string) => `${SEARCH_PREFIX}${tab}`;

function removeStoredSearches(storage: Storage) {
  for (const key of Object.keys(storage)) if (key.startsWith(SEARCH_PREFIX)) storage.removeItem(key);
}

/** Đăng xuất: xoá mọi chuỗi tìm đã giữ trong tab (tên, SĐT khách) và chủ của chúng, để người dùng kế tiếp trên máy dùng chung không thấy. */
export function clearAdminSearches() {
  try {
    removeStoredSearches(window.sessionStorage);
    window.sessionStorage.removeItem(SEARCH_OWNER_KEY);
  } catch {
    // Trình duyệt chặn sessionStorage: không có gì để xoá.
  }
}

/**
 * Tài khoản khác với chủ của các chuỗi đã giữ (phiên hết hạn rồi người khác đăng nhập cùng tab, không qua đăng xuất): xoá chuỗi của người trước.
 * Cùng tài khoản (F5 khôi phục phiên) thì giữ để ô tìm còn nguyên. Chuỗi chưa có chủ (từ bản cũ) coi là của người khác.
 */
export function scopeAdminSearchesToUser(userId: string | undefined) {
  if (!userId) return;
  try {
    if (window.sessionStorage.getItem(SEARCH_OWNER_KEY) === userId) return;
    removeStoredSearches(window.sessionStorage);
    window.sessionStorage.setItem(SEARCH_OWNER_KEY, userId);
  } catch {
    // Trình duyệt chặn sessionStorage.
  }
}

/** Chuỗi tìm đã giữ của một tab cho đúng tài khoản `userId` ('' khi chưa biết tài khoản hoặc chủ đã lưu là người khác). */
export function readStoredSearch(tab: string, userId: string | undefined): string {
  return readStored(tab, userId);
}

function readStored(tab: string, userId: string | undefined): string {
  if (!userId) return '';
  try {
    if (window.sessionStorage.getItem(SEARCH_OWNER_KEY) !== userId) return '';
    return window.sessionStorage.getItem(storageKey(tab)) ?? '';
  } catch {
    return '';
  }
}

function writeStored(tab: string, q: string) {
  try {
    if (q) window.sessionStorage.setItem(storageKey(tab), q);
    else window.sessionStorage.removeItem(storageKey(tab));
  } catch {
    // Trình duyệt chặn sessionStorage: ô tìm chỉ mất khi F5.
  }
}

export function readUrlParam(key: string): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get(key);
}

export function readUrlChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const raw = readUrlParam(key);
  return raw !== null && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

export function readUrlPage(): number {
  const n = Number.parseInt(readUrlParam('page') ?? '', 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_URL_PAGE) : 1;
}

/** Ô tìm khi mở lại tab: mã trên URL (link gửi đồng nghiệp) trước, rồi chuỗi đã giữ trong tab trình duyệt này. */
export function readSearchFor(tab: string, userId: string | undefined): string {
  if (typeof window === 'undefined') return '';
  const fromUrl = (readUrlParam('q') ?? '').trim().slice(0, 100);
  return fromUrl || readStored(tab, userId).slice(0, 100);
}

/** Giá trị `q` được phép ghi lên URL ('' nếu không phải mã). Gọi kèm `rememberSearch` để chuỗi còn lại không mất khi F5. */
export const urlSearchValue = (search: string): string => (isUrlSafeSearch(search) ? search.trim() : '');

export function rememberSearch(tab: string, search: string) {
  writeStored(tab, search.trim());
}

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

/** Ô tìm của một tab: mã lên URL, còn lại giữ trong sessionStorage. Dùng thay cho ghi `q` trực tiếp. */
export function useSearchPersistence(tab: string, search: string) {
  useEffect(() => {
    rememberSearch(tab, search);
  }, [tab, search]);
}
