import { afterEach, describe, expect, it, vi } from 'vitest';

// Dùng lib/api thật (không mock): `next build` chạy khi API chưa lên, sitemap không được làm hỏng bản build.
vi.mock('@/lib/route-map', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/route-map')>()),
  publicStaticRoutes: () => ['/'],
}));

import sitemap from './sitemap';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('sitemap lúc build với API không chạm tới được', () => {
  it('NEXT_PHASE=phase-production-build: trả sitemap rút gọn thay vì ném ApiUnavailableError', async () => {
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    const out = await sitemap();
    expect(out.map((e) => e.url)).toEqual(['https://tubutree.com/', 'https://tubutree.com/channels']);
  });

  it('NEXT_PHASE=phase-production-build, API trả 503 cho mọi lời gọi (kể cả /campaigns/public-slugs): build không hỏng', async () => {
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 503 })));
    const out = await sitemap();
    expect(out.map((e) => e.url)).toEqual(['https://tubutree.com/', 'https://tubutree.com/channels']);
  });

  it('NEXT_PHASE=phase-production-build, API trả lời: nộp ngay cả 8 trang /chinh-sach/* đã có nội dung, không đợi revalidate', async () => {
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('/config/legal/')) return new Response(JSON.stringify({ content: '# Chính sách', vars: {} }), { status: 200 });
        if (String(url).includes('/products?')) return new Response(JSON.stringify({ data: [], meta: { page: 1, limit: 100, total: 0 } }), { status: 200 });
        return new Response('[]', { status: 200 });
      }),
    );
    const legal = (await sitemap()).map((e) => e.url).filter((u) => u.includes('/chinh-sach/'));
    expect(legal.sort()).toEqual(
      ['bao-mat', 'dieu-khoan', 'dieu-kien-cung-cap', 'doi-tra', 'gia', 'khieu-nai', 'thanh-toan', 'van-chuyen'].map((slug) => `https://tubutree.com/chinh-sach/${slug}`),
    );
  });

  it('NEXT_PHASE=phase-production-build, một trang chính sách lỗi 503: bỏ riêng trang đó, bảy trang kia vẫn nộp, build không hỏng', async () => {
    vi.stubEnv('NEXT_PHASE', 'phase-production-build');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('/config/legal/doi-tra')) return new Response('{}', { status: 503 });
        if (String(url).includes('/config/legal/')) return new Response(JSON.stringify({ content: '# Chính sách', vars: {} }), { status: 200 });
        if (String(url).includes('/products?')) return new Response(JSON.stringify({ data: [], meta: { page: 1, limit: 100, total: 0 } }), { status: 200 });
        return new Response('[]', { status: 200 });
      }),
    );
    const legal = (await sitemap()).map((e) => e.url).filter((u) => u.includes('/chinh-sach/'));
    expect(legal).toHaveLength(7);
    expect(legal).not.toContain('https://tubutree.com/chinh-sach/doi-tra');
  });

  it.each([['phase-production-build'], ['']])('NEXT_PHASE="%s", khu Hoa bật nhưng API món của khu trả 503: món cửa hàng chính vẫn nộp, không ném', async (phase) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('NEXT_PHASE', phase);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).endsWith('/config/public')) return new Response(JSON.stringify({ flowerZoneEnabled: true }), { status: 200 });
        if (String(url).includes('/legal/')) return new Response(JSON.stringify({ content: null, vars: {} }), { status: 200 });
        if (String(url).includes('storefront=la-vie-est-belle')) return new Response('{}', { status: 503 });
        if (String(url).includes('/products?')) return new Response(JSON.stringify({ data: [{ slug: 'nuoc-giat' }], meta: { page: 1, limit: 100, total: 1 } }), { status: 200 });
        return new Response('[]', { status: 200 });
      }),
    );
    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toContain('https://tubutree.com/hoa-tuoi');
    expect(urls.filter((u) => u.includes('/san-pham/'))).toEqual(['https://tubutree.com/san-pham/nuoc-giat']);
    log.mockRestore();
  });

  it('runtime: API cũ chưa có /campaigns/public-slugs (404) còn mọi danh sách khác rỗng: sitemap vẫn dựng, không có URL chiến dịch', async () => {
    vi.stubEnv('NEXT_PHASE', '');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('/campaigns/public-slugs')) return new Response('{"message":"Chương trình không còn hoặc chưa mở."}', { status: 404 });
        if (String(url).includes('/legal/')) return new Response(JSON.stringify({ content: null, vars: {} }), { status: 200 });
        if (String(url).includes('/products?')) return new Response(JSON.stringify({ data: [], meta: { page: 1, limit: 100, total: 0 } }), { status: 200 });
        return new Response('[]', { status: 200 });
      }),
    );
    const out = await sitemap();
    expect(out.filter((e) => e.url.includes('/chien-dich/'))).toEqual([]);
    expect(out[0]!.url).toBe('https://tubutree.com/');
  });

  it('runtime (không phải build): lỗi API vẫn nổi lên, không nuốt', async () => {
    vi.stubEnv('NEXT_PHASE', '');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(sitemap()).rejects.toThrow();
  });
});
