// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { click, flush, render, type Rendered } from '@/test-utils/dom';

const nav = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));

import { MetaPixel, META_CONSENT_COPY } from './meta-pixel';
import { META_CONSENT_KEY } from '@/lib/meta-pixel';

const ID = '123456789012345';
let mounted: Rendered | null = null;
const mount = async () => {
  mounted = render(<MetaPixel id={ID} />);
  await flush(3);
  return mounted.container;
};
const fbScripts = () => Array.from(document.head.querySelectorAll('script')).filter((s) => s.src.includes('connect.facebook.net'));
const btn = (c: HTMLElement, t: string) => Array.from(c.querySelectorAll('button')).find((b) => b.textContent === t)!;

beforeEach(() => {
  window.localStorage.clear();
  delete window.fbq;
  delete window.__tubuMetaOn;
  delete window.__tubuMetaQ;
  nav.path = '/san-pham/kem';
  window.history.replaceState(null, '', '/san-pham/kem');
  Object.defineProperty(document, 'referrer', { value: '', configurable: true });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  document.head.querySelectorAll('script[src*="facebook"]').forEach((s) => s.remove());
  window.history.replaceState(null, '', '/');
});

describe('MetaPixel (R57)', () => {
  it('chưa chọn: hiện thẻ xin phép, KHÔNG có fbq và KHÔNG nạp fbevents.js', async () => {
    const c = await mount();
    expect(c.querySelector('[data-testid="meta-consent"]')?.textContent).toContain(META_CONSENT_COPY.title);
    expect(window.fbq).toBeUndefined();
    expect(fbScripts()).toHaveLength(0);
  });

  it('bấm Đồng ý: lưu lựa chọn, tắt tự cấu hình, init đúng ID, PageView, nạp fbevents.js; thẻ biến mất', async () => {
    const c = await mount();
    click(btn(c, META_CONSENT_COPY.accept));
    await flush(3);
    expect(window.localStorage.getItem(META_CONSENT_KEY)).toBe('granted');
    expect(c.querySelector('[data-testid="meta-consent"]')).toBeNull();
    const q = (window.fbq as unknown as { queue: unknown[][] }).queue.map((a) => Array.from(a as ArrayLike<unknown>));
    expect(q).toEqual([['set', 'autoConfig', false, ID], ['init', ID], ['track', 'PageView']]);
    expect(window.__tubuMetaOn).toBe(true);
    expect(fbScripts().length).toBe(1);
    expect(fbScripts()[0]!.src).toBe('https://connect.facebook.net/en_US/fbevents.js');
  });

  it('bấm Không, cảm ơn: lưu từ chối, không fbq, không script, bỏ sự kiện đang xếp hàng', async () => {
    window.__tubuMetaQ = [['AddToCart', {}]];
    const c = await mount();
    click(btn(c, META_CONSENT_COPY.decline));
    await flush(3);
    expect(window.localStorage.getItem(META_CONSENT_KEY)).toBe('denied');
    expect(window.fbq).toBeUndefined();
    expect(fbScripts()).toHaveLength(0);
    expect(window.__tubuMetaOn).toBe(false);
    expect(window.__tubuMetaQ).toEqual([]);
  });

  it('đã đồng ý từ trước: không hỏi lại, nạp pixel ngay; sự kiện xếp hàng của trang được gửi sau PageView', async () => {
    window.localStorage.setItem(META_CONSENT_KEY, 'granted');
    window.__tubuMetaQ = [['ViewContent', { value: 1 }]];
    const c = await mount();
    expect(c.querySelector('[data-testid="meta-consent"]')).toBeNull();
    const q = (window.fbq as unknown as { queue: unknown[][] }).queue.map((a) => Array.from(a as ArrayLike<unknown>));
    expect(q.slice(-2)).toEqual([['track', 'PageView'], ['track', 'ViewContent', { value: 1 }]]);
  });

  it('trang riêng tư (mã đơn): đã đồng ý nhưng không gửi PageView', async () => {
    window.localStorage.setItem(META_CONSENT_KEY, 'granted');
    nav.path = '/don/ABC123';
    window.history.replaceState(null, '', '/don/ABC123');
    await mount();
    const q = ((window.fbq as unknown as { queue: unknown[][] } | undefined)?.queue ?? []).map((a) => Array.from(a as ArrayLike<unknown>));
    expect(q.some((a) => a[0] === 'track')).toBe(false);
  });

  it('trang giới thiệu riêng tư: pixel không nạp', async () => {
    Object.defineProperty(document, 'referrer', { value: 'https://example.com/?q=tu-khoa', configurable: true });
    window.localStorage.setItem(META_CONSENT_KEY, 'granted');
    await mount();
    expect(window.fbq).toBeUndefined();
    expect(fbScripts()).toHaveLength(0);
  });

  it('khu quản trị: không hỏi', async () => {
    nav.path = '/admin/don-hang';
    const c = await mount();
    expect(c.querySelector('[data-testid="meta-consent"]')).toBeNull();
  });
});
