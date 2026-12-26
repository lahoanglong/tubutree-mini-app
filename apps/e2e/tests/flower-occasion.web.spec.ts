import type { Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from './support/mock-api';

/**
 * Trang hoa theo dịp `/hoa-tuoi/<dịp>` ở 375 px. Máy chủ Next đọc `scripts/flower-occasion-fixture-api.mjs` (cách chạy ở đầu tệp đó); Next đọc API khác
 * thì cả tệp bỏ qua. Có FLOWER_OCCASION_SHOTS_DIR thì chụp trang chia buồn và trang sinh nhật vào thư mục đó.
 */
const fx = JSON.parse(readFileSync(join(__dirname, 'support/flower-occasion-fixture.json'), 'utf8')) as { config: Record<string, unknown> };
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const SHOTS_DIR = process.env.FLOWER_OCCASION_SHOTS_DIR;
const FIRST = 'bo-hoa-mau-1';
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="#e4e6df"/><circle cx="200" cy="210" r="90" fill="#fbfbf8"/><rect x="194" y="300" width="12" height="150" fill="#5d6f57"/></svg>';

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.evaluate(async () => {
    for (let y = 0; y < document.body.scrollHeight; y += 500) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 60));
    }
    window.scrollTo(0, 0);
  });
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.jpg`, type: 'jpeg', quality: 80 });
  await page.screenshot({ path: `${SHOTS_DIR}/${name}-full.jpg`, type: 'jpeg', quality: 70, fullPage: true });
}

test.beforeEach(async ({ page, api, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'khổ điện thoại 375 px');
  const own = await request.get(`${API}/products/${FIRST}`).catch(() => null);
  test.skip(!own?.ok(), 'Next không đọc API giả flower-occasion-fixture-api.mjs (xem đầu tệp đó)');
  await page.setViewportSize({ width: 375, height: 812 });
  api.get('/config/public', fx.config);
  api.get(`/products/${FIRST}`, await own!.json());
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.get(`/products/${FIRST}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [] });
  api.allowUnmocked(
    'GET /config/time',
    'GET /products',
    'GET /products/:slug/related',
    'GET /products/:slug/bought-together',
    'GET /products/for-you',
    'GET /products/:slug/reviews/can-review',
    'GET /products/:slug/stock',
    'GET /articles/for-product/:slug',
    'GET /clips',
    'GET /affiliate/me',
    'POST /affiliate/touch',
    'POST /coupons/preview',
    'GET /coupons/available',
    'GET /me/wishlist/ids',
    'POST /events',
    'POST /events/web',
  );
  // Nhãn "N" của `next dev` nằm đè lên nút giỏ ở thanh đáy trang món; bản build không có nhãn này.
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = 'nextjs-portal { display: none !important; }';
      document.head.append(style);
    });
  });
  await page.route(/images\.e2e-flower\.test/, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG }));
});

test('từ trang sinh nhật: mở mẫu hoa, thêm vào giỏ, thấy món trong giỏ', async ({ page }) => {
  test.setTimeout(150_000);
  const res = await page.goto('/hoa-tuoi/sinh-nhat');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hoa sinh nhật');
  await expect(page.getByTestId('occasion-price')).toHaveText('Giá từ 350.000đ đến 1.800.000đ');
  await expect(page.locator('.fz-grid > li')).toHaveCount(24);
  await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', /\/hoa-tuoi\/sinh-nhat$/);
  expect(await noHorizontalScroll(page)).toBe(true);
  await shoot(page, 'sinh-nhat-375');

  await page.locator(`.fz-grid a[href="/san-pham/${FIRST}"]`).click();
  await page.waitForURL(`**/san-pham/${FIRST}`, { timeout: 60_000 });
  const add = page.locator('[data-testid="pdp-add-to-cart"]:visible').first();
  await expect(add).toBeEnabled({ timeout: 30_000 });
  await add.click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('tubu.guestCart.v1')), { timeout: 10_000 }).toContain(FIRST);
  await page.locator('a[aria-label="Xem giỏ hàng"]:visible').first().click();
  await page.waitForURL('**/gio-hang', { timeout: 60_000 });
  await expect(page.getByTestId('guest-cart')).toContainText('Bó hoa mẫu 1', { timeout: 15_000 });
});

test('trang chia buồn: trang nghiêm, không tràn ngang, không dải mời mở Mini App', async ({ page }) => {
  test.setTimeout(90_000);
  const res = await page.goto('/hoa-tuoi/chia-buon');
  expect(res?.status()).toBe(200);
  const main = page.getByTestId('flower-occasion');
  await expect(main).toHaveClass(/fz-solemn/);
  await expect(main.locator('.fz-grid > li')).toHaveCount(9);
  // Vào thẳng trang (không đi từ /hoa-tuoi) vẫn phải có flower-zone.css: lưới hai cột và bảng màu trang nghiêm.
  await expect(main).toHaveCSS('background-color', 'rgb(248, 248, 246)');
  expect(await main.locator('.fz-grid').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(2);
  await expect(main.getByText('Chỉ giao TP.HCM').first()).toBeVisible();
  expect(await main.innerText()).not.toMatch(/chúc|mừng|ưu đãi|khuyến mãi|giảm giá|vòng quay|hoả tốc|!/i);
  await expect(page.getByText('Tích điểm Xanh')).toHaveCount(0);
  expect(await noHorizontalScroll(page)).toBe(true);
  await shoot(page, 'chia-buon-375');
  const card = main.locator('details').nth(1);
  await card.locator('summary').click();
  await expect(card.locator('p')).toBeVisible();
});

test('?dip= sang trang dịp bằng một 301; dịp thiếu mẫu giữ trang lọc và trang riêng trả 404', async ({ page }) => {
  test.setTimeout(90_000);
  const get = (path: string) => page.request.get(path, { maxRedirects: 0 });
  // `next dev` dịch trang ở lượt đầu, lâu hơn hạn hỏi của middleware (1,5 giây); lượt hỏi hỏng được thử lại sau 10 giây.
  expect((await get('/hoa-tuoi/sinh-nhat')).status()).toBe(200);
  await expect.poll(async () => (await get('/hoa-tuoi?dip=sinh-nhat')).status(), { timeout: 30_000 }).toBe(301);
  const moved = await get('/hoa-tuoi?dip=sinh-nhat&utm_source=zalo');
  expect(moved.status()).toBe(301);
  expect(moved.headers().location).toMatch(/\/hoa-tuoi\/sinh-nhat\?utm_source=zalo$/);
  expect(moved.headers()['cache-control']).toBe('public, max-age=60, s-maxage=60');
  expect((await get('/hoa-tuoi?dip=sinh-nhat&trang=2')).status()).toBe(200);
  expect((await get('/hoa-tuoi?dip=khai-truong')).status()).toBe(200);
  for (const dip of ['khai-truong', 'tet', 'la-hoac']) expect((await get(`/hoa-tuoi/${dip}`)).status(), dip).toBe(404);
});

test('thẻ hoa đầu bắt đầu trong 300 px (390) và 320 px (1440); chọn loại hoa qua nút gập; nháp thiệp vẫn lưu', async ({ page }) => {
  test.setTimeout(120_000);
  for (const [width, max] of [[390, 300], [1440, 320]] as const) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ['/hoa-tuoi', '/hoa-tuoi/sinh-nhat', '/hoa-tuoi/chia-buon']) {
      await page.goto(path);
      // Câu giờ giao dài ra sau hydrate ("hoả tốc" chỉ có ở bản đã biết giờ): đo trước đó sẽ ra số thấp hơn khách thấy.
      if (!path.endsWith('chia-buon')) await expect(page.getByTestId('zone-delivery-notes')).toContainText('hoả tốc', { timeout: 15_000 });
      const top = await page.locator('.fz-grid').first().evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
      expect(top, `${path} ở ${width}`).toBeLessThanOrEqual(max);
      expect(await noHorizontalScroll(page), `${path} ở ${width}`).toBe(true);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/hoa-tuoi');
  const kinds = page.getByTestId('flower-kinds');
  await kinds.locator('summary').click();
  await kinds.getByRole('link', { name: /Bó hoa/ }).click();
  await page.waitForURL('**/hoa-tuoi?loai=bo-hoa', { timeout: 60_000 });
  await expect(kinds.locator('summary')).toHaveText('Bó hoa');
  await expect(kinds.locator('a').first()).toBeHidden();

  const form = page.locator('.fz-compose form');
  await form.getByLabel('Tên người nhận hoa').fill('Người nhận mẫu');
  await form.getByLabel('Số điện thoại người nhận').fill('0900000001');
  const nextWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  await form.getByLabel('Ngày giao').fill(nextWeek);
  await form.locator('.fz-slot').first().click();
  await form.getByRole('button', { name: 'Lưu thông tin giao hoa' }).click();
  await expect(form.getByRole('status').filter({ hasText: 'Đã lưu' })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('tubu.flower.draft'))).toContain('Người nhận mẫu');
});

test('tấm Loại hoa và tấm tìm: Escape hoặc chạm ra ngoài là đóng; chọn loại bằng bàn phím vẫn giữ tiêu điểm', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/hoa-tuoi');
  await expect(page.getByTestId('zone-delivery-notes')).toContainText('hoả tốc', { timeout: 15_000 });
  const kinds = page.getByTestId('flower-kinds');
  const button = kinds.locator('summary');
  const input = page.getByTestId('zone-search').locator('input');

  await button.click();
  await expect(kinds).toHaveAttribute('open');
  await page.keyboard.press('Escape');
  await expect(kinds).not.toHaveAttribute('open');
  await button.click();
  await input.click();
  await expect(kinds).not.toHaveAttribute('open');
  await expect(page.getByTestId('zone-search-hints')).toBeVisible();

  await input.fill('hoa hong');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('zone-search-hints')).toHaveCount(0);
  await expect(input).toHaveValue('hoa hong');

  await button.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForURL('**/hoa-tuoi?loai=*', { timeout: 60_000 });
  await expect(kinds).not.toHaveAttribute('open');
  await expect(button).toBeFocused();
});

test('chip dịp ở trang Hoa tươi dẫn thẳng tới trang dịp; "Xem thêm mẫu" sang trang hai', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/hoa-tuoi');
  await page.locator('.fz-filters a[href="/hoa-tuoi/sinh-nhat"]').click();
  await page.waitForURL('**/hoa-tuoi/sinh-nhat', { timeout: 60_000 });
  await page.getByRole('link', { name: 'Xem thêm mẫu' }).click();
  await page.waitForURL('**/hoa-tuoi?dip=sinh-nhat&trang=2', { timeout: 60_000 });
  await expect(page.locator('.fz-grid > li')).toHaveCount(6);
});
