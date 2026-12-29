import type { Page } from '@playwright/test';
import { test, expect, publicConfig, type MockApi } from './support/mock-api';
import { asRealBrowser } from './support/real-browser';

/**
 * Link CTV `/?ref=<mã>&l=<mã link>`: khách thật mở trong Zalo hay Facebook thì web báo đúng một lượt `/affiliate/click` (CTV thấy ở bảng "Link"),
 * kể cả khi bật Do Not Track; trình duyệt tự động không báo lượt nào.
 */
const LINK = '/san-pham?ref=ABCD1234&l=aB3_x-9';
const REAL_BROWSERS = {
  Zalo: 'Mozilla/5.0 (Linux; Android 14; SM-A546E Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 Zalo android/24121 ZaloTheme/light ZaloLanguage/vi',
  Facebook:
    'Mozilla/5.0 (Linux; Android 14; 23021RAA2Y Build/UKQ1.230917.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.135 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/493.0.0.0.1;]',
};

function mockList(api: MockApi): void {
  api.get('/config/public', publicConfig());
  api.get('/categories', []);
  api.get('/brands', []);
  api.get('/flash-sales/active', []);
  api.get('/products', { data: [], meta: { page: 1, limit: 20, total: 0 } });
  api.post('/affiliate/click', { counted: true });
  api.allowUnmocked('GET /products/best-sellers', 'GET /me/coupons', 'POST /events', 'GET /me/wishlist/ids', 'GET /cart', 'GET /search/suggest', 'POST /affiliate/touch');
}

const clicks = (api: MockApi) => api.callsTo('POST', '/affiliate/click').map((c) => c.body);

async function openTwice(page: Page): Promise<void> {
  await page.goto(LINK);
  await page.waitForLoadState('networkidle');
  await page.reload();
  await page.waitForLoadState('networkidle');
}

for (const [app, userAgent] of Object.entries(REAL_BROWSERS)) {
  test.describe(`Link CTV mở trong ${app}`, () => {
    test.use({ userAgent });

    for (const dnt of [false, true]) {
      test(`khách thật${dnt ? ' bật Do Not Track' : ''}: mở rồi tải lại vẫn báo đúng một lượt`, async ({ page, api }) => {
        mockList(api);
        await asRealBrowser(page);
        if (dnt) await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'doNotTrack', { configurable: true, get: () => '1' }));
        await openTwice(page);
        expect(await page.evaluate(() => [navigator.webdriver, navigator.doNotTrack === '1'])).toEqual([false, dnt]);
        expect(clicks(api)).toEqual([{ shortCode: 'aB3_x-9' }]);
      });
    }
  });
}

test('trình duyệt tự động mở link CTV: không báo lượt nào', async ({ page, api }) => {
  mockList(api);
  await openTwice(page);
  expect(await page.evaluate(() => navigator.webdriver)).toBe(true);
  expect(clicks(api)).toEqual([]);
});
