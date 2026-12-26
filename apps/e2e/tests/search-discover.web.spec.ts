import { expect, test, type MockApi } from './support/mock-api';
import { catalogHandler } from './support/discovery-mocks';
import { SHELF_ITEMS, SHELF_Q, mockShelf, shelfIsAboveGrid, trackCls } from './support/discover-shelf';
import { MUAHO_E2E_FEED, MUAHO_E2E_SLUG } from './support/muaho-db';

/**
 * Kệ khu ở trang kết quả tìm web, 360px: kệ về muộn không đẩy lưới (CLS < 0,1); trang khu mở bằng `?q=` có ô tìm điền sẵn và kết quả.
 * Phần trang khu đọc API + DB tạm (web-gate.sh với E2E_ZONES_ON=1 E2E_MUAHO_ON=1), không có dữ liệu khu thì bỏ qua.
 */
test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'khổ điện thoại đo ở project Mobile');
  await page.setViewportSize({ width: 360, height: 780 });
});

function mockList(api: MockApi): void {
  api.get('/products', catalogHandler());
  api.get('/categories', []);
  api.get('/brands', []);
  api.get('/flash-sales/active', []);
  api.post('/events', { accepted: 1 });
  api.allowUnmocked('GET /products/best-sellers', 'GET /me/coupons', 'GET /me/wishlist/ids', 'GET /cart', 'GET /products/for-you');
}

for (const { name, late } of [
  { name: 'kệ về kịp: đứng trên lưới', late: false },
  { name: 'kệ về muộn 2 giây: đứng dưới lưới', late: true },
]) {
  test(`${name}, CLS < 0,1`, async ({ page, api, browserName }) => {
    test.skip(browserName !== 'chromium', 'chỉ Chromium đo được CLS');
    mockList(api);
    mockShelf(api, late);
    const readCls = await trackCls(page);
    await page.goto(`/san-pham?q=${encodeURIComponent(SHELF_Q)}`);
    expect(await shelfIsAboveGrid(page)).toBe(!late);
    const { cls, log } = await readCls();
    console.log(`CLS web 360px, ${name}: ${cls.toFixed(4)}`);
    expect(cls, log).toBeLessThan(0.1);
  });
}

test('lưới chỉ một món, kệ về muộn: CLS < 0,1', async ({ page, api, browserName }) => {
  test.skip(browserName !== 'chromium', 'chỉ Chromium đo được CLS');
  mockList(api);
  mockShelf(api, true);
  api.get('/products', { data: [SHELF_ITEMS[0]!], meta: { page: 1, limit: 20, total: 1 } });
  const readCls = await trackCls(page);
  await page.goto(`/san-pham?q=${encodeURIComponent(SHELF_Q)}`);
  expect(await shelfIsAboveGrid(page)).toBe(false);
  const { cls, log } = await readCls();
  console.log(`CLS web 360px, lưới một món: ${cls.toFixed(4)}`);
  expect(cls, log).toBeLessThan(0.1);
});

test('/thuc-pham?q=: ô tìm điền sẵn, có đúng món, không lập chỉ mục; xoá ô về cả khu (API thật)', async ({ page, api, request }) => {
  const apiUrl = `http://localhost:${process.env.E2E_API_PORT}/api`;
  const pho = MUAHO_E2E_FEED.items.find((i) => i.name.startsWith('Bánh Phở Tươi'))!;
  const res = await request.get(`${apiUrl}/products/${MUAHO_E2E_SLUG(pho.sku)}`).catch(() => null);
  test.skip(res?.status() !== 200, 'Cần E2E_ZONES_ON=1 E2E_MUAHO_ON=1 (web-gate.sh)');
  api.get('/products', async ({ call }) => (await request.get(`${apiUrl}/products?${call.query.toString()}`)).json());
  api.post('/events', { accepted: 1 });
  api.allowUnmocked('GET /me/coupons', 'GET /me/wishlist/ids', 'GET /cart', 'GET /img', 'GET /products/image/images/:dir/:file');
  expect((await page.goto(`/thuc-pham?q=${encodeURIComponent('banh pho')}`))?.status()).toBe(200);
  const box = page.getByRole('searchbox', { name: 'Tìm trong khu' });
  await expect(box).toHaveValue('banh pho');
  await expect(page.locator('[data-zone-market]')).toContainText(pho.name);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  if (process.env.SEARCH_SHOTS) await page.screenshot({ path: `${process.env.SEARCH_SHOTS}/web-360-khu-tim.png` });
  await page.getByRole('button', { name: 'Xoá ô tìm' }).click();
  await expect(page).toHaveURL(/\/thuc-pham$/);
  await expect(page.locator('[data-zone-market] > li').first()).toBeVisible();
});
