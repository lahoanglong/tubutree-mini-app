import { test, expect, publicConfig } from './support/mock-api';

/**
 * R57 Meta Pixel. fbevents.js được giả (không gọi facebook.com thật): bản giả ghi mọi lệnh `fbq` và gửi một request tới
 * www.facebook.com/tr cho PageView để kiểm "trước khi đồng ý không có request nào tới Facebook, sau khi đồng ý có PageView".
 */
const PIXEL_ID = '1689967375869335';
const FAKE_FBEVENTS = `
  (function () {
    var f = window.fbq;
    f.callMethod = function () {
      var a = Array.prototype.slice.call(arguments);
      (window.__fbCalls = window.__fbCalls || []).push(a);
      if (a[0] === 'track') fetch('https://www.facebook.com/tr?id=' + window.__fbId + '&ev=' + a[1], { mode: 'no-cors' }).catch(function () {});
      if (a[0] === 'init') window.__fbId = a[1];
    };
    (f.queue || []).forEach(function (q) { f.callMethod.apply(f, Array.prototype.slice.call(q)); });
    f.queue = [];
  })();
`;

test.describe('Meta Pixel (R57)', () => {
  test('trước khi đồng ý không có request tới Facebook; đồng ý thì có fbevents.js và PageView, tự cấu hình tắt, không dữ liệu khách', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name === 'Web Admin', 'Chỉ khách');
    api.get('/config/public', { ...publicConfig(), metaPixelId: PIXEL_ID });
    api.get('/categories', []);
    api.get('/brands', []);
    api.get('/flash-sales/active', []);
    api.get('/products', { data: [], meta: { page: 1, limit: 20, total: 0 } });
    api.allowUnmocked('GET /products/best-sellers', 'GET /me/coupons', 'POST /events', 'GET /me/wishlist/ids', 'GET /cart', 'GET /search/suggest');

    const fbRequests: string[] = [];
    await page.route(/connect\.facebook\.net\/.*fbevents\.js/, (route) => {
      fbRequests.push(route.request().url());
      return route.fulfill({ contentType: 'application/javascript', body: FAKE_FBEVENTS });
    });
    await page.route(/www\.facebook\.com\/tr/, (route) => {
      fbRequests.push(route.request().url());
      return route.fulfill({ status: 204, body: '' });
    });

    await page.goto('/san-pham');
    const consent = page.locator('[data-testid="meta-consent"]');
    await expect(consent).toBeVisible();
    await page.waitForTimeout(800);
    expect(fbRequests, 'chưa đồng ý: không có request tới Facebook').toEqual([]);
    expect(await page.evaluate(() => typeof (window as { fbq?: unknown }).fbq)).toBe('undefined');

    await consent.getByRole('button', { name: 'Đồng ý' }).click();
    await expect(consent).toHaveCount(0);
    await expect.poll(() => fbRequests.some((u) => u.includes('facebook.com/tr') && u.includes('ev=PageView'))).toBe(true);
    expect(fbRequests.some((u) => u.includes('fbevents.js'))).toBe(true);
    const calls = await page.evaluate(() => (window as { __fbCalls?: unknown[][] }).__fbCalls ?? []);
    expect(calls.slice(0, 2)).toEqual([['set', 'autoConfig', false, PIXEL_ID], ['init', PIXEL_ID]]);
    expect(JSON.stringify(calls)).not.toMatch(/phone|email|address|@/i);
    expect(await page.evaluate(() => window.localStorage.getItem('tubu_meta_consent'))).toBe('granted');
  });

  test('chọn "Không, cảm ơn": không bao giờ có request tới Facebook, kể cả khi chuyển trang', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name === 'Web Admin', 'Chỉ khách');
    api.get('/config/public', { ...publicConfig(), metaPixelId: PIXEL_ID });
    api.get('/categories', []);
    api.get('/brands', []);
    api.get('/flash-sales/active', []);
    api.get('/products', { data: [], meta: { page: 1, limit: 20, total: 0 } });
    api.allowUnmocked('GET /products/best-sellers', 'GET /me/coupons', 'POST /events', 'GET /me/wishlist/ids', 'GET /cart', 'GET /search/suggest');
    const fbRequests: string[] = [];
    await page.route(/facebook\.(com|net)\//, (route) => {
      fbRequests.push(route.request().url());
      return route.abort();
    });
    await page.goto('/san-pham');
    await page.locator('[data-testid="meta-consent"]').getByRole('button', { name: 'Không, cảm ơn' }).click();
    await page.reload();
    await page.waitForTimeout(800);
    await expect(page.locator('[data-testid="meta-consent"]')).toHaveCount(0);
    expect(fbRequests).toEqual([]);
  });

  test('không đặt ID pixel (để trống): không hiện thẻ xin phép, không request', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name === 'Web Admin', 'Chỉ khách');
    api.get('/config/public', { ...publicConfig(), metaPixelId: '' });
    api.get('/categories', []);
    api.get('/brands', []);
    api.get('/flash-sales/active', []);
    api.get('/products', { data: [], meta: { page: 1, limit: 20, total: 0 } });
    api.allowUnmocked('GET /products/best-sellers', 'GET /me/coupons', 'POST /events', 'GET /me/wishlist/ids', 'GET /cart', 'GET /search/suggest');
    await page.goto('/san-pham');
    await page.waitForTimeout(800);
    await expect(page.locator('[data-testid="meta-consent"]')).toHaveCount(0);
  });
});
