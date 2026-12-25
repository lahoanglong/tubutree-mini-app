import type { Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, type MockApi } from './support/mock-api';
import { footerCart } from './support/cart-footer-mocks';

/**
 * Gửi giỏ cho người quen trên web ở 360 px: nút "Gửi giỏ này" ở trang giỏ và trang nhận `/gio/<mã>`. Trang nhận dựng ở máy chủ Next nên cần
 * `scripts/cart-share-fixture-api.mjs` (cách chạy ở đầu tệp đó); Next đọc API khác thì các ca đó bỏ qua. Có CART_SHARE_SHOTS_DIR thì chụp ảnh.
 */
interface Fixture {
  code: string;
  config: Record<string, unknown>;
  items: { variationId: string; quantity: number; available: number }[];
}
const fx = JSON.parse(readFileSync(join(__dirname, 'support/cart-share-fixture.json'), 'utf8')) as Fixture;
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const SHOTS_DIR = process.env.CART_SHARE_SHOTS_DIR;
const PAGE = `/gio/${fx.code}`;
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#e4e6df"/><circle cx="200" cy="200" r="110" fill="#5d6f57"/></svg>';
const user = { id: 'u1', fullName: 'Khách E2E', referralCode: 'AN123', phone: '0900000000', role: 'CUSTOMER', pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0 };

const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png`, animations: 'disabled' });
}

async function signIn(page: Page, api: MockApi): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
  api.post('/auth/refresh', { accessToken: 'e2e-token', user });
  api.get('/me', user);
  api.get('/me/coupons', []);
  api.get('/cart', footerCart({ lines: 2 }));
}

test.beforeEach(async ({ page, api }, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'khổ điện thoại 360 px');
  await page.setViewportSize({ width: 360, height: 740 });
  api.get('/config/public', fx.config);
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.allowUnmocked(
    'GET /config/time',
    'GET /products',
    'GET /products/:slug',
    'GET /products/for-you',
    'GET /products/:slug/bought-together',
    'GET /me/wishlist/ids',
    'GET /affiliate/me',
    'POST /affiliate/touch',
    'GET /checkout/shipping-estimate',
    'POST /coupons/preview',
    'GET /coupons/available',
    'POST /events',
    'POST /events/web',
  );
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (t: string) => ((window as unknown as { __copied: string }).__copied = t, Promise.resolve()) },
    });
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = 'nextjs-portal { display: none !important; }';
      document.head.append(style);
    });
  });
  await page.route(/images\.e2e-cart-share\.test/, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: SVG }));
});

test('trang giỏ: "Gửi giỏ này" chép link ngắn, thân gửi đi chỉ có mã phân loại và số lượng', async ({ page, api }) => {
  await signIn(page, api);
  api.post('/cart-shares', { code: fx.code, expiresAt: new Date().toISOString() });
  await page.goto('/gio-hang');
  const button = page.getByRole('button', { name: 'Gửi giỏ này' });
  await expect(button).toBeVisible({ timeout: 30_000 });
  const box = (await button.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  await button.click();
  await expect(page.getByText('Đã chép link. Bạn dán vào Zalo nhé.')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __copied: string }).__copied)).toMatch(new RegExp(`/gio/${fx.code}$`));
  const [call] = api.callsTo('POST', '/cart-shares');
  expect(call!.body).toEqual({ items: footerCart({ lines: 2 }).items.map((l) => ({ variationId: l.variationId, quantity: l.quantity })) });
  expect(call!.headers['x-guest-device']).toBeTruthy();
  expect(call!.headers.authorization).toBeUndefined();
  expect(await noHorizontalScroll(page)).toBe(true);
  await shoot(page, 'web-360-gio-hang');
});

test.describe('trang nhận /gio/<mã>', () => {
  test.beforeEach(async ({ request }) => {
    const own = await request.get(`${API}/cart-shares/${fx.code}`).catch(() => null);
    test.skip(!own?.ok(), 'Next không đọc API giả cart-share-fixture-api.mjs (xem đầu tệp đó)');
  });

  test('khách chưa đăng nhập: thấy món và giá, món hết ghi rõ, một chạm vào giỏ khách; mở lại bấm lần nữa không nhân đôi', async ({ page }) => {
    await page.goto(PAGE);
    await expect(page.getByRole('heading', { level: 1, name: 'Giỏ hàng bạn được gửi' })).toBeVisible();
    await expect(page.getByTestId('shared-cart-line')).toHaveCount(4);
    await expect(page.locator('[data-status="OUT_OF_STOCK"]')).toContainText('Hết hàng');
    await expect(page.locator('[data-status="LOW"]')).toContainText('Chỉ thêm được 3');
    await expect(page.getByTestId('shared-cart-total')).toHaveText('403.000đ');
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'Giỏ hàng gửi bạn: 4 món');
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', new RegExp(`/gio/${fx.code}/opengraph-image`));
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    expect(await noHorizontalScroll(page)).toBe(true);
    await expect(page.getByTestId('shared-cart-add')).toBeEnabled();
    await expect(page.getByTestId('shared-cart-add')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await shoot(page, 'web-360-nhan-gio');

    const cart = () =>
      page.evaluate(() => (JSON.parse(localStorage.getItem('tubu.guestCart.v1') ?? '[]') as { variationId: string; quantity: number }[]).map((l) => [l.variationId, l.quantity]));
    const want = [['cs-v1', 2], ['cs-v2', 1], ['cs-v3', 3]];
    await page.getByTestId('shared-cart-add').click();
    await page.waitForURL('**/gio-hang');
    expect(await cart()).toEqual(want);
    await page.goto(PAGE);
    await page.getByTestId('shared-cart-add').click();
    await page.waitForURL('**/gio-hang');
    expect(await cart()).toEqual(want);

    const touch = (await page.context().cookies()).find((c) => c.name === 'tubu_ft');
    expect(JSON.parse(decodeURIComponent(touch!.value))).toMatchObject({ source: 'chia-se-gio' });
  });

  test('đã đăng nhập: gọi máy chủ thêm vào giỏ tài khoản rồi sang giỏ', async ({ page, api }) => {
    await signIn(page, api);
    api.post('/cart/shared/:code', { inCart: 3, skipped: 1 });
    await page.goto(PAGE);
    await page.getByTestId('shared-cart-add').click();
    await page.waitForURL('**/gio-hang');
    expect(api.callsTo('POST', '/cart/shared/:code').map((c) => c.path)).toEqual([`/cart/shared/${fx.code}`]);
  });

  test('link hết hạn hoặc sai: trang nói rõ, có lối xem sản phẩm', async ({ page }) => {
    await page.goto('/gio/ZZZZZZZZZZ');
    await expect(page.getByRole('heading', { level: 1, name: 'Link này không còn dùng được' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Xem sản phẩm' })).toHaveAttribute('href', '/san-pham');
    await shoot(page, 'web-360-link-hong');
  });
});
