// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** TB-05: app.* → 301 tubutree.com khi LEGACY_APP_HOST_REDIRECT bật. Cờ tắt: spec cũ (middleware.spec.ts) giữ nguyên, noindex và không chuyển hướng. */

async function load() {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://tubutree.com');
  const { respond: middleware } = await import('./middleware');
  return (host: string, path = '/', cookie?: string) =>
    middleware(new NextRequest(`https://${host}${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } }));
}

beforeEach(() => vi.unstubAllEnvs());
afterEach(() => vi.unstubAllEnvs());

describe('middleware: callback đăng nhập ở lại app.* khi cờ bật', () => {
  it.each(['/dang-nhap/callback?code=1&state=s', '/dang-nhap/google?code=1'])('%s không bị 301', async (path) => {
    vi.stubEnv('LEGACY_APP_HOST_REDIRECT', '1');
    const visit = await load();
    vi.stubEnv('LEGACY_APP_HOST_REDIRECT', '1');
    expect(visit('app.tubutree.com', path).status).not.toBe(301);
  });
});

describe('middleware: cờ LEGACY_APP_HOST_REDIRECT bật', () => {
  const cases: [string, string, string][] = [
    ['link sản phẩm kèm hoa hồng và utm', '/san-pham/x?ref=A&utm_source=zalo', 'https://tubutree.com/san-pham/x?ref=A&utm_source=zalo'],
    ['link WordPress cũ kèm hoa hồng', '/product/x?ref=A', 'https://tubutree.com/product/x?ref=A'],
    ['thẻ QR', '/quet-ma?card=c1&n=001', 'https://tubutree.com/quet-ma?card=c1&n=001'],
    ['trang chủ', '/', 'https://tubutree.com/'],
    ['robots.txt', '/robots.txt', 'https://tubutree.com/robots.txt'],
    ['gian hàng CTV theo đường dẫn', '/s/an?ref=B', 'https://tubutree.com/s/an?ref=B'],
    ['đường dẫn có dấu / cuối', '/san-pham/x/?ref=A', 'https://tubutree.com/san-pham/x/?ref=A'],
  ];

  it.each(cases)('%s: 301 một chặng, giữ nguyên đường dẫn và query, cache ngắn, noindex', async (_l, path, expected) => {
    vi.stubEnv('LEGACY_APP_HOST_REDIRECT', '1');
    const visit = await load();
    vi.stubEnv('LEGACY_APP_HOST_REDIRECT', '1');
    const res = visit('app.tubutree.com', path);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(expected);
    expect(res.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('/opengraph-image.png không bị chuyển hướng (vẫn noindex như cũ)', async () => {
    const visit = await load();
    vi.stubEnv('LEGACY_APP_HOST_REDIRECT', 'true');
    for (const path of ['/opengraph-image.png', '/opengraph-image']) {
      const res = visit('app.tubutree.com', path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('location'), path).toBeNull();
      expect(res.headers.get('x-robots-tag'), path).toBe('noindex, nofollow');
    }
  });

  it('host gốc, www, gian hàng CTV và host lạ không đổi: không 301, không noindex', async () => {
    const visit = await load();
    vi.stubEnv('LEGACY_APP_HOST_REDIRECT', '1');
    for (const host of ['tubutree.com', 'www.tubutree.com', 'ctv-an.tubutree.com', 'app.example.com', 'app.tubutree.com.evil.test']) {
      const res = visit(host, '/san-pham/serum-a?ref=A');
      expect(res.status, host).not.toBe(301);
      expect(res.headers.get('x-robots-tag'), host).toBeNull();
    }
    expect(visit('ctv-an.tubutree.com').headers.get('x-middleware-rewrite')).toBe('https://ctv-an.tubutree.com/s/ctv-an');
  });

  it('cờ đọc ở MỖI request (biến lúc chạy): đổi giá trị giữa hai request đổi kết quả ngay, không cần nạp lại module', async () => {
    const visit = await load();
    vi.stubEnv('LEGACY_APP_HOST_REDIRECT', '1');
    expect(visit('app.tubutree.com', '/san-pham/x').status).toBe(301);
    vi.stubEnv('LEGACY_APP_HOST_REDIRECT', '');
    const off = visit('app.tubutree.com', '/san-pham/x');
    expect(off.status).toBe(200);
    expect(off.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('cờ tắt hoặc giá trị lạ: giữ hành vi cũ (noindex, không 301), kể cả khi SITE_URL đúng', async () => {
    const visit = await load();
    for (const v of ['', '0', 'false', 'off', 'nope']) {
      vi.stubEnv('LEGACY_APP_HOST_REDIRECT', v);
      const res = visit('app.tubutree.com', '/san-pham/serum-a?ref=A');
      expect(res.status, v).toBe(200);
      expect(res.headers.get('location'), v).toBeNull();
      expect(res.headers.get('x-robots-tag'), v).toBe('noindex, nofollow');
    }
  });

  it('SITE_URL còn là app.* (build sai): không 301, tránh vòng lặp', async () => {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://app.tubutree.com');
    const { respond: middleware } = await import('./middleware');
    vi.stubEnv('LEGACY_APP_HOST_REDIRECT', '1');
    const res = middleware(new NextRequest('https://app.tubutree.com/san-pham/x?ref=A', { headers: { host: 'app.tubutree.com' } }));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });
});
