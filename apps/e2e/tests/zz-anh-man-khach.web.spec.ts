import { mkdirSync, writeFileSync } from 'fs';
import { expect, reply, test } from './support/mock-api';
import { seedTourPublicData } from './support/tour-db';
import { solidPng } from './support/noise-png';
import { tourEntries } from './support/tour';
import { mockTourWorld, ORDER_SHIPPING, tourCart, tourUser } from './support/tour-world';

/** Nhánh nháp chỉ để chụp màn khách trên bản build, không gộp vào chuyến nào. */
const OUT = 'anh-man-khach';
const SIZES = [{ w: 390, h: 844 }, { w: 1440, h: 900 }];
const MODES = ['du', 'trong', 'loi', 'cho', 'khach'] as const;
const EXTRA = ['/don', '/kiem-tra-giao-hang', '/dang-nhap', '/ho-tro/chat', '/hop-dinh-ky', '/tai-khoan/ho-chieu-xanh', `/tai-khoan/don-hang/${ORDER_SHIPPING}`];
const tour = tourEntries().filter((e) => (e.role === 'CUSTOMER' || e.web === '/ctv' || e.web === '/dai-ly') && !e.web.startsWith('/chu-thuong-hieu'));
const PAGES = [...new Set([...tour.map((e) => e.web), ...EXTRA])];
const PNG = solidPng(150, 60, [47, 107, 79]);

test.beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  await seedTourPublicData();
});

for (const { w, h } of SIZES) {
  test.describe(`${w}`, () => {
    test.use({ viewport: { width: w, height: h }, contextOptions: { reducedMotion: 'reduce' } });

    for (const mode of MODES) {
      for (const path of PAGES) {
        test(`anh ${w} ${mode} ${path}`, async ({ page, api }) => {
          const entry = tour.find((e) => e.web === path);
          const crash: string[] = [];
          page.on('pageerror', (e) => crash.push(String(e).slice(0, 200)));
          if (mode !== 'khach') await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
          mockTourWorld(api, tourUser(entry?.role ?? 'CUSTOMER'));
          entry?.setup?.(api);
          if (mode === 'khach') api.post('/auth/refresh', reply(401, { statusCode: 401, message: 'Unauthorized' }));
          if (mode === 'trong') {
            for (const p of ['/me/addresses', '/me/coupons', '/me/notifications', '/me/wishlist', '/me/subscriptions']) api.get(p, []);
            api.get('/cart', { ...tourCart(), items: [], subtotal: 0 });
            for (const p of ['/orders', '/me/wallet/transactions', '/products']) api.get(p, { data: [], meta: { page: 1, limit: 20, total: 0 } });
            api.get('/orders/home-todo', { pending: null, shipping: null, processing: null });
          }
          const isData = (u: URL) => u.port === String(process.env.E2E_API_PORT) && u.pathname.startsWith('/api/') && !/^\/api\/(auth|config|me$)/.test(u.pathname);
          if (mode === 'loi') {
            await page.route(isData, (r) =>
              r.request().method() === 'OPTIONS'
                ? r.fallback()
                : r.fulfill({ status: 500, headers: { 'access-control-allow-origin': new URL(page.url()).origin, 'access-control-allow-credentials': 'true' }, json: { statusCode: 500, message: 'Lỗi máy chủ' } }),
            );
          }
          if (mode === 'cho') await page.route(isData, () => undefined);
          await page.route((u) => u.pathname === '/api/img' || u.pathname.startsWith('/api/public-image/'), (r) => r.fulfill({ contentType: 'image/png', body: PNG }));
          const res = await page.goto(path, { waitUntil: 'domcontentloaded' });
          if (mode !== 'cho') await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
          await page.waitForTimeout(mode === 'loi' ? 3500 : 1200);
          const m = await page.evaluate(() => {
            const vis = (e: Element) => {
              const r = e.getBoundingClientRect();
              const s = getComputedStyle(e);
              return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && !e.closest('[aria-hidden="true"],[inert],.sr-only');
            };
            const text = document.body.innerText.replace(/\s+/g, ' ');
            return {
              over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              noName: [...document.querySelectorAll('button,a[href]')].filter((e) => vis(e) && !(e.getAttribute('aria-label') || e.textContent || '').trim() && !e.querySelector('img[alt]:not([alt=""])') && !e.getAttribute('aria-labelledby')).length,
              odd: (text.match(/undefined|NaN|\[object|Invalid Date/g) ?? []).slice(0, 3),
              len: text.length,
              head: text.slice(0, 220),
            };
          });
          const key = `${path.replace(/^\/|\?.*$/g, '').replace(/[^a-zA-Z0-9]+/g, '-') || 'trang-chu'}${path.includes('?') ? '-tab' : ''}`;
          await page.screenshot({ path: `${OUT}/${key}-${mode}@${w}.jpg`, type: 'jpeg', quality: 60, animations: 'disabled' });
          writeFileSync(`${OUT}/${key}-${mode}@${w}.json`, JSON.stringify({ path, mode, w, status: res?.status(), url: new URL(page.url()).pathname, crash, ...m }));
        });
      }
    }

    for (const path of ['/khoi-phuc/abc', '/khoi-phuc/abc.php', '/danh-muc/khong!co']) {
      test(`404 không lỗi React ${w} ${path}`, async ({ page, api }) => {
        const crash: string[] = [];
        page.on('pageerror', (e) => crash.push(String(e).slice(0, 200)));
        mockTourWorld(api, tourUser('CUSTOMER'));
        const res = await page.goto(path);
        await page.waitForTimeout(1500);
        expect(res?.status()).toBe(404);
        expect(crash).toEqual([]);
      });
    }

    test(`Trang chủ khách cũ vẫn có thanh đáy, không lỗi React ${w}`, async ({ page, api, context }) => {
      const crash: string[] = [];
      page.on('pageerror', (e) => crash.push(String(e).slice(0, 200)));
      await context.addCookies([{ name: 'tubu_web_session', value: '1', domain: 'localhost', path: '/' }]);
      await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
      mockTourWorld(api, tourUser('CUSTOMER'));
      await page.goto('/');
      await page.waitForTimeout(1500);
      expect(crash).toEqual([]);
      if (w === 390) await expect(page.getByRole('link', { name: /Danh mục/ }).last()).toBeVisible();
    });
  });
}
