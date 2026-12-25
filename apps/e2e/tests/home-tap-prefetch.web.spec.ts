import type { APIRequestContext, Page, Request, Route } from '@playwright/test';
import { test, expect, type MockApi } from './support/mock-api';
import { HOME_PUBLIC } from './support/home-merged';
import { solidPng } from './support/noise-png';

/**
 * Khách chạm ở Trang chủ trong lúc web đang tải trước các trang khác (`lib/quiet-prefetch.ts`): trang mới phải hiện, và hàng đợi tải trước không bị khoá.
 * Chạy ở Chromium ("Web Customer Mobile") và WebKit ("Web Customer WebKit"): hàng đợi dựa vào `window.event` và PerformanceObserver, hai thứ mỗi trình duyệt làm một kiểu.
 */
const NAV = 'Thanh điều hướng dưới';
const PREFETCH_DELAY_MS = 1_500;
const IMAGE_PNG = solidPng(60, 60, [47, 107, 79]);

const isRsc = (url: URL) => url.searchParams.has('_rsc');
const isImage = (url: URL) => url.pathname === '/api/img' || url.pathname.startsWith('/api/public-image/');
const isPrefetch = (r: Request) => r.headers()['next-router-prefetch'] !== undefined;
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: NAV }).getByRole('link', { name: new RegExp(`^${name}`) });

/** Món có thật trong DB e2e, để trang món chuyển mềm trong cùng tài liệu chứ không nạp cứng. */
async function realProducts(request: APIRequestContext) {
  const res = await request.get(`http://localhost:${process.env.E2E_API_PORT ?? 3111}/api/products?limit=12`);
  expect(res.ok(), 'API e2e trả danh sách sản phẩm').toBe(true);
  const items = ((await res.json()) as { data: { slug: string; name: string }[] }).data;
  expect(items.length).toBeGreaterThanOrEqual(6);
  return items;
}

async function mockWorld(page: Page, api: MockApi, request: APIRequestContext) {
  const items = await realProducts(request);
  const cards = items.map((p, i) => ({
    id: `tap-${i}`, slug: p.slug, brand: 'Tubu', name: p.name, thumbnail: null, basePrice: 100_000 + i, salePrice: null, isFeatured: false, inStock: true,
  }));
  const pageOf = (data: typeof cards) => ({ data, meta: { page: 1, limit: data.length, total: data.length } });
  api.get('/home', { ...HOME_PUBLIC, bestSellers: pageOf(cards.slice(0, 6)), featured: pageOf(cards), newest: pageOf(cards.slice(6)) });
  api.get('/products', pageOf(cards));
  api.get('/categories', [{ id: 'c-tay', parentId: null, name: 'Tẩy rửa sinh học', slug: 'tay-rua-sinh-hoc', image: null, sortOrder: 1, productCount: 4 }]);
  api.get('/brands', [{ brand: 'Tubu', count: 3 }]);
  api.get('/flash-sales/upcoming', []);
  api.allowUnmocked('GET /products/:slug', 'GET /products/:slug/reviews', 'GET /products/best-sellers', 'POST /events');
  await page.route(isImage, (r) => r.fulfill({ contentType: 'image/png', body: IMAGE_PNG }));
}

/** Ghi lại các lượt tải trước, và làm chúng chậm lại để cú chạm chắc chắn rơi vào lúc đang tải trước. */
async function watchPrefetch(page: Page) {
  const seen: string[] = [];
  page.on('request', (r) => {
    if (isPrefetch(r)) seen.push(new URL(r.url()).pathname);
  });
  await page.route(isRsc, async (route) => {
    if (isPrefetch(route.request())) await new Promise((resolve) => setTimeout(resolve, PREFETCH_DELAY_MS));
    await route.continue().catch(() => {});
  });
  return seen;
}

async function openHome(page: Page) {
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('body[data-hydrated]')).toHaveCount(1, { timeout: 20_000 });
  await page.evaluate(() => ((window as { __doc?: number }).__doc = 1));
}

const sameDocument = (page: Page) => page.evaluate(() => (window as { __doc?: number }).__doc === 1);

async function expectCatalog(page: Page) {
  await expect(page).toHaveURL((u) => u.pathname === '/san-pham', { timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Xem tất cả sản phẩm' })).toBeVisible({ timeout: 15_000 });
}

async function expectHome(page: Page) {
  await expect(page).toHaveURL((u) => u.pathname === '/', { timeout: 15_000 });
  await expect(page.locator('[data-home-block="search"]')).toBeVisible({ timeout: 15_000 });
}

/** Chạm một món ở Trang chủ rồi chờ đúng trang của món đó. */
async function tapProduct(page: Page, nth: number) {
  const link = page.locator('main a[href^="/san-pham/"]:visible').nth(nth);
  const path = new URL((await link.getAttribute('href'))!, 'http://x').pathname;
  await link.tap();
  await expect(page).toHaveURL((u) => u.pathname === path, { timeout: 15_000 });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 15_000 });
}

/** Hàng đợi còn chạy: từ lúc này vẫn có lượt tải trước mới. Chờ ít hơn 15 giây (`NAV_WAIT_MS`), vì hàng đợi bị khoá cũng tự nhả ở mốc đó. */
async function expectQueueRuns(seen: string[], from: number, when: string) {
  await expect.poll(() => seen.length, { message: `${when}: hàng đợi tải trước còn chạy`, timeout: 12_000 }).toBeGreaterThan(from);
}

test.describe('Chạm ở Trang chủ trong lúc web tải trước các trang khác', () => {
  test.beforeEach(async ({ page, api, request }) => {
    test.setTimeout(90_000);
    await mockWorld(page, api, request);
  });

  test('vừa mở Trang chủ đã chạm Danh mục, về Trang chủ rồi chạm lại: trang hiện cả hai lần', async ({ page }) => {
    const seen = await watchPrefetch(page);
    await openHome(page);
    await tab(page, 'Danh mục').tap();
    await expectCatalog(page);
    // Đổi tab gốc không thêm mục lịch sử, nên về bằng tab Trang chủ chứ không bằng Back.
    await tab(page, 'Trang chủ').tap();
    await expectHome(page);
    await tab(page, 'Danh mục').tap();
    await expectCatalog(page);
    expect(await sameDocument(page), 'chuyển trang mềm, không nạp lại cả trang').toBe(true);
    await expectQueueRuns(seen, seen.length, 'ở Danh mục');
  });

  test('vừa mở Trang chủ đã chạm một món, Back rồi chạm món khác: trang món hiện cả hai lần', async ({ page }) => {
    const seen = await watchPrefetch(page);
    await openHome(page);
    await tapProduct(page, 0);
    await page.goBack();
    await expectHome(page);
    await tapProduct(page, 1);
    expect(await sameDocument(page), 'chuyển trang mềm, không nạp lại cả trang').toBe(true);
    await page.goBack();
    await expectHome(page);
    await expectQueueRuns(seen, seen.length, 'sau hai lần Back');
  });

  test('chạm đúng lúc một trang đang tải trước dở, Back rồi chạm Danh mục: trang vẫn hiện', async ({ page }) => {
    const seen = await watchPrefetch(page);
    await openHome(page);
    await expectQueueRuns(seen, 0, 'Trang chủ vừa yên');
    await tapProduct(page, 0);
    await page.goBack();
    await expectHome(page);
    await tab(page, 'Danh mục').tap();
    await expectCatalog(page);
  });

  test('mất mạng lúc đang tải trước, có mạng lại: chạm vẫn ra trang, hàng đợi vẫn chạy', async ({ page }) => {
    const seen = await watchPrefetch(page);
    const drop = (route: Route) => route.abort('internetdisconnected');
    await page.route(isRsc, drop);
    await openHome(page);
    await expectQueueRuns(seen, 0, 'lượt đầu bị rớt mạng');
    await expectQueueRuns(seen, seen.length, 'lượt rớt mạng không chặn lượt sau');
    await expectHome(page);
    await page.unroute(isRsc, drop);
    await expectQueueRuns(seen, seen.length, 'có mạng lại');
    await tapProduct(page, 0);
    await page.goBack();
    await expectHome(page);
    await tab(page, 'Danh mục').tap();
    await expectCatalog(page);
  });
});
