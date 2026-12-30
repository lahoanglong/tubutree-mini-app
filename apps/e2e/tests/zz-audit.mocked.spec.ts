import type { Route } from '@playwright/test';
import { test, mockSession } from './support/mock-api';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';
import { WIDTHS, settle, shot, tabsAndDialogs, slug } from './support/zz-shot';

const SKIP = /^\/(admin|staff|my-payroll|internal-preview|recycle\/desk|eco-quiz|refill$|feed\/leaderboard)/;
const KEEP = /^\/(auth|config|public-config|me$|users\/me)/;
const hollow = (v: unknown): unknown =>
  Array.isArray(v)
    ? []
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, /total|count|balance|points/i.test(k) && typeof x === 'number' ? 0 : hollow(x)]))
      : v;

for (const app of ['miniapp', 'web'] as const)
  for (const e of tourEntries().filter((x) => !SKIP.test(x.key)))
    for (const w of WIDTHS) {
      test(`${app} ${e.key} ${w}`, async ({ page, api }) => {
        await page.setViewportSize({ width: w, height: w < 500 ? 844 : 800 });
        const user = tourUser(e.role);
        mockSession(api, user);
        mockTourWorld(api, user);
        e.setup?.(api);
        let mode = 'full';
        await page.addInitScript(() => {
          Object.defineProperty(navigator, 'doNotTrack', { get: () => '1' });
          try {
            localStorage.setItem('tubu_web_session', '1');
          } catch {
            /* không có localStorage */
          }
        });
        await page.route(
          (u) => !['localhost', '127.0.0.1'].includes(u.hostname),
          (route) => {
            const u = new URL(route.request().url());
            const get = ['GET', 'HEAD', 'OPTIONS'].includes(route.request().method());
            if (app === 'web' && get && /(^|\.)tubutree\.com$/.test(u.hostname)) return route.continue();
            if (get && /fonts\.(googleapis|gstatic)\.com|h5\.zadn\.vn/.test(u.hostname)) return route.continue();
            return route.abort('blockedbyclient');
          },
        );
        await page.route(
          (u) => u.pathname.startsWith('/api/'),
          (route) => {
            const path = new URL(route.request().url()).pathname.replace(/^\/api/, '');
            if (/^\/(img|public-image)/.test(path)) return app === 'web' ? route.continue() : route.fulfill({ status: 404 });
            const isGet = route.request().method() === 'GET' && !KEEP.test(path);
            if (mode === 'error' && isGet)
              return route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"message":"Lỗi máy chủ"}' });
            if (mode === 'empty' && isGet)
              return api.handle({
                request: () => route.request(),
                fulfill: (o: { body?: string }) => {
                  let body = o.body;
                  try {
                    body = JSON.stringify(hollow(JSON.parse(body!)));
                  } catch {
                    /* giữ nguyên */
                  }
                  return route.fulfill({ ...o, body });
                },
              } as unknown as Route);
            return api.handle(route);
          },
        );
        const url = (app === 'web' ? 'http://localhost:3112' : '') + e[app];
        const id = `${app}-${slug(e.key)}`;
        const meta = { app, screen: e.key, name: e.name, role: e.role };
        await page.goto(url).catch(() => {});
        await settle(page);
        await shot(page, id, { ...meta, state: 'full' });
        await tabsAndDialogs(page, id);
        for (const s of ['empty', 'error']) {
          mode = s;
          await page.goto(url).catch(() => {});
          await settle(page);
          await page.waitForTimeout(1500);
          await shot(page, `${id}--${s}`, { ...meta, state: s });
        }
        api.unmocked.length = 0;
        api.handlerErrors.length = 0;
      });
    }
