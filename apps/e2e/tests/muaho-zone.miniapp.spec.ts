import { test, expect, type Page } from '@playwright/test';
import { join } from 'path';
import { MUAHO_E2E_FEED, MUAHO_E2E_SLUG } from './support/muaho-db';

/**
 * Mua hộ trong khu Thực phẩm trên Mini App, đọc DỮ LIỆU THẬT của API + DB tạm (web-gate.sh với E2E_GATE_SCOPE=all E2E_ZONES_ON=1 E2E_MUAHO_ON=1).
 * Mini gọi API ở cổng mặc định; mọi lệnh `/api/` được chuyển sang API tạm bằng `route.fetch` (Playwright gọi, nên không vướng CORS của API tạm).
 * Không có dữ liệu Mua hộ (lượt Mini thường, API giả) thì bỏ qua. Có VISUAL_DIR thì chụp 375px để so với web.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const MINI_ORIGIN = `http://localhost:${process.env.E2E_MINIAPP_PORT ?? '3113'}`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const item = (prefix: string) => MUAHO_E2E_FEED.items.find((i) => i.name.startsWith(prefix))!;
const PHO = item('Bánh Phở Tươi');
const BIA = item('Bia Tiger');

async function proxyToTempApi(page: Page) {
  const cors = { 'access-control-allow-origin': MINI_ORIGIN, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS' };
  await page.route(
    (url) => url.pathname.startsWith('/api/') && url.origin !== MINI_ORIGIN,
    async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const u = new URL(req.url());
      const res = await route.fetch({ url: `${API}${u.pathname.slice('/api'.length)}${u.search}` });
      return route.fulfill({ response: res, headers: { ...res.headers(), ...cors } });
    },
  );
  if (!process.env.MUAHO_REAL_IMAGES)
    await page.route('https://erp.chodeli.com/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.route('https://images.e2e-zones.test/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
}

async function shot(page: Page, name: string) {
  if (!process.env.VISUAL_DIR) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(process.env.VISUAL_DIR, `${name}.png`) });
}

test.describe('Mini App: Mua hộ trong khu Thực phẩm (API thật)', () => {
  test.beforeEach(async ({ page, request }) => {
    test.skip(!process.env.E2E_API_PORT, 'Cần API tạm (web-gate.sh E2E_GATE_SCOPE=all)');
    const res = await request.get(`${API}/products/${MUAHO_E2E_SLUG(PHO.sku)}`).catch(() => null);
    test.skip(res?.status() !== 200, 'Cần E2E_ZONES_ON=1 E2E_MUAHO_ON=1 (web-gate.sh)');
    await page.setViewportSize({ width: 375, height: 812 });
    await proxyToTempApi(page);
  });

  // Trang còn gọi API nền khi ca đã xong: không gỡ route thì `route.fetch` dở dang làm cả lượt chạy báo lỗi.
  test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

  test('gian cho-deli 375px: thẻ "Mua hộ đặt trước" + "Hình minh hoạ", không có bia', async ({ page }) => {
    await page.goto('/s/cho-deli');
    const grid = page.locator('[data-zone-body]');
    const card = grid.locator('li, article').filter({ hasText: PHO.name }).first();
    await expect(card).toContainText('Mua hộ đặt trước', { timeout: 20_000 });
    await expect(card).toContainText('Hình minh hoạ');
    await expect(grid).not.toContainText(BIA.name);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await card.scrollIntoViewIfNeeded();
    await shot(page, 'muaho-thuc-pham-mini-375');
  });

  test('trang món 375px: nhãn Mua hộ đặt trước + Hình minh hoạ', async ({ page }) => {
    await page.goto(`/product/${MUAHO_E2E_SLUG(PHO.sku)}`);
    await expect(page.getByText('Mua hộ đặt trước · báo ngày giao sau khi đặt')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Hình minh hoạ').first()).toBeVisible();
    await shot(page, 'muaho-pdp-mini-375');
  });
});
