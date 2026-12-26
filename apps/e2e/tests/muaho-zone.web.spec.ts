import { test, expect, type Page } from '@playwright/test';
import { join } from 'path';
import { MUAHO_E2E_FEED, MUAHO_E2E_SLUG } from './support/muaho-db';

/**
 * Hàng Mua hộ của ERP trong khu Thực phẩm, API thật + Postgres tạm (web-gate.sh với E2E_ZONES_ON=1 E2E_MUAHO_ON=1: dịch vụ đồng bộ Mua hộ đã ghi feed mẫu).
 * Khách thấy nhãn "Mua hộ đặt trước" trên thẻ và trang món, chú thích "Hình minh hoạ" khi ERP nói ảnh là minh hoạ, không thấy bia.
 * Có VISUAL_DIR thì chụp 375px và 1280px.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const item = (prefix: string) => MUAHO_E2E_FEED.items.find((i) => i.name.startsWith(prefix))!;
const PHO = item('Bánh Phở Tươi');
const TRA = item('Trà C2');
const BIA = item('Bia Tiger');

async function prepare(page: Page) {
  // Ảnh ERP thật chỉ khi chụp (cần mạng); lượt kiểm thường trả ảnh 1px để không phụ thuộc ERP.
  if (!process.env.MUAHO_REAL_IMAGES)
    await page.route('https://erp.chodeli.com/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
  await page.route('https://images.e2e-zones.test/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
}

async function shot(page: Page, name: string) {
  if (!process.env.VISUAL_DIR) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(process.env.VISUAL_DIR, `${name}.png`) });
}

test.describe('Mua hộ trong khu Thực phẩm', () => {
  test.beforeEach(async ({ page, request }) => {
    const res = await request.get(`http://localhost:${process.env.E2E_API_PORT}/api/products/${MUAHO_E2E_SLUG(PHO.sku)}`);
    test.skip(res.status() !== 200, 'Cần E2E_ZONES_ON=1 E2E_MUAHO_ON=1 (web-gate.sh)');
    await prepare(page);
  });

  for (const width of [375, 1280]) {
    test(`/thuc-pham ${width}px: thẻ Mua hộ có nhãn, ảnh minh hoạ có chú thích, không có bia`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      expect((await page.goto('/thuc-pham'))?.status()).toBe(200);
      const card = (name: string) => page.locator('[data-zone-market] > li:not([data-zone-insert])').filter({ hasText: name });
      await expect(card(PHO.name)).toContainText('Mua hộ đặt trước');
      await expect(card(PHO.name)).toContainText('Hình minh hoạ');
      await expect(card(TRA.name)).toContainText('Mua hộ đặt trước');
      await expect(card(TRA.name)).not.toContainText('minh hoạ');
      await expect(page.locator('[data-zone-market]')).not.toContainText(BIA.name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
      await card(PHO.name).scrollIntoViewIfNeeded();
      await shot(page, `muaho-thuc-pham-${width}`);
    });

    test(`trang món ${width}px: nhãn Mua hộ đặt trước + Hình minh hoạ trên ảnh đầu`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
      expect((await page.goto(`/san-pham/${MUAHO_E2E_SLUG(PHO.sku)}`))?.status()).toBe(200);
      await expect(page.getByText('Mua hộ đặt trước · báo ngày giao sau khi đặt')).toBeVisible();
      await expect(page.getByText('Hình minh hoạ').first()).toBeVisible();
      await shot(page, `muaho-pdp-${width}`);
    });
  }

  test('bia không có trang món', async ({ page }) => {
    expect((await page.goto(`/san-pham/${MUAHO_E2E_SLUG(BIA.sku)}`))?.status()).toBe(404);
  });
});
