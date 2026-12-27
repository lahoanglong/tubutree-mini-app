import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.mjs';
import { buildCatalogRedirects } from './catalog-redirects.mjs';
import { MINIAPP_PERMANENT_SOURCES } from './miniapp-redirects.mjs';
import { PREVIEW_SOURCES } from './preview-frame-ancestors.mjs';
import { miniappRedirects } from './route-map';
import { CSP_REPORT_GROUP, buildCsp, cspReportUrl } from './csp.mjs';

describe('next.config redirects()', () => {
  it('chuyển hướng danh mục cũ của trang chủ rồi đến danh sách sinh từ route map; chỉ 3 đường trùng URL WooCommerce cũ là 301, còn lại 307', async () => {
    const list = await nextConfig.redirects!();
    const rows = list.slice(0, -8);
    expect(rows).toEqual([...buildCatalogRedirects(), ...miniappRedirects()]);
    expect(rows.filter((r) => 'statusCode' in r).map((r) => r.source).sort()).toEqual([...MINIAPP_PERMANENT_SOURCES].sort());
    for (const r of rows) {
      if ('statusCode' in r) expect(r.statusCode, r.source).toBe(301);
      else expect(r.permanent, r.source).toBe(false);
    }
  });

  it('/cart, /checkout, /refill của WordPress là 301 (không 307, và không 308 của permanent: true) về giỏ, thanh toán, đổi rác', async () => {
    const list = await nextConfig.redirects!();
    expect(list).toContainEqual({ source: '/cart', destination: '/gio-hang', statusCode: 301 });
    expect(list).toContainEqual({ source: '/checkout', destination: '/thanh-toan', statusCode: 301 });
    expect(list).toContainEqual({ source: '/refill', destination: '/doi-rac', statusCode: 301 });
  });

  it('web tự xử lý dấu / cuối trong middleware để URL WordPress đi một chặng 301 thay vì 308 rồi 301', () => {
    expect(nextConfig.skipTrailingSlashRedirect).toBe(true);
  });

  it('đường web đã xoá /cong-dong/xep-hang chuyển vĩnh viễn về /cong-dong', async () => {
    const list = await nextConfig.redirects!();
    expect(list).toContainEqual({ source: '/cong-dong/xep-hang', destination: '/cong-dong', permanent: true });
  });

  it('đường Mini App /feed/leaderboard đi cùng đích với bản chuyển hướng của Mini App', async () => {
    const list = await nextConfig.redirects!();
    expect(list).toContainEqual({ source: '/feed/leaderboard', destination: '/cong-dong', permanent: false });
  });

  it('không luật nào bắt /feed/san-pham.xml (trang feed quảng cáo); link bài viết /feed/<mã> vẫn về Cộng đồng', async () => {
    const mod = 'next/dist/compiled/path-to-regexp';
    const { match } = (await import(/* @vite-ignore */ mod)) as { match: (src: string) => (path: string) => false | { params: Record<string, string> } };
    const hits = async (path: string) => (await nextConfig.redirects!()).filter((r) => !('has' in r && r.has) && match(r.source)(path)).map((r) => r.destination);
    expect(await hits('/feed/san-pham.xml')).toEqual([]);
    expect(await hits('/feed/cmvn81nxl002065jfxr5zndt9')).toEqual(['/cong-dong/:id']);
  });
});

describe('next.config redirects(): link đơn rút gọn /d/<mã> (W322)', () => {
  const find = async () => (await nextConfig.redirects!()).find((r) => r.source.startsWith('/d/'))!;

  it('/d/<mã> chuyển 307 (permanent:false) về /tai-khoan/don-hang/<mã>', async () => {
    const r = await find();
    expect(r).toEqual({ source: '/d/:code([A-Za-z0-9_-]{1,40})', destination: '/tai-khoan/don-hang/:code', permanent: false });
  });

  it('chỉ khớp mã có ký tự an toàn, 1–40 ký tự; mã lạ không khớp (ra 404, không chuyển)', async () => {
    // Cùng bộ so khớp đường dẫn Next dùng cho `source` (mô-đun biên dịch sẵn, không có khai báo kiểu).
    const mod = 'next/dist/compiled/path-to-regexp';
    const { match } = (await import(/* @vite-ignore */ mod)) as { match: (src: string, opts: { decode: (v: string) => string }) => (path: string) => false | { params: Record<string, string> } };
    const m = match((await find()).source, { decode: decodeURIComponent });
    expect(m('/d/ABC123')).toMatchObject({ params: { code: 'ABC123' } });
    expect(m('/d/TB7K4M')).not.toBe(false);
    expect(m('/d/a-b_C9')).not.toBe(false);
    for (const bad of ['/d/', '/d/ten%20la', '/d/a.b', '/d/a%2Fb', '/d/..', '/d/a/b', `/d/${'A'.repeat(41)}`, '/d/<script>']) expect(m(bad), bad).toBe(false);
    expect(m(`/d/${'A'.repeat(40)}`)).not.toBe(false);
  });
});

describe('next.config CSP', () => {
  it('connect-src cho phép tải ảnh thẳng lên Cloudinary (đánh giá, minh chứng)', async () => {
    const rules = await nextConfig.headers!();
    const csp = rules.flatMap((r) => r.headers).find((h) => h.key === 'Content-Security-Policy-Report-Only')!.value;
    const connect = csp.split('; ').find((d) => d.startsWith('connect-src '))!;
    expect(connect.split(' ')).toContain('https://api.cloudinary.com');
  });

  it('connect-src cho phép PUT video thẳng lên kho R2 (admin Cẩm nang, URL ký trước *.r2.cloudflarestorage.com)', async () => {
    const rules = await nextConfig.headers!();
    const csp = rules.flatMap((r) => r.headers).find((h) => h.key === 'Content-Security-Policy-Report-Only')!.value;
    const connect = csp.split('; ').find((d) => d.startsWith('connect-src '))!;
    expect(connect.split(' ')).toContain('https://*.r2.cloudflarestorage.com');
  });

  it('media-src cho video Cloudinary, video sản phẩm Pancake (https) và blob: (xem trước, đo độ dài video trên máy), không rơi về default-src', async () => {
    const rules = await nextConfig.headers!();
    const csp = rules.flatMap((r) => r.headers).find((h) => h.key === 'Content-Security-Policy-Report-Only')!.value;
    const media = csp.split('; ').find((d) => d.startsWith('media-src '));
    expect(media?.split(' ')).toEqual(expect.arrayContaining(["'self'", 'blob:', 'https://res.cloudinary.com', 'https:']));
  });

  it('frame-src chỉ mở cho khung nhúng YouTube không cookie (video trang chi tiết) và khung Turnstile (/dang-nhap), không rơi về default-src', async () => {
    const rules = await nextConfig.headers!();
    const csp = rules.flatMap((r) => r.headers).find((h) => h.key === 'Content-Security-Policy-Report-Only')!.value;
    const frame = csp.split('; ').find((d) => d.startsWith('frame-src '));
    expect(frame).toBe("frame-src 'self' https://www.youtube-nocookie.com https://challenges.cloudflare.com");
    const script = csp.split('; ').find((d) => d.startsWith('script-src '));
    expect(script?.split(' ')).toEqual(expect.arrayContaining(["'self'", 'https://challenges.cloudflare.com']));
  });

  it('Permissions-Policy cho phép geolocation=(self) để tìm điểm thu gom rác gần khách trên Web, khoá camera và microphone', async () => {
    const rules = await nextConfig.headers!();
    const perm = rules.flatMap((r) => r.headers).find((h) => h.key === 'Permissions-Policy')!.value;
    expect(perm).toBe('camera=(), microphone=(), geolocation=(self)');
  });
});

describe('CSP gửi báo cáo vi phạm về API', () => {
  const directive = (policy: string, name: string) => policy.split('; ').find((d) => d.startsWith(`${name} `));

  it('report-uri và Reporting-Endpoints cùng trỏ POST /api/csp-report của API, report-to gọi đúng tên endpoint', () => {
    const { policy, reportingEndpoints } = buildCsp({ apiBaseUrl: 'https://api.tubutree.com/api' });
    expect(directive(policy, 'report-uri')).toBe('report-uri https://api.tubutree.com/api/csp-report');
    expect(directive(policy, 'report-to')).toBe(`report-to ${CSP_REPORT_GROUP}`);
    expect(reportingEndpoints).toBe(`${CSP_REPORT_GROUP}="https://api.tubutree.com/api/csp-report"`);
  });

  it('URL API có dấu / cuối hoặc query thì đường báo cáo vẫn đúng', () => {
    expect(cspReportUrl('https://api.tubutree.com/api/')).toBe('https://api.tubutree.com/api/csp-report');
    expect(cspReportUrl('https://api.tubutree.com/api?x=1')).toBe('https://api.tubutree.com/api/csp-report');
  });

  it('URL API rỗng, tương đối hoặc không phải http(s) thì không có report-uri, report-to và Reporting-Endpoints', () => {
    for (const apiBaseUrl of [undefined, '', '/api', 'javascript:alert(1)']) {
      const { policy, reportingEndpoints } = buildCsp({ apiBaseUrl });
      expect(directive(policy, 'report-uri'), String(apiBaseUrl)).toBeUndefined();
      expect(directive(policy, 'report-to'), String(apiBaseUrl)).toBeUndefined();
      expect(reportingEndpoints, String(apiBaseUrl)).toBe('');
      expect(directive(policy, 'connect-src'), String(apiBaseUrl)).toBe("connect-src 'self' https://api.cloudinary.com https://*.r2.cloudflarestorage.com https://www.facebook.com https://connect.facebook.net");
    }
  });

  it("bản production không cho 'unsafe-eval', bản dev (next dev chạy mã qua eval) thì có", () => {
    const prod = directive(buildCsp({ apiBaseUrl: 'https://api.tubutree.com/api' }).policy, 'script-src')!;
    const dev = directive(buildCsp({ apiBaseUrl: 'https://api.tubutree.com/api', dev: true }).policy, 'script-src')!;
    expect(prod.split(' ')).not.toContain("'unsafe-eval'");
    expect(prod.split(' ')).toEqual(expect.arrayContaining(["'self'", "'unsafe-inline'"]));
    expect(dev.split(' ')).toContain("'unsafe-eval'");
  });

  it('next.config gắn header Reporting-Endpoints khớp report-uri của chính sách đang dùng', async () => {
    const headers = (await nextConfig.headers!()).flatMap((r) => r.headers);
    const policy = headers.find((h) => h.key === 'Content-Security-Policy-Report-Only')!.value;
    const endpoints = headers.find((h) => h.key === 'Reporting-Endpoints')?.value;
    const reportUri = directive(policy, 'report-uri')!.slice('report-uri '.length);
    expect(reportUri).toMatch(/\/csp-report$/);
    expect(endpoints).toBe(`${CSP_REPORT_GROUP}="${reportUri}"`);
    expect(directive(policy, 'report-to')).toBe(`report-to ${CSP_REPORT_GROUP}`);
  });
});

describe('next.config htmlLimitedBots', () => {
  const re = nextConfig.htmlLimitedBots as RegExp;

  it('Googlebot desktop và điện thoại nhận metadata trong <head> (không theo luồng)', () => {
    expect(re.test('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBe(true);
    expect(re.test('Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/131.0.6778.139 Safari/537.36')).toBe(true);
    expect(re.test('Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.139 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBe(true);
  });

  it('Chrome desktop thường không bị coi là bot', () => {
    expect(re.test('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')).toBe(false);
  });
});

describe('next.config cacheHandler', () => {
  it('dùng isr-cache-handler.mjs (đường dẫn tuyệt đối, file có thật)', async () => {
    const { existsSync } = await import('node:fs');
    const { isAbsolute } = await import('node:path');
    expect(nextConfig.cacheHandler).toMatch(/isr-cache-handler\.mjs$/);
    expect(isAbsolute(nextConfig.cacheHandler!)).toBe(true);
    expect(existsSync(nextConfig.cacheHandler!)).toBe(true);
  });
});

describe('next.config: trình duyệt không dùng lại trang dựng sẵn của bản cũ sau khi lên bản', () => {
  // Đúng hàm Next dùng để viết Cache-Control cho trang ISR và RSC của nó, với cấu hình đã nạp đủ mặc định như lúc `next build` và `next start`.
  async function headerFor(revalidate: number): Promise<string> {
    const names = ['next/dist/server/lib/cache-control.js', 'next/dist/server/config.js', 'next/dist/shared/lib/constants.js'];
    const [cacheControl, config, constants] = await Promise.all(names.map((mod) => import(/* @vite-ignore */ mod)));
    const load = config.default.default ?? config.default;
    const loaded = await load(constants.PHASE_PRODUCTION_SERVER, process.cwd(), { customConfig: nextConfig, silent: true });
    return cacheControl.getCacheControlHeader({ revalidate, expire: loaded.expireTime });
  }

  it.each([60, 300, 3600])('trang revalidate = %i: không có stale-while-revalidate, vẫn giữ s-maxage', async (revalidate) => {
    expect(await headerFor(revalidate)).toBe(`s-maxage=${revalidate}`);
  });

  it('headers() chỉ đặt Cache-Control cho trang xem trước: đặt rộng hơn thì /_next/static mất immutable và trang riêng tư mất no-store', async () => {
    const withCache = (await nextConfig.headers!()).filter((r) => r.headers.some((h) => h.key.toLowerCase() === 'cache-control'));
    expect(withCache.map((r) => r.source)).toEqual(PREVIEW_SOURCES);
  });
});

describe('màn đã bỏ: link cũ', () => {
  it('đi tới màn thay thế bằng 307 (Next giữ nguyên query)', async () => {
    const list = await nextConfig.redirects!();
    expect(list).toContainEqual({ source: '/chon-do-sach', destination: '/vuon-xanh/chon-chuan-xanh', permanent: false });
    expect(list).toContainEqual({ source: '/eco-quiz', destination: '/vuon-xanh/chon-chuan-xanh', permanent: false });
    expect(list).toContainEqual({ source: '/admin/theo-doi-1212', destination: '/admin?tab=reports', permanent: false });
  });
});
