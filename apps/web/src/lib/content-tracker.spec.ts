// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('./core-http', () => ({ coreHttp: { post: mocks.post } }));

import { CONTENT_TOUCH_KEY } from '@tubutree/app-core/content/content-touch';
import { resetContentTrackerForTests, trackContent } from './content-tracker';

const setNav = (key: 'webdriver' | 'doNotTrack', value: unknown) => Object.defineProperty(navigator, key, { value, configurable: true });

describe('trackContent (web)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.post.mockResolvedValue(undefined);
    resetContentTrackerForTests();
    localStorage.clear();
  });
  afterEach(() => {
    localStorage.clear();
    setNav('webdriver', undefined);
    setNav('doNotTrack', null);
  });

  it.each([
    ['trình duyệt tự động', 'webdriver', true],
    ['khách bật Do Not Track', 'doNotTrack', '1'],
  ] as const)('%s: không gửi lượt nào, nhưng vẫn nhớ lần chạm để đơn đặt sau đó giữ dấu nguồn', (_name, key, value) => {
    setNav(key, value);
    trackContent({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'rua-rau' });
    trackContent({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1' });
    trackContent({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: 'v1', productId: 'p1' });
    expect(mocks.post).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(CONTENT_TOUCH_KEY)!)).toMatchObject({ type: 'VIDEO', id: 'v1' });
  });

  it('gửi /content-events nền web, công khai, và nhớ lần chạm cuối', () => {
    trackContent({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'rua-rau' });
    expect(mocks.post).toHaveBeenCalledTimes(1);
    const [path, body, opts] = mocks.post.mock.calls[0]!;
    expect(path).toBe('/content-events');
    expect(body).toMatchObject({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'rua-rau', platform: 'web' });
    expect(opts).toEqual({ anonymous: true });
    expect(JSON.parse(localStorage.getItem(CONTENT_TOUCH_KEY)!)).toMatchObject({ type: 'ARTICLE', id: 'rua-rau' });
  });

  it('xem lại cùng bài chỉ gửi một lần; chạm video sau ghi đè lần chạm bài', () => {
    trackContent({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'rua-rau' });
    trackContent({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'rua-rau' });
    expect(mocks.post).toHaveBeenCalledTimes(1);
    trackContent({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: 'v1', productId: 'p1' });
    expect(JSON.parse(localStorage.getItem(CONTENT_TOUCH_KEY)!)).toMatchObject({ type: 'VIDEO', id: 'v1' });
  });

  it('mạng hỏng hay trình duyệt chặn bộ nhớ không ném ra ngoài', () => {
    mocks.post.mockRejectedValue(new Error('offline'));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => trackContent({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: 'v1', productId: 'p1' })).not.toThrow();
    vi.restoreAllMocks();
  });
});
