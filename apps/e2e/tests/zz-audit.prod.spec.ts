import { readFileSync } from 'fs';
import { test } from '@playwright/test';
import { WIDTHS, settle, shot, tabsAndDialogs, slug } from './support/zz-shot';

const routes: Record<string, number> = JSON.parse(readFileSync(process.env.AUDIT_ROUTES!, 'utf8'));
const SKIP = /^\/(dang-nhap|su-kien|vong-quay|quay|san-pham\/_preview|admin|nhan-vien|doi-rac\/quay)/;
const FIXED: Record<string, string> = { '/chinh-sach/[loai]': '/chinh-sach/van-chuyen', '/gio-hang/[[...variant]]': '/gio-hang' };

for (const [r, views] of Object.entries(routes).filter(([x]) => !SKIP.test(x)))
  for (const w of WIDTHS) {
    test(`prod ${r} ${w}`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: w < 500 ? 844 : 800 });
      await page.addInitScript(() => Object.defineProperty(navigator, 'doNotTrack', { get: () => '1' }));
      await page.route('**/*', (route) => {
        const q = route.request();
        const u = new URL(q.url());
        const write = !['GET', 'HEAD', 'OPTIONS'].includes(q.method());
        if (write || /google-analytics|googletagmanager|facebook|analytics\.tiktok|\/api\/(events|track)/.test(u.hostname + u.pathname)) return route.abort('blockedbyclient');
        return route.continue();
      });
      let path = FIXED[r] ?? r;
      const i = path.indexOf('/[');
      if (i >= 0) {
        const parent = path.slice(0, i);
        await page.goto('https://tubutree.com' + (parent === '/s' ? '/' : parent || '/')).catch(() => {});
        await settle(page);
        const hrefs = await page.locator(`a[href^="${parent}/"]`).evaluateAll((a) => a.map((x) => ({ h: x.getAttribute('href')!, n: (x.textContent || '').length })));
        const pick = hrefs.filter((x) => !/\/(chu-de\/?$|video$|cua-toi|tao$|diem-nhan)/.test(x.h)).sort((a, b) => b.n - a.n)[0]?.h;
        if (!pick) {
          test.skip(true, 'không có link mẫu');
          return;
        }
        path = pick;
      }
      const res = await page.goto('https://tubutree.com' + path).catch(() => null);
      await settle(page);
      const id = `prod-${slug(r)}`;
      await shot(page, id, { app: 'prod', screen: r, views, state: 'full', status: res?.status() });
      await tabsAndDialogs(page, id);
    });
  }
