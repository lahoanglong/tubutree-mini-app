// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { startMetaPixel } from './meta-pixel';

type Fbq = { disablePushState?: boolean; allowDuplicatePageViews?: boolean; queue: unknown[][] };

describe('startMetaPixel', () => {
  afterEach(() => {
    delete (window as { fbq?: unknown }).fbq;
    delete (window as { _fbq?: unknown })._fbq;
    document.head.querySelectorAll('script[src*="fbevents"]').forEach((n) => n.remove());
  });

  it('đặt disablePushState và allowDuplicatePageViews TRƯỚC init, để fbevents.js không tự gửi PageView mỗi lần đổi trang', () => {
    expect(startMetaPixel('1689967375869335')).toBe(true);
    const fbq = window.fbq as unknown as Fbq;
    expect(fbq.disablePushState).toBe(true);
    expect(fbq.allowDuplicatePageViews).toBe(true);
    expect(fbq.queue.map((a) => a[0])).toEqual(['set', 'init']);
  });
});
