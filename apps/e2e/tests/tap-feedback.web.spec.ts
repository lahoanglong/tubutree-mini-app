import type { Page, Route } from '@playwright/test';
import { test, expect, type MockApi } from './support/mock-api';

/**
 * Chạm là phải thấy phản hồi, kể cả khi trang chưa sống, mạng chậm hay mất mạng. Đo trên bản build thật ở khổ điện thoại và in số ms (TAP_FEEDBACK) để so trước/sau.
 */
const CATEGORY = 'Tẩy rửa sinh học';
const isRsc = (url: URL) => url.searchParams.has('_rsc');
const isHome = (url: URL) => url.pathname === '/';
const isScript = (url: URL) => url.pathname.startsWith('/_next/static/') && url.pathname.endsWith('.js');

test.describe('Chạm là phản hồi', () => {
  test.beforeEach(({ api }, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'đo ở khổ điện thoại');
    mockHub(api);
  });

  test('chạm trước khi trang sống: báo chờ ngay, rồi làm đúng một lần', async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(isScript, async (route) => {
      await gate;
      await route.continue();
    });
    await page.goto('/san-pham', { waitUntil: 'commit' });
    const all = page.getByRole('button', { name: 'Xem tất cả sản phẩm' });
    await expect(all).toBeVisible();
    await watchFeedback(page);
    await all.tap();
    await expect(all).toHaveAttribute('data-tap-wait', '');
    console.log(`TAP_FEEDBACK truoc-khi-song ${await feedbackMs(page)} ms`);
    expect(await page.evaluate(() => document.body.dataset.hydrated)).toBeUndefined();
    release();
    await expect(page).toHaveURL(/\/san-pham\?.+/, { timeout: 15_000 });
    await expect(page.locator('[data-tap-wait]')).toHaveCount(0);
  });

  test('chuyển trang chậm: thanh tiến độ hiện ngay, quá 4 giây thì nói mạng chậm', async ({ page }) => {
    await page.goto('/san-pham');
    await ready(page);
    await page.route(isRsc, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 6_000));
      await route.continue().catch(() => {});
    });
    await watchFeedback(page);
    await page.getByRole('button', { name: 'Xem tất cả sản phẩm' }).tap();
    await expect(page.locator('html[data-nav-pending]')).toHaveCount(1, { timeout: 1_000 });
    const ms = await feedbackMs(page);
    console.log(`TAP_FEEDBACK chuyen-trang-cham ${ms} ms`);
    expect(ms).toBeLessThan(500);
    await expect(page.getByTestId('nav-note')).toHaveText('Mạng chậm, vẫn đang tải…', { timeout: 5_500 });
    await expect(page).toHaveURL(/\/san-pham\?.+/, { timeout: 15_000 });
    await expect(page.locator('html[data-nav-pending]')).toHaveCount(0);
    await expect(page.getByTestId('nav-note')).toHaveText('');
  });

  test('mất mạng lúc chuyển trang: khách ở lại trang cũ, có Thử lại và thử lại được', async ({ page }) => {
    await page.goto('/san-pham');
    await ready(page);
    const drop = (route: Route) => route.abort('internetdisconnected');
    await page.route(isRsc, drop);
    await page.route(isHome, drop);
    await page.getByRole('button', { name: 'Xem tất cả sản phẩm' }).tap();
    const retry = page.getByTestId('nav-note').getByRole('button', { name: 'Thử lại' });
    await expect(retry).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/\/san-pham$/);
    await expect(page.getByRole('button', { name: CATEGORY })).toBeVisible();
    // Có mạng lại: cả trang đích lẫn trang chủ (nơi `serverAnswers` hỏi thử trước khi đi tiếp).
    await page.unroute(isRsc, drop);
    await page.unroute(isHome, drop);
    await retry.tap();
    await expect(page).toHaveURL(/\/san-pham\?.+/, { timeout: 15_000 });
  });
});

function mockHub(api: MockApi) {
  api.get('/categories', [{ id: 'c-tay', parentId: null, name: CATEGORY, slug: 'tay-rua-sinh-hoc', image: null, sortOrder: 1, productCount: 4 }]);
  api.get('/brands', [{ brand: 'Tubu', count: 3 }]);
  api.get('/flash-sales/active', []);
  api.get('/products', { data: [], meta: { page: 1, limit: 20, total: 0 } });
  api.allowUnmocked('GET /products/best-sellers', 'GET /me/coupons', 'POST /events', 'GET /me/wishlist/ids', 'GET /cart');
}

async function ready(page: Page) {
  await expect(page.locator('body[data-hydrated]')).toHaveCount(1, { timeout: 15_000 });
}

/** Từ lúc ngón tay chạm tới lần đầu trang có dấu hiệu phản hồi. */
async function watchFeedback(page: Page) {
  await page.evaluate(() => {
    const w = window as { __tapMs?: number };
    let start = 0;
    // Ở window để chạy trước script giữ cú chạm (nghe ở document): script đó đổi thuộc tính đúng một lần, ghi mốc sau nó là lỡ mất lần đổi.
    window.addEventListener('click', () => (start ||= performance.now()), { capture: true, once: true });
    new MutationObserver(() => {
      if (start && w.__tapMs === undefined && document.querySelector('[data-tap-wait],html[data-nav-pending]')) w.__tapMs = Math.round(performance.now() - start);
    }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['data-tap-wait', 'data-nav-pending'] });
  });
}

async function feedbackMs(page: Page): Promise<number> {
  await page.waitForFunction(() => (window as { __tapMs?: number }).__tapMs !== undefined);
  return page.evaluate(() => (window as { __tapMs?: number }).__tapMs!);
}
