// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.tubutree.com/" }
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PENDING_REF_TTL_DAYS, clearPendingRef, getStorefrontContext, readPendingRefs, rememberEntryLink } from './storefront-context';

const COOKIE = 'tubu_web_ref_pending';
const KEY = 'tubu_web_ref_pending';
const DAY = 24 * 60 * 60 * 1000;

/** Xóa cookie cùng Domain để mỗi ca bắt đầu sạch (jsdom giữ cookie giữa các ca). */
function wipeCookie() {
  document.cookie = `${COOKIE}=; Max-Age=0; Domain=.tubutree.com; Path=/`;
}
const hasCookieWith = (code: string) => decodeURIComponent(document.cookie).includes(code);
const hasCookie = () => document.cookie.split('; ').some((c) => c.startsWith(`${COOKIE}=`));

describe('bản chờ ref qua cookie dùng chung tên miền gốc (W324)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    wipeCookie();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('cờ TẮT (mặc định): không ghi cookie, localStorage trống thì không có gì (như trước)', () => {
    rememberEntryLink(null, 'ctva');
    expect(hasCookie()).toBe(false);
    localStorage.clear();
    expect(readPendingRefs()).toEqual([]);
  });

  it('cờ BẬT: ghi cookie Domain=.tubutree.com, Path=/, SameSite=Lax, Secure, Max-Age 7 ngày', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    const setter = vi.spyOn(document, 'cookie', 'set');
    rememberEntryLink(null, 'ctva');
    const written = String(setter.mock.calls.at(-1)?.[0]);
    expect(written).toContain(`${COOKIE}=`);
    expect(written).toContain('Domain=.tubutree.com');
    expect(written).toContain('Path=/');
    expect(written).toContain('SameSite=Lax');
    expect(written).toContain('Secure');
    expect(written).toContain(`Max-Age=${PENDING_REF_TTL_DAYS * 24 * 60 * 60}`);
    expect(hasCookie()).toBe(true);
  });

  it('đổi host (localStorage trống) → đọc lại ref chờ từ cookie, và nạp lại vào localStorage', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    rememberEntryLink('an-shop', 'ctva');
    localStorage.clear(); // origin mới: localStorage và sessionStorage rỗng, cookie còn
    sessionStorage.clear();
    const got = readPendingRefs();
    expect(got).toMatchObject([{ referralCode: 'CTVA', slug: 'an-shop', kind: 'CTV' }]);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toHaveLength(1);
  });

  it('vào gian hàng CTV B (có nguồn rõ ràng) ở origin mới: ref chờ của A trong cookie KHÔNG được nạp, chỉ còn B', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    rememberEntryLink('a-shop', 'ctva');
    localStorage.clear();
    sessionStorage.clear();
    rememberEntryLink('b-shop', 'ctvb');
    expect(readPendingRefs().map((p) => p.referralCode)).toEqual(['CTVB']);
    expect(getStorefrontContext()).toMatchObject({ slug: 'b-shop', referralCode: 'CTVB' });
    localStorage.clear();
    expect(hasCookieWith('CTVA')).toBe(false);
  });

  it('đường dẫn /s/<slug> hoặc địa chỉ có ?ref= / ?s= là nguồn rõ ràng: không nạp cookie', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    rememberEntryLink(null, 'ctva');
    for (const url of ['/s/b-shop', '/?ref=ctvb', '/?s=b-shop']) {
      localStorage.clear();
      sessionStorage.clear();
      window.history.pushState({}, '', url);
      expect(readPendingRefs(), url).toEqual([]);
      // cookie còn nguyên: bỏ nguồn rõ ràng (về trang thường) thì đọc lại được
      window.history.pushState({}, '', '/');
      rememberEntryLink(null, 'ctva');
    }
    localStorage.clear();
    sessionStorage.clear();
    expect(readPendingRefs().map((p) => p.referralCode)).toEqual(['CTVA']);
  });

  it('ngữ cảnh tab đã có gian hàng/mã (sessionStorage) thì cũng không nạp cookie', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    rememberEntryLink(null, 'ctva');
    localStorage.clear();
    sessionStorage.setItem('tubu_web_storefront', JSON.stringify({ slug: 'b-shop', referralCode: 'CTVB', kind: 'CTV' }));
    expect(readPendingRefs()).toEqual([]);
  });

  it('localStorage đã có dữ liệu → thắng, cookie (dù khác) không được đọc', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    rememberEntryLink(null, 'tai-cho');
    const other = [{ referralCode: 'KHAC', slug: null, kind: null, savedAt: Date.now() }];
    document.cookie = `${COOKIE}=${encodeURIComponent(JSON.stringify(other))}; Domain=.tubutree.com; Path=/`;
    expect(readPendingRefs().map((p) => p.referralCode)).toEqual(['TAI-CHO']);
  });

  it('cờ TẮT: cookie có sẵn (do bản khác ghi) cũng không được đọc', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    rememberEntryLink(null, 'ctva');
    localStorage.clear();
    sessionStorage.clear();
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '');
    expect(readPendingRefs()).toEqual([]);
  });

  it('mục quá hạn 7 ngày nằm trong cookie còn sống (Max-Age đã làm mới) bị lọc theo savedAt', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    const list = [
      { referralCode: 'CUQUA', slug: null, kind: null, savedAt: Date.now() - (PENDING_REF_TTL_DAYS * DAY + 1000) },
      { referralCode: 'MOI', slug: null, kind: null, savedAt: Date.now() - DAY },
    ];
    document.cookie = `${COOKIE}=${encodeURIComponent(JSON.stringify(list))}; Domain=.tubutree.com; Path=/`;
    expect(hasCookie()).toBe(true);
    expect(readPendingRefs().map((p) => p.referralCode)).toEqual(['MOI']);
  });

  it('cookie bị gieo từ host anh em: savedAt tương lai, mã sai khuôn bị bỏ khi nạp', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    const list = [
      { referralCode: 'X', slug: null, kind: null, savedAt: 9e15 },
      { referralCode: '<script>', slug: null, kind: null, savedAt: Date.now() },
      { referralCode: 'A'.repeat(65), slug: null, kind: null, savedAt: Date.now() },
      { referralCode: 'TOT', slug: 'tot-shop', kind: 'CTV', savedAt: Date.now() },
    ];
    document.cookie = `${COOKIE}=${encodeURIComponent(JSON.stringify(list))}; Domain=.tubutree.com; Path=/`;
    expect(readPendingRefs().map((p) => p.referralCode)).toEqual(['TOT']);
  });

  it('cookie hỏng (không phải JSON/mảng) → rỗng, không ném lỗi', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    document.cookie = `${COOKIE}=%7Bhong; Domain=.tubutree.com; Path=/`;
    expect(readPendingRefs()).toEqual([]);
    document.cookie = `${COOKIE}=${encodeURIComponent('{"a":1}')}; Domain=.tubutree.com; Path=/`;
    expect(readPendingRefs()).toEqual([]);
  });

  it('clearPendingRef xóa cả cookie', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    rememberEntryLink(null, 'ctva');
    expect(hasCookie()).toBe(true);
    clearPendingRef();
    expect(hasCookie()).toBe(false);
    expect(readPendingRefs()).toEqual([]);
  });

  it('giữ tối đa 3 mục, cookie đủ nhỏ (< 1 KB) với mã/slug dài tối đa', () => {
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    const long = 'A'.repeat(64);
    for (const c of ['x1', 'x2', long, 'x4']) rememberEntryLink(long.toLowerCase().slice(0, 60) + c.slice(0, 2), c);
    const raw = document.cookie.split('; ').find((c) => c.startsWith(`${COOKIE}=`))!;
    expect(raw.length).toBeLessThan(1500);
    localStorage.clear();
    expect(readPendingRefs().length).toBeLessThanOrEqual(3);
  });
});
