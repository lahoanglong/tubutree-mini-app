// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, render, type Rendered } from '@/test-utils/dom';

const nav = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.path }));

import { MetaPixel } from './meta-pixel';

const ID = '1689967375869335';
let mounted: Rendered | null = null;
const mount = async () => {
  mounted = render(<MetaPixel id={ID} />);
  await flush(3);
  return mounted.container;
};
const fbScripts = () => Array.from(document.head.querySelectorAll('script')).filter((s) => s.src.includes('connect.facebook.net'));
const queue = () => ((window.fbq as unknown as { queue: unknown[][] } | undefined)?.queue ?? []).map((a) => Array.from(a as ArrayLike<unknown>));

const setNav = (key: 'webdriver' | 'doNotTrack', value: unknown) => Object.defineProperty(navigator, key, { value, configurable: true });

beforeEach(() => {
  setNav('webdriver', false);
  setNav('doNotTrack', null);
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

describe('MetaPixel (R57, gắn âm thầm)', () => {
  it('không vẽ gì, không hỏi đồng ý; tắt tự cấu hình, init đúng ID, PageView, nạp fbevents.js', async () => {
    const c = await mount();
    expect(c.innerHTML).toBe('');
    expect(queue()).toEqual([['set', 'autoConfig', false, ID], ['init', ID], ['track', 'PageView']]);
    expect(window.__tubuMetaOn).toBe(true);
    expect(fbScripts()).toHaveLength(1);
    expect(fbScripts()[0]!.src).toBe('https://connect.facebook.net/en_US/fbevents.js');
  });

  it('không có bước localStorage/banner nào: không ghi khoá đồng ý', async () => {
    await mount();
    expect(window.localStorage.getItem('tubu_meta_consent')).toBeNull();
  });

  it('sự kiện mua sắm xếp hàng trước đó được gửi sau PageView', async () => {
    window.__tubuMetaQ = [['ViewContent', { value: 1 }]];
    await mount();
    expect(queue().slice(-2)).toEqual([['track', 'PageView'], ['track', 'ViewContent', { value: 1 }]]);
  });

  it('trang riêng tư (mã đơn): không gửi PageView', async () => {
    nav.path = '/don/ABC123';
    window.history.replaceState(null, '', '/don/ABC123');
    await mount();
    expect(queue().some((a) => a[0] === 'track')).toBe(false);
  });

  it('địa chỉ có tham số lạ (?ref=): không gửi PageView', async () => {
    window.history.replaceState(null, '', '/san-pham/kem?ref=CTV1');
    await mount();
    expect(queue().some((a) => a[0] === 'track')).toBe(false);
  });

  it('trang giới thiệu riêng tư: pixel không nạp, mọi sự kiện sau đó bị bỏ', async () => {
    Object.defineProperty(document, 'referrer', { value: 'https://example.com/?q=tu-khoa', configurable: true });
    await mount();
    expect(window.fbq).toBeUndefined();
    expect(fbScripts()).toHaveLength(0);
    expect(window.__tubuMetaOn).toBe(false);
  });

  it.each([
    ['trình duyệt tự động', 'webdriver', true],
    ['khách bật Do Not Track', 'doNotTrack', '1'],
  ] as const)('%s: không nạp fbevents.js, sự kiện mua sắm đang xếp hàng bị bỏ', async (_name, key, value) => {
    setNav(key, value);
    window.__tubuMetaQ = [['ViewContent', { value: 1 }]];
    await mount();
    expect(window.fbq).toBeUndefined();
    expect(fbScripts()).toHaveLength(0);
    expect(window.__tubuMetaOn).toBe(false);
    expect(window.__tubuMetaQ).toEqual([]);
  });
});
