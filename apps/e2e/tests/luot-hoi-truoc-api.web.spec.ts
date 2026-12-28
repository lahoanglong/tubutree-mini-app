import { test, expect } from '@playwright/test';

/**
 * Khách chưa đăng nhập mở trang món: web và API khác nguồn, nên GET mang header riêng bị trình duyệt hỏi trước (OPTIONS).
 * Cần API thật (không mock: page.route tự trả lời lượt hỏi trước). Playwright không báo OPTIONS qua sự kiện của trang nên đọc qua CDP.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;

test('trang món lúc chưa đăng nhập: GET tới API không bị hỏi trước', async ({ page, request }) => {
  const list = (await (await request.get(`${API}/products?limit=1`)).json()) as { data: { slug: string; name: string }[] };
  const product = list.data[0]!;

  const gets: string[] = [];
  const preflights: string[] = [];
  const cdp = await page.context().newCDPSession(page);
  cdp.on('Network.requestWillBeSent', ({ request: r }) => {
    if (!r.url.startsWith(API)) return;
    if (r.method === 'GET') gets.push(r.url);
    if (r.method === 'OPTIONS' && r.headers['Access-Control-Request-Method'] === 'GET') preflights.push(r.url);
  });
  await cdp.send('Network.enable');

  await page.goto(`/san-pham/${product.slug}`, { waitUntil: 'networkidle' });
  const suggest = page.waitForResponse((r) => r.url().startsWith(`${API}/search/suggest`));
  await page.getByRole('combobox').first().fill(product.name.slice(0, 4));
  await suggest;

  expect(gets.length, 'trang phải thật sự gọi GET tới API').toBeGreaterThan(0);
  expect(preflights).toEqual([]);
});
