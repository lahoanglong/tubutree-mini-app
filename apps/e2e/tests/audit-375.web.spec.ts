import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './support/mock-api';
import { seedTourPublicData } from './support/tour-db';
import { solidPng } from './support/noise-png';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';
import { settle } from './support/visual';
import { probeTapTargets } from './support/touch-probe';
import { AUDIT375_HEIGHT, AUDIT375_WIDTH, audit375 } from './support/audit-375';

/**
 * Rà 375px các trang chính của web (tubu-w114): tràn ngang, chữ bị cắt, chữ nhỏ, vùng chạm < 44px. CHỈ chạy khi đặt `AUDIT375_OUT=<thư mục>`; mặc định bỏ qua.
 * Dữ liệu SSR lấy từ DB e2e đã seed (chạy qua apps/e2e/scripts/web-gate.sh), phần của khách đăng nhập đi qua mock như bản tham quan.
 */
const OUT = process.env.AUDIT375_OUT;
test.skip(!OUT, 'đặt AUDIT375_OUT=<thư mục> để chạy rà 375px');
test.use({ viewport: { width: AUDIT375_WIDTH, height: AUDIT375_HEIGHT }, deviceScaleFactor: 2 });

/** Các trang chính của khách (khoá route Mini App trong route-map). */
const KEYS = ['/', '/browse', '/product/:slug', '/cart', '/checkout', '/profile', '/orders', '/best-sellers', '/gift-combos', '/flash-sale', '/offers', '/loyalty', '/wishlist', '/brand/:slug', '/refill-deals'];
const IMAGE_PNG = solidPng(150, 60, [47, 107, 79]);
const isServedImage = (url: URL) => url.pathname === '/api/img' || url.pathname.startsWith('/api/public-image/');
const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'home';

test.beforeAll(async () => {
  await seedTourPublicData();
});

for (const entry of tourEntries().filter((e) => KEYS.includes(e.key))) {
  test(`Web 375px ${entry.name} (${entry.web})`, async ({ page, api }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage
      }
    });
    mockTourWorld(api, tourUser(entry.role));
    entry.setup?.(api);
    await page.route(isServedImage, (route) => route.fulfill({ contentType: 'image/png', body: IMAGE_PNG }));
    await page.goto(entry.web);
    await settle(page);
    const layout = await audit375(page);
    const taps = await probeTapTargets(page);
    const name = slug(entry.key);
    mkdirSync(OUT!, { recursive: true });
    writeFileSync(path.join(OUT!, `web-${name}.json`), JSON.stringify({ screen: entry.name, route: entry.web, landed: new URL(page.url()).pathname, ...layout, tapUnder44: taps }, null, 2));
    await page.screenshot({ path: path.join(OUT!, `web-${name}.png`) });
    expect(layout.scrollWidth).toBeGreaterThan(0);
  });
}
