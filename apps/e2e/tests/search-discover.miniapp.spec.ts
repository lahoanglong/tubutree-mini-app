import { expect, publicConfig, test } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';
import { SHELF_ITEMS, SHELF_Q, SHELF_SLUG, mockShelf, shelfIsAboveGrid, trackCls } from './support/discover-shelf';

/**
 * Kệ khu ở trang kết quả tìm Mini App, 360px: kệ về muộn không đẩy lưới (CLS < 0,1) và "Xem tất cả" mang từ khoá sang gian khu.
 * Ép Chromium vì WebKit không có PerformanceObserver 'layout-shift'. API mock toàn bộ.
 */
test.use({ browserName: 'chromium', viewport: { width: 360, height: 780 } });

for (const { name, delayMs, above } of [
  { name: 'kệ về kịp: đứng trên lưới', delayMs: 0, above: true },
  { name: 'kệ về muộn 2 giây: đứng dưới lưới', delayMs: 2000, above: false },
]) {
  test(`${name}, CLS < 0,1`, async ({ page, api }) => {
    mockDiscovery(api);
    mockShelf(api, delayMs);
    const readCls = await trackCls(page);
    await page.goto(`/browse?q=${encodeURIComponent(SHELF_Q)}`);
    expect(await shelfIsAboveGrid(page)).toBe(above);
    const { cls, log } = await readCls();
    console.log(`CLS Mini 360px, ${name}: ${cls.toFixed(4)}`);
    expect(cls, log).toBeLessThan(0.1);
  });
}

test('lưới chỉ một món, kệ về muộn: CLS < 0,1', async ({ page, api }) => {
  mockDiscovery(api);
  mockShelf(api, 2000);
  api.get('/products', { data: [SHELF_ITEMS[0]!], meta: { page: 1, limit: 20, total: 1 } });
  const readCls = await trackCls(page);
  await page.goto(`/browse?q=${encodeURIComponent(SHELF_Q)}`);
  expect(await shelfIsAboveGrid(page)).toBe(false);
  const { cls, log } = await readCls();
  console.log(`CLS Mini 360px, lưới một món: ${cls.toFixed(4)}`);
  expect(cls, log).toBeLessThan(0.1);
});

test('"Xem tất cả" mở gian khu đã tìm sẵn từ khoá; đổi từ khoá ngay trong ô; lùi về trang tìm', async ({ page, api }) => {
  mockDiscovery(api);
  mockShelf(api, 0);
  api.get('/config/public', publicConfig({ zoneCards: [{ key: 'food', slug: SHELF_SLUG }] } as never));
  api.get(`/storefront/public/${SHELF_SLUG}`, { id: 'sf-food', slug: SHELF_SLUG, title: 'Chợ Deli', type: 'MERCHANT', collections: [], isPublished: true });
  const asked: string[] = [];
  api.get('/products', ({ call }) => {
    const q = call.query.get('q') ?? '';
    if (call.query.get('storefront') !== SHELF_SLUG) return { data: SHELF_ITEMS, meta: { page: 1, limit: 20, total: SHELF_ITEMS.length } };
    asked.push(q);
    const data = q.startsWith('cá') ? [SHELF_ITEMS[2]!] : [SHELF_ITEMS[0]!];
    return { data, meta: { page: 1, limit: 20, total: data.length } };
  });
  await page.goto(`/browse?q=${encodeURIComponent('thịt bò')}`);
  await page.getByRole('button', { name: /Xem tất cả Thực phẩm/ }).click({ timeout: 30_000 });

  const box = page.getByRole('searchbox', { name: 'Tìm trong khu' });
  await expect(box).toHaveValue('thịt bò');
  const grid = page.locator('[data-zone-market]');
  await expect(grid).toContainText('Thịt bò xay Úc');
  await expect(grid.locator('> *')).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  if (process.env.SEARCH_SHOTS) await page.screenshot({ path: `${process.env.SEARCH_SHOTS}/mini-360-gian-khu-tim.png` });

  await box.fill('cá hồi');
  await box.press('Enter');
  await expect(grid).toContainText('Cá hồi phi lê');
  await expect(grid).not.toContainText('Thịt bò');
  expect(asked).toEqual(['thịt bò', 'cá hồi']);

  await page.goBack();
  await expect(page.locator('#browse-discover-food')).toBeVisible();
});
