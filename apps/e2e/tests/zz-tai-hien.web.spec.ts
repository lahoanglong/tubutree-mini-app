import { expect, test } from './support/mock-api';
import { firstProduct } from './support/pdp-product';

/** Nháp, không gộp: ca pdp-mobile:13 chạy lại ở lượt 52472243203 vì đo phông trên tiêu đề của khung chờ vừa bị thay. */
test('tiêu đề Đánh giá của khung chờ bị thay; đo phông trên nút đã gỡ ra chuỗi rỗng', async ({ page, api, request }) => {
  const p = await firstProduct(request);
  expect(p).toBeTruthy();
  api.get('/flash-sales/active', []);
  api.get('/config/public', { freeshipThreshold: 350000, subscribeDiscountPct: 0.12 });
  api.get(`/products/${p!.slug}`, { variations: p!.variations });
  api.get(`/products/${p!.slug}/related`, []);
  api.get(`/products/${p!.slug}/bought-together`, []);
  api.get('/products/for-you', []);
  api.get('/products', { data: [], meta: { page: 1, limit: 12, total: 0 } });
  api.get(`/products/${p!.slug}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [] });
  api.get('/me/wishlist/ids', []);
  await page.addInitScript(() => {
    const seen: Element[] = [];
    (window as unknown as { __seen: Element[] }).__seen = seen;
    new MutationObserver(() => {
      const el = document.querySelector('#danh-gia-title');
      if (el && !seen.includes(el)) seen.push(el);
    }).observe(document, { childList: true, subtree: true });
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/san-pham/${p!.slug}`);
  await expect(page.getByText('Chưa có đánh giá', { exact: true })).toBeVisible();
  const seen = await page.evaluate(() =>
    (window as unknown as { __seen: Element[] }).__seen.map((el) => ({ connected: el.isConnected, font: getComputedStyle(el).fontFamily })),
  );
  console.log(`TAI-HIEN web ${JSON.stringify(seen)}`);
  expect(seen.length).toBeGreaterThan(1);
  expect(seen[0]).toEqual({ connected: false, font: '' });
  const last = seen[seen.length - 1]!;
  expect(last.connected).toBe(true);
  expect(last.font).toBe(await page.locator('body').evaluate((el) => getComputedStyle(el).fontFamily));
});
