// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://b-shop.tubutree.com/" }
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readPendingRefs } from './storefront-context';

const COOKIE = 'tubu_web_ref_pending';

describe('gian hàng CTV *.tubutree.com đọc cookie dùng chung (W324)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    vi.stubEnv('NEXT_PUBLIC_REF_CROSS_HOST_COOKIE', '1');
    const a = [{ referralCode: 'CTVA', slug: 'a-shop', kind: 'CTV', savedAt: Date.now() }];
    document.cookie = `${COOKIE}=${encodeURIComponent(JSON.stringify(a))}; Domain=.tubutree.com; Path=/`;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    document.cookie = `${COOKIE}=; Max-Age=0; Domain=.tubutree.com; Path=/`;
  });

  it('khách ở gian hàng CTV B: ref chờ của A trong cookie không được nạp (A không thể được ghi công đơn ở gian hàng B)', () => {
    expect(readPendingRefs()).toEqual([]);
    expect(localStorage.getItem(COOKIE)).toBeNull();
  });
});
