import type { Page, TestInfo } from '@playwright/test';
import { test, expect, publicConfig, type MockApi } from './support/mock-api';
import { assertProductOnCi, singleVariationProduct } from './support/pdp-product';

/**
 * Khoá `checkout.ordering_paused` (`orderingPaused` trong cấu hình công khai): trang sản phẩm, giỏ và thanh toán ở hai trạng thái.
 * Ảnh trước (tắt) và sau (bật) ở 360/390/1440 đính vào báo cáo Playwright.
 */

const API_ORIGIN = `http://localhost:${process.env.E2E_API_PORT}`;
const SIZES = [
  { width: 360, height: 780 },
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];
const NOTICE = 'Tubu Tree đang nhận tư vấn, chưa nhận đặt hàng trên web.';
const PROVINCE = { code: '84_VN79', name: 'TP. Hồ Chí Minh' };
const WARD = { code: '84_VN7901', name: 'Phường Bến Thành' };

const CLOSED_NOTICE = 'Tubu Tree chưa nhận đặt hàng trên web. Bạn xem sản phẩm và chọn nơi mua nhé.';

interface Detail {
  id: string;
  slug: string;
  name: string;
  thumbnail: string | null;
  variations: { id: string; name: string; retailPrice: number; salePrice: number | null; stock: number }[];
}

function mockShop(api: MockApi, d: Detail, paused: boolean): void {
  const v = d.variations[0]!;
  const unit = v.salePrice ?? v.retailPrice;
  api.get('/config/public', {
    ...publicConfig(),
    freeshipThreshold: 199000,
    webGuestCartEnabled: true,
    webGuestCheckoutEnabled: true,
    support: { hotline: '0984 606 774', email: null, zaloOaName: null },
    ...(paused ? { orderingPaused: true } : {}),
  });
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.get(`/products/${d.slug}`, d);
  api.get(`/products/${d.slug}/related`, []);
  api.get(`/products/${d.slug}/bought-together`, []);
  api.get('/products/for-you', []);
  api.get(`/products/${d.slug}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [] });
  api.get('/geo/provinces', [PROVINCE]);
  api.get('/geo/communes', [WARD]);
  api.post('/checkout/guest/quote', {
    flashNotice: false,
    blockedPaymentMethods: {},
    codMax: 500000,
    subtotal: unit,
    discount: 0,
    comboDiscount: 0,
    shippingFee: 19000,
    total: unit + 19000,
    items: [{ id: v.id, variationId: v.id, productName: d.name, variationName: v.name, slug: d.slug, thumbnail: d.thumbnail, unitPrice: unit, quantity: 1, total: unit }],
  });
  api.allowUnmocked('GET /affiliate/me', 'GET /products/:slug/reviews/can-review', 'POST /coupons/preview', 'GET /coupons/available', 'POST /affiliate/touch', 'GET /me/wishlist/ids', 'GET /products', 'GET /dang-nhap', 'GET /checkout/shipping-estimate');
}

async function seedGuestCart(page: Page, d: Detail): Promise<void> {
  const line = { variationId: d.variations[0]!.id, slug: d.slug, quantity: 1, addedAt: 1 };
  await page.addInitScript((value) => localStorage.setItem('tubu.guestCart.v1', value), JSON.stringify([line]));
  await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);
}

async function shoot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await testInfo.attach(name, { body: await page.screenshot({ type: 'jpeg', quality: 70, fullPage: true }), contentType: 'image/jpeg' });
}

for (const paused of [false, true]) {
  test(`tạm ngưng đặt hàng ${paused ? 'bật' : 'tắt'}: sản phẩm, giỏ, thanh toán`, async ({ page, api, request }, testInfo) => {
    test.setTimeout(150_000);
    const p = await singleVariationProduct(request, 50, 1);
    assertProductOnCi(p, 'sản phẩm một phân loại còn hàng');
    test.skip(!p, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
    const res = await request.get(`${API_ORIGIN}/api/products/${encodeURIComponent(p!.slug)}`);
    const d = (await res.json()) as Detail;
    mockShop(api, d, paused);
    await seedGuestCart(page, d);
    const consult = page.locator('button:visible', { hasText: 'Nhận tư vấn' });
    const pick = page.locator('button:visible', { hasText: 'Chọn nơi mua' });
    const cartLink = page.locator('a[href="/gio-hang"]:visible');
    const closed = page.getByText(CLOSED_NOTICE).first();
    const state = paused ? 'sau' : 'truoc';
    api.get(`/products/${d.id}/marketplace-links`, { brand: 'Tubu Tree', links: [], tiktokShopUrl: '' });

    for (const size of SIZES) {
      await page.setViewportSize(size);

      await page.goto(`/san-pham/${d.slug}`);
      const add = page.locator('[data-testid="pdp-add-to-cart"]:visible');
      if (paused) {
        await expect(pick.first()).toBeVisible({ timeout: 30_000 });
        await expect(page.getByText(NOTICE).first()).toBeVisible();
        await expect(add).toHaveCount(0);
        await expect(cartLink).toHaveCount(0);
        await expect(page.getByText(/Mua ngay|Định kỳ/).filter({ visible: true })).toHaveCount(0);
      } else {
        await expect(add.first()).toBeEnabled({ timeout: 30_000 });
        await expect(pick).toHaveCount(0);
      }
      await shoot(page, testInfo, `${state}-san-pham-${size.width}`);
      if (paused) {
        await pick.first().click();
        const shopee = page.getByRole('dialog').getByRole('link', { name: /Shopee/ });
        await expect(shopee).toHaveAttribute('href', 'https://shopee.vn/tubu.tree');
        await expect(shopee).toHaveAttribute('rel', 'noopener noreferrer');
        await expect(page.getByRole('dialog').getByRole('link', { name: /TikTok/ })).toHaveCount(0);
        await shoot(page, testInfo, `sau-ngan-chon-${size.width}`);
      }

      await page.goto('/gio-hang');
      const toCheckout = page.locator('a[href="/thanh-toan"]:visible');
      if (paused) {
        await expect(closed).toBeVisible({ timeout: 30_000 });
        await expect(toCheckout).toHaveCount(0);
      } else {
        await expect(page.getByTestId('cart-line').filter({ hasText: d.name })).toBeVisible({ timeout: 30_000 });
        await expect(toCheckout.first()).toBeVisible();
      }
      await shoot(page, testInfo, `${state}-gio-${size.width}`);

      await page.goto('/thanh-toan');
      const place = page.locator('button:visible', { hasText: /^Đặt hàng/ });
      if (paused) {
        await expect(closed).toBeVisible({ timeout: 30_000 });
        await expect(place).toHaveCount(0);
      } else {
        await expect(place.first()).toBeVisible({ timeout: 30_000 });
        await expect(consult).toHaveCount(0);
      }
      await shoot(page, testInfo, `${state}-thanh-toan-${size.width}`);
    }

    if (paused) expect(api.callsTo('POST', '/checkout/guest/orders')).toHaveLength(0);
  });
}

test('tạm ngưng đặt hàng bật: ADMIN vẫn thấy nút mua, giỏ và dải chế độ thử', async ({ page, api, request }, testInfo) => {
  test.setTimeout(150_000);
  const p = await singleVariationProduct(request, 50, 1);
  assertProductOnCi(p, 'sản phẩm một phân loại còn hàng');
  test.skip(!p, 'DB e2e chưa có sản phẩm một phân loại còn hàng');
  const res = await request.get(`${API_ORIGIN}/api/products/${encodeURIComponent(p!.slug)}`);
  const d = (await res.json()) as Detail;
  mockShop(api, d, true);
  const admin = { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' };
  await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
  api.post('/auth/refresh', { accessToken: 'e2e-token', user: admin });
  api.get('/me', admin);
  api.get('/cart', { items: [], itemCount: 0, subtotal: 0 });
  api.allowUnmocked('GET /me/coupons', 'GET /me/summary', 'GET /me/wishlist/ids', 'GET /affiliate/me', 'POST /events', 'POST /events/web');

  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.goto(`/san-pham/${d.slug}`);
    await expect(page.getByText('Chế độ thử: khách chưa đặt được')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-testid="pdp-add-to-cart"]:visible').first()).toBeEnabled({ timeout: 30_000 });
    await expect(page.locator('button:visible', { hasText: 'Chọn nơi mua' })).toHaveCount(0);
    await shoot(page, testInfo, `admin-thu-san-pham-${size.width}`);
  }
});
