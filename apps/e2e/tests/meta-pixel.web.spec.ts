import { test, expect, publicConfig } from './support/mock-api';
import { asRealBrowser } from './support/real-browser';

/**
 * R57 Meta Pixel. fbevents.js được giả (không gọi facebook.com thật): bản giả ghi mọi lệnh `fbq` và gửi một request tới
 * www.facebook.com/tr cho PageView để kiểm "khách vào là có fbevents.js và PageView (gắn âm thầm, không banner)".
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
    if (f.disablePushState !== true && 'pushState' in history) {
      var push = history.pushState;
      history.pushState = function () {
        var r = push.apply(history, arguments);
        fetch('https://www.facebook.com/tr?id=' + window.__fbId + '&ev=PageView&dl=' + encodeURIComponent(location.href), { mode: 'no-cors' }).catch(function () {});
        return r;
      };
    }
  })();
`;

test.describe('Meta Pixel (R57)', () => {
  test.beforeEach(async ({ page }) => asRealBrowser(page));

  const mockHub = (api: import('./support/mock-api').MockApi, id: string) => {
    api.get('/config/public', { ...publicConfig(), metaPixelId: id });
    api.get('/categories', []);
    api.get('/brands', []);
    api.get('/flash-sales/active', []);
    api.get('/products', { data: [], meta: { page: 1, limit: 20, total: 0 } });
    api.allowUnmocked('GET /products/best-sellers', 'GET /me/coupons', 'POST /events', 'GET /me/wishlist/ids', 'GET /cart', 'GET /search/suggest');
  };

  test('có ID: không banner; sau load nạp fbevents.js, PageView, tự cấu hình tắt, không dữ liệu khách', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name === 'Web Admin', 'Chỉ khách');
    mockHub(api, PIXEL_ID);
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
    await expect.poll(() => fbRequests.some((u) => u.includes('facebook.com/tr') && u.includes('ev=PageView'))).toBe(true);
    expect(fbRequests.some((u) => u.includes('fbevents.js'))).toBe(true);
    await expect(page.getByRole('button', { name: /đồng ý|cookie/i })).toHaveCount(0);
    const calls = await page.evaluate(() => (window as { __fbCalls?: unknown[][] }).__fbCalls ?? []);
    expect(calls.slice(0, 2)).toEqual([['set', 'autoConfig', false, PIXEL_ID], ['init', PIXEL_ID]]);
    expect(JSON.stringify(calls)).not.toMatch(/phone|email|address|@/i);
    expect(await page.locator('noscript img[src*="facebook.com"]').count()).toBe(0);
  });

  test('đổi trang sau khi pixel chạy: fbevents.js không tự gửi PageView (không lộ /don/<mã>#k=…)', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name === 'Web Admin', 'Chỉ khách');
    mockHub(api, PIXEL_ID);
    const fbRequests: string[] = [];
    await page.route(/connect\.facebook\.net\/.*fbevents\.js/, (route) => route.fulfill({ contentType: 'application/javascript', body: FAKE_FBEVENTS }));
    await page.route(/www\.facebook\.com\/tr/, (route) => {
      fbRequests.push(route.request().url());
      return route.fulfill({ status: 204, body: '' });
    });
    await page.goto('/san-pham');
    await expect.poll(() => fbRequests.filter((u) => u.includes('ev=PageView')).length).toBeGreaterThan(0);
    const before = fbRequests.length;
    await page.evaluate(() => history.pushState({}, '', '/don/TT123#k=khoa-bi-mat'));
    await page.waitForTimeout(500);
    expect(fbRequests.length).toBe(before);
    expect(fbRequests.join(' ')).not.toMatch(/khoa-bi-mat|TT123/);
    const flags = await page.evaluate(() => {
      const f = (window as unknown as { fbq: unknown }).fbq as unknown as { disablePushState?: boolean; allowDuplicatePageViews?: boolean };
      return [f.disablePushState, f.allowDuplicatePageViews];
    });
    expect(flags).toEqual([true, true]);
  });

  test('địa chỉ có tham số riêng tư (?ref=): không gửi gì tới Facebook', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name === 'Web Admin', 'Chỉ khách');
    mockHub(api, PIXEL_ID);
    const tr: string[] = [];
    await page.route(/connect\.facebook\.net\/.*fbevents\.js/, (route) => route.fulfill({ contentType: 'application/javascript', body: FAKE_FBEVENTS }));
    await page.route(/www\.facebook\.com\/tr/, (route) => {
      tr.push(route.request().url());
      return route.fulfill({ status: 204, body: '' });
    });
    await page.goto('/san-pham?ref=CTV123');
    await page.waitForTimeout(1000);
    expect(tr).toEqual([]);
  });

  test('ID để trống: không nạp gì, không request tới Facebook', async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name === 'Web Admin', 'Chỉ khách');
    mockHub(api, '');
    const fb: string[] = [];
    await page.route(/facebook\.(com|net)\//, (route) => {
      fb.push(route.request().url());
      return route.abort();
    });
    await page.goto('/san-pham');
    await page.waitForTimeout(1000);
    expect(fb).toEqual([]);
  });
});
