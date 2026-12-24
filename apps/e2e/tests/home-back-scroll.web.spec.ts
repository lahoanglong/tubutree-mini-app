import { test, expect } from './support/mock-api';
import { expectSettledAt, setupBackScrollEnv, slowNetwork, type BackScrollEnv } from './support/back-scroll';
import { mockMergedHome } from './support/home-merged';

const USER = {
  id: 'u-back', fullName: 'Nguyễn Văn An', referralCode: 'AN123', phone: '0912345678', role: 'CUSTOMER',
  pointsBalance: 60, pointsConvertedBalance: 0, walletBalance: 0,
};
const card = (n: number, slug = `bs-sp-${n}`) => ({
  id: `bs-${n}`, slug, brand: 'Tubu', name: `Món cuộn ${n}`, thumbnail: null, basePrice: 100_000 + n, salePrice: null, isFeatured: false, inStock: true,
});

/**
 * Web 375: cuộn sâu xuống lưới Gợi ý, chạm một món sang trang sản phẩm rồi Back: món đó phải về đúng chỗ cũ TRÊN MÀN HÌNH (hook useWindowScrollRestore).
 * Không so `scrollY`: cú chạm làm khối phía trên lưới đổi chiều cao (dải "Đã xem gần đây"), nên cùng một `scrollY` là chỗ khác của trang. Bản cũ của ca
 * này so `scrollY` nên đạt cả khi nội dung lệch 292px.
 */
test.describe('Web khách: Trang chủ — Back giữ vị trí cuộn', () => {
  // 'cứng': món giả không có ở API nên PDP nạp cứng, Back nạp lại tài liệu (back_forward, không popstate).
  // 'mềm': món là sản phẩm thật của DB e2e nên PDP chuyển trang mềm của Next, Back là popstate trong cùng tài liệu.
  const CASES: { mode: 'cứng' | 'mềm'; name: string; env: BackScrollEnv; header?: boolean }[] = [
    { mode: 'cứng', name: 'máy thường', env: {} },
    { mode: 'mềm', name: 'máy thường', env: {} },
    // Khung chờ của lưới Gợi ý cao hơn lưới thật 240px: dữ liệu về muộn thì trang co lại và trình duyệt tự kéo vị trí cuộn theo.
    { mode: 'cứng', name: 'API và ảnh chậm', env: { slowNet: true } },
    { mode: 'mềm', name: 'API và ảnh chậm', env: { slowNet: true } },
    { mode: 'cứng', name: 'không giữ neo, API và ảnh chậm', env: { noAnchor: true, slowNet: true } },
    { mode: 'mềm', name: 'không giữ neo, API và ảnh chậm', env: { noAnchor: true, slowNet: true } },
    // Khối đầu trang dính nên luôn ở một chỗ trên màn hình: phải về theo số px, không theo khối.
    { mode: 'mềm', name: 'máy thường', env: {}, header: true },
  ];
  for (const { mode, name, env, header } of CASES) {
  test(`cuộn sâu, ${header ? 'bấm giỏ ở thanh dính đầu trang' : 'vào trang sản phẩm'} (chuyển ${mode}), Back: ${header ? 'vẫn ở chỗ đang xem' : 'món về đúng chỗ'} trong 2px (${name})`, async ({ page, api, browserName, request }) => {
    // Chế độ mềm: chỉ dùng đúng số sản phẩm thật có trong DB (mỗi món một slug, không trùng để lưới không bỏ món).
    let realSlugs: string[] = [];
    if (mode === 'mềm') {
      const res = await request.get(`http://localhost:${process.env.E2E_API_PORT}/api/products?limit=40`);
      expect(res.ok(), 'API e2e trả danh sách sản phẩm').toBe(true);
      realSlugs = (((await res.json()) as { data?: { slug: string }[] }).data ?? []).map((x) => x.slug);
      expect(realSlugs.length, 'DB e2e (seed) có đủ sản phẩm thật').toBeGreaterThanOrEqual(30);
      api.allowUnmocked('GET /products/:slug', 'GET /products/:slug/reviews', 'GET /products/:slug/reviews/can-review', 'GET /products/for-you', 'GET /affiliate/me');
    }
    if (browserName === 'chromium') {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 5 });
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await setupBackScrollEnv(page, env);
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: spec chạy tiếp, chỉ không có phiên khôi phục
      }
    });
    api.post('/auth/refresh', () => ({ accessToken: 'e2e-token', user: USER }));
    api.get('/me/notifications/unread-count', { count: 0 });
    api.get('/me/subscriptions', []);
    api.get('/me/wishlist/ids', []);
    api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 350000, itemCount: 0 });
    mockMergedHome(api);
    api.get('/products', ({ call }) => {
      const n = Number(call.query.get('page') ?? '1');
      const limit = Number(call.query.get('limit') ?? '20');
      return { data: Array.from({ length: limit }, (_, i) => card((n - 1) * limit + i + 1, mode === 'mềm' ? realSlugs[(n - 1) * limit + i] : undefined)), meta: { page: n, limit, total: mode === 'mềm' ? Math.min(realSlugs.length, 40) : 100 }, filtersIgnored: false };
    });
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Gợi ý cho bạn' })).toBeVisible({ timeout: 20_000 });

    // Cuộn từng bước để lưới nạp thêm trang (cuộn vô tận), tới độ sâu đủ lớn hoặc hết trang.
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, 700);
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(800);
    const beforeY = await page.evaluate(() => Math.round(window.scrollY));
    expect(beforeY).toBeGreaterThan(1500);

    if (header) {
      await page.locator('[data-home-block="search"] a[href="/gio-hang"]').evaluate((a) => (a as HTMLElement).click());
      await page.waitForURL(/\/gio-hang/, { timeout: 15_000 });
      await page.goBack();
      await page.waitForURL((u) => u.pathname === '/', { timeout: 15_000 });
      await expectSettledAt(() => page.evaluate(() => window.scrollY), beforeY, 2, 12_000);
      return;
    }

    await page.evaluate(() => ((window as unknown as { __doc?: number }).__doc = 1));
    // Món gần giữa màn nhất trong lưới Gợi ý (dải "Đã xem gần đây" có thể mang cùng một link nên phải tìm trong đúng khối).
    const picked = await page.evaluate(() => {
      const mid = window.innerHeight / 2;
      const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-home-block="suggest"] [data-testid="home-suggest"] a[href^="/san-pham/"]'));
      const best = links.map((a) => ({ a, d: Math.abs(a.getBoundingClientRect().top - mid) })).sort((x, y) => x.d - y.d)[0];
      if (!best) throw new Error('không có link sản phẩm');
      const top = best.a.getBoundingClientRect().top;
      best.a.click();
      return { href: best.a.getAttribute('href')!, top };
    });
    await page.waitForURL(/\/san-pham\//, { timeout: 15_000 });
    const sameDoc = await page.evaluate(() => (window as unknown as { __doc?: number }).__doc === 1);
    expect(sameDoc, `PDP phải là chuyển ${mode}`).toBe(mode === 'mềm');
    // Trang sản phẩm phải ghi xong "Đã xem gần đây" trước khi Back, không thì dải không mọc và ca không kiểm được gì (món giả không có trang nên không ghi).
    if (mode === 'mềm') await expect.poll(() => page.evaluate(() => localStorage.getItem('tubu_recently_viewed'))).toContain(picked.href.split('/').pop()!);
    if (env.slowNet) await slowNetwork(page);
    await page.goBack();
    await page.waitForURL((u) => u.pathname === '/', { timeout: 15_000 });
    const tileTop = () =>
      page.evaluate((href) => {
        const a = document.querySelector<HTMLAnchorElement>(`[data-home-block="suggest"] [data-testid="home-suggest"] a[href="${href}"]`);
        return a ? a.getBoundingClientRect().top : null;
      }, picked.href);
    await expectSettledAt(tileTop, picked.top, 2, 12_000).catch(async (e: unknown) => {
      console.log(`BACK-SCROLL trước y=${beforeY} món=${picked.top}; sau y=${await page.evaluate(() => Math.round(window.scrollY))} món=${await tileTop()}`);
      throw e;
    });
  });
  }
});
