import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { resetFoodZoneSlugCache } from './lib/food-zone-redirect';
import { middleware } from './middleware';

const OPEN = { foodZone: { partner: 'CHODELI' }, zoneCards: [{ key: 'food', slug: 'cho-deli' }] };

const visit = (path: string, host = 'tubutree.com') => middleware(new NextRequest(`https://${host}${path}`, { headers: { host } }));

describe('middleware: gian khu Thực phẩm chỉ còn một địa chỉ /thuc-pham', () => {
  let config: unknown;
  beforeEach(() => {
    resetFoodZoneSlugCache();
    config = OPEN;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(config))));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('301 sang /thuc-pham, giữ query', async () => {
    const res = await visit('/s/cho-deli?ref=abc&q=rau');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://tubutree.com/thuc-pham?ref=abc&q=rau');
  });

  it('gian khác, khu tắt hay API lỗi thì trang mở như cũ', async () => {
    expect((await visit('/s/la-vie-est-belle')).status).toBe(200);
    resetFoodZoneSlugCache();
    config = {};
    expect((await visit('/s/cho-deli')).status).toBe(200);
    resetFoodZoneSlugCache();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    expect((await visit('/s/cho-deli')).status).toBe(200);
  });
});
