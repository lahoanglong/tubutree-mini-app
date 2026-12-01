import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('./core-http', () => ({ coreHttp: { post: mocks.post } }));

import { CONTENT_TOUCH_KEY } from '@tubutree/app-core/content/content-touch';
import { resetContentTrackerForTests, trackContent } from './content-tracker';

describe('trackContent (Mini)', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    vi.clearAllMocks();
    mocks.post.mockResolvedValue(undefined);
    resetContentTrackerForTests();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('gửi /content-events nền miniapp và nhớ lần chạm cuối', () => {
    trackContent({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1' });
    expect(mocks.post).toHaveBeenCalledTimes(1);
    const [path, body, opts] = mocks.post.mock.calls[0]!;
    expect(path).toBe('/content-events');
    expect(body).toMatchObject({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1', platform: 'miniapp' });
    expect(body.sessionId).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(opts).toEqual({ anonymous: true });
    expect(JSON.parse(store.get(CONTENT_TOUCH_KEY)!)).toMatchObject({ type: 'VIDEO', id: 'v1' });
  });

  it('xem lại cùng video chỉ gửi một lần nhưng lần chạm vẫn cập nhật; mọi lần trong phiên dùng một mã phiên', () => {
    trackContent({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1' });
    trackContent({ kind: 'VIDEO_VIEW_3S', contentType: 'VIDEO', contentId: 'v1' });
    trackContent({ kind: 'ARTICLE_VIEW', contentType: 'ARTICLE', contentId: 'bai-1' });
    expect(mocks.post).toHaveBeenCalledTimes(2);
    expect(mocks.post.mock.calls[0]![1].sessionId).toBe(mocks.post.mock.calls[1]![1].sessionId);
    expect(JSON.parse(store.get(CONTENT_TOUCH_KEY)!)).toMatchObject({ type: 'ARTICLE', id: 'bai-1' });
  });

  it('mạng hỏng không ném ra ngoài', () => {
    mocks.post.mockRejectedValue(new Error('offline'));
    expect(() => trackContent({ kind: 'PRODUCT_TAP', contentType: 'VIDEO', contentId: 'v1', productId: 'p1' })).not.toThrow();
  });
});
