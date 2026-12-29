import type { Page } from '@playwright/test';
import { onlyLineQuantity } from './support/guest-lines';
import { expect, publicConfig, test, type MockApi } from './support/mock-api';

/**
 * Khách đang mua dở bị đưa tới /dang-nhap: có nút "Mua không cần đăng nhập" về thanh toán, món còn nguyên. Tự mở trang đăng nhập hay cờ tắt thì không có nút.
 * Mọi lời gọi API đi qua mock. Tự đặt khổ màn nên chỉ chạy ở project Web Customer Mobile (MOBILE_ONLY_WEB). Đặt LOGIN_GUEST_BUY_SHOTS_DIR để chụp ảnh.
 */
const SHOTS = process.env.LOGIN_GUEST_BUY_SHOTS_DIR;
const CART_KEY = 'tubu.guestCart.v1';
const SLUG = 'nuoc-rua-chen-thu';
const VARIATION = 'v-thu-500ml';
const NAME = 'Nước rửa chén thử';
const PRICE = 68_000;
const FEE = 19_000;

const PRODUCT = {
  id: 'p-thu',
  slug: SLUG,
  name: NAME,
  brand: 'Tubu',
  thumbnail: null,
  images: [],
  basePrice: PRICE,
  variations: [{ id: VARIATION, name: '500ml', sku: 'THU-500', attributes: {}, retailPrice: PRICE, salePrice: null, stock: 9 }],
};

function mockShop(api: MockApi, over: Record<string, unknown> = {}): void {
  api.get('/config/public', {
    ...publicConfig(),
    emailLoginConfigured: true,
    googleLoginConfigured: true,
    phoneLoginConfigured: true,
    loginZaloFirst: true,
    newCustomer: { welcomeVoucher: { amount: 70_000, minOrder: 199_000 } },
    webGuestCartEnabled: true,
    webGuestCheckoutEnabled: true,
    ...over,
  });
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.get(`/products/${SLUG}`, PRODUCT);
  api.get('/geo/provinces', []);
  api.get('/geo/communes', []);
  api.post('/checkout/guest/quote', ({ call }) => {
    const quantity = onlyLineQuantity(call.body, VARIATION);
    const subtotal = PRICE * quantity;
    return {
      flashNotice: false,
      blockedPaymentMethods: {},
      codMax: 500_000,
      subtotal,
      discount: 0,
      comboDiscount: 0,
      shippingFee: FEE,
      total: subtotal + FEE,
      items: [{ id: VARIATION, variationId: VARIATION, productName: NAME, variationName: '500ml', slug: SLUG, thumbnail: null, unitPrice: PRICE, quantity, total: subtotal }],
    };
  });
  api.allowUnmocked('POST /affiliate/touch', 'GET /products', 'POST /checkout/guest/cart-quote', 'GET /dang-nhap');
}

/** Ghi một lần cho mỗi tab: tải trang kế tiếp không được dựng lại thứ khách vừa đổi. */
async function seed(page: Page, area: 'localStorage' | 'sessionStorage', key: string, value: unknown): Promise<void> {
  await page.addInitScript(
    ([a, k, v]) => {
      if (sessionStorage.getItem(`seeded:${k}`)) return;
      sessionStorage.setItem(`seeded:${k}`, '1');
      (a === 'localStorage' ? localStorage : sessionStorage).setItem(k!, v!);
    },
    [area, key, JSON.stringify(value)],
  );
}
const seedCart = (page: Page) => seed(page, 'localStorage', CART_KEY, [{ variationId: VARIATION, slug: SLUG, quantity: 2, addedAt: 1 }]);

const buyButton = (page: Page) => page.getByRole('button', { name: 'Mua không cần đăng nhập' });
const cartOf = (page: Page) =>
  page.evaluate((k) => (JSON.parse(localStorage.getItem(k) ?? '[]') as { variationId: string; quantity: number }[]).map((l) => [l.variationId, l.quantity]), CART_KEY);

for (const [width, height] of [[360, 640], [1280, 800]] as const) {
  test.describe(`/dang-nhap lối mua không cần đăng nhập ở ${width}px`, () => {
    test.use({ viewport: { width, height } });

    test('từ trang món: nút nằm trong màn đầu, cao 44px, không tràn ngang; bấm thì sang thanh toán với đúng món và số lượng', async ({ page, api }) => {
      mockShop(api);
      await seed(page, 'sessionStorage', 'tubu_pending_add', { variationId: VARIATION, quantity: 3, buyNow: true, slug: SLUG, maxQty: 9, at: Date.now() });
      await page.goto(`/dang-nhap?returnTo=${encodeURIComponent(`/san-pham/${SLUG}`)}`);
      const buy = buyButton(page);
      await expect(buy).toBeVisible({ timeout: 30_000 });
      const box = (await buy.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.y + box.height, 'thấy ngay, không phải cuộn').toBeLessThanOrEqual(height);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/login-guest-buy-${width}.png`, fullPage: true });

      await buy.click();
      await page.waitForURL('**/thanh-toan', { timeout: 30_000 });
      await expect(page.getByTestId('guest-checkout')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('guest-checkout')).toContainText(NAME);
      expect(await cartOf(page)).toEqual([[VARIATION, 3]]);
      expect(await page.evaluate(() => sessionStorage.getItem('tubu_pending_add'))).toBeNull();
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/checkout-after-${width}.png`, fullPage: true });
    });

    test('từ giỏ: bấm thì sang thanh toán, giỏ còn nguyên', async ({ page, api }) => {
      mockShop(api);
      await seedCart(page);
      await page.goto('/dang-nhap?returnTo=%2Fgio-hang');
      await buyButton(page).click({ timeout: 30_000 });
      await page.waitForURL('**/thanh-toan', { timeout: 30_000 });
      await expect(page.getByTestId('guest-checkout')).toBeVisible({ timeout: 30_000 });
      expect(await cartOf(page)).toEqual([[VARIATION, 2]]);
    });

    test('tự mở trang đăng nhập, hoặc cờ mua không đăng nhập tắt: không có nút dù giỏ còn món', async ({ page, api }) => {
      mockShop(api);
      await seedCart(page);
      await page.goto('/dang-nhap');
      await expect(page.getByTestId('login-benefit')).toBeVisible({ timeout: 30_000 });
      await expect(buyButton(page)).toHaveCount(0);

      mockShop(api, { webGuestCheckoutEnabled: false });
      await page.goto('/dang-nhap?returnTo=%2Fthanh-toan');
      await expect(page.getByTestId('login-benefit')).toBeVisible({ timeout: 30_000 });
      await expect(buyButton(page)).toHaveCount(0);
    });
  });
}
