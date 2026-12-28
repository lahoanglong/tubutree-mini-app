import { mkdirSync } from 'node:fs';
import { test, expect, publicConfig } from './support/mock-api';

/** Thanh toán không đăng nhập: điền đủ địa chỉ thì thấy ngày giao dự kiến và dải cam kết cạnh tổng tiền, ô nhập không bị đẩy. */

const SHOTS_DIR = process.env.CHECKOUT_ETA_SHOTS_DIR;
const PIXEL = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2248%22 height=%2248%22%3E%3C/svg%3E';
const PRODUCT = {
  id: 'p-eta', slug: 'gce-nrc', brand: 'Tubu', name: 'Nước rửa chén bồ hòn', shortDesc: '', description: '', images: [PIXEL], thumbnail: PIXEL,
  basePrice: 89_000, salePrice: null, certifications: [],
  variations: [{ id: 'v-eta', sku: 'GCEETA', name: 'Chai 500ml', attributes: {}, retailPrice: 89_000, salePrice: null, stock: 20 }],
};

for (const size of [{ width: 360, height: 780 }, { width: 1280, height: 900 }]) {
  test(`${size.width}: báo giá xong thấy ngày giao và dải cam kết`, async ({ page, api }) => {
    api.get('/config/public', {
      ...publicConfig(), webGuestCartEnabled: true, webGuestCheckoutEnabled: true, shippingEta: { minDays: 2, maxDays: 4 },
      checkoutTrustStrip: true, returnWindowDays: 7, support: { hotline: '0900000111', email: null, zaloOaName: null },
    });
    api.get('/flash-sales/active', []);
    api.get('/flash-sales/upcoming', []);
    api.get('/geo/provinces', [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }]);
    api.get('/geo/communes', [{ code: '84_VN79_001', name: 'Bến Nghé' }]);
    api.get(`/products/${PRODUCT.slug}`, PRODUCT);
    api.post('/checkout/guest/quote', ({ call }) => {
      const full = !!(call.body as { address?: unknown }).address;
      return {
        subtotal: 89_000, discount: 0, comboDiscount: 0, total: full ? 119_000 : null, shippingFee: full ? 30_000 : null, shipTo: null,
        shippingEstimate: 30_000, totalEstimate: 119_000, blockedPaymentMethods: {}, codMax: 900_000, flashNotice: false,
        items: [{ id: 'q-1', variationId: 'v-eta', productName: PRODUCT.name, variationName: 'Chai 500ml', slug: PRODUCT.slug, thumbnail: PIXEL, unitPrice: 89_000, quantity: 1, total: 89_000 }],
        shipments: [{ itemIds: ['q-1'], fulfiller: { kind: 'TUBU', storefrontId: null, name: 'Tubu Tree' }, shippingFee: 30_000 }],
      };
    });
    await page.addInitScript((v) => localStorage.setItem('tubu.guestCart.v1', v), JSON.stringify([{ variationId: 'v-eta', slug: PRODUCT.slug, quantity: 1, addedAt: 1 }]));
    await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);
    await page.setViewportSize(size);
    await page.goto('/thanh-toan');
    const root = page.getByTestId('guest-checkout');
    await expect(root).toBeVisible({ timeout: 60_000 });

    const eta = root.getByText('Giao dự kiến', { exact: true });
    const strip = root.locator('[data-ds="checkout-trust-strip"]');
    await expect(strip).toBeVisible();
    await expect(eta).toHaveCount(0);

    await root.getByLabel('Họ tên người nhận').fill('An');
    await root.getByLabel('Số điện thoại', { exact: true }).fill('0900000001');
    await root.getByLabel('Tỉnh/Thành phố').click();
    await page.getByRole('option', { name: 'TP. Hồ Chí Minh' }).click();
    await page.getByRole('option', { name: 'Bến Nghé' }).click();
    await expect(root.getByLabel('Phường/Xã')).toContainText('Bến Nghé');
    const street = root.getByLabel('Số nhà, tên đường');
    await street.scrollIntoViewIfNeeded();
    const docY = () => street.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    const before = await docY();
    await street.fill('1 Lê Lợi');

    await expect(eta).toBeVisible({ timeout: 20_000 });
    await expect(root.getByText(/^\d{2}\/\d{2} – \d{2}\/\d{2}$/)).toBeVisible();
    expect(await docY()).toBe(before);
    const total = await page.getByTestId('guest-total').boundingBox();
    expect((await strip.boundingBox())!.y).toBeGreaterThan(total!.y);
    expect((await strip.locator('a').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (SHOTS_DIR) {
      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.screenshot({ path: `${SHOTS_DIR}/eta-${size.width}.png`, fullPage: true });
    }
  });
}
