import type { Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { test, expect, publicConfig, reply, type MockApi } from './support/mock-api';
import { serverGuestCheckoutReady, setServerGuestCheckout } from './support/guest-checkout-flag';

/**
 * "Đặt lại đơn này" ở `/don/<mã>` (cờ `web.guest_reorder_enabled`): món còn bán vào giỏ khách theo giá hôm nay, giỏ báo món hết và món đổi giá, biểu mẫu
 * thanh toán điền sẵn địa chỉ chỉ khi mở trên máy đã đặt. Layout `/don` đọc cờ đặt hàng khách ở máy chủ nên cần DB tạm; lời gọi từ trình duyệt đi qua mock.
 * Có REORDER_SHOTS_DIR thì chụp ảnh.
 */

const SHOTS_DIR = process.env.REORDER_SHOTS_DIR;
const CODE = 'TUBU2026112000077';
const NEW_CODE = 'TUBU2026122400078';
const KEY = 'R'.repeat(43);
const DEVICE = `w_${'d'.repeat(32)}`;
const PROVINCE = { code: '84_VN79', name: 'TP. Hồ Chí Minh' };
const WARD = { code: '84_VN7901', name: 'Phường Bến Thành' };
const ADDRESS = { recipient: 'Nguyễn Văn An', phone: '0912345678', province: PROVINCE.name, provinceCode: PROVINCE.code, ward: WARD.name, wardCode: WARD.code, street: '12 Lê Lợi' };
const PRICE_NOW = 150_000;
const PRICE_THEN = 120_000;

const PRODUCT = {
  id: 'p-dat-lai', slug: 'dat-lai-dau-goi', brand: 'Tubu', name: 'Dầu gội bồ kết', shortDesc: '', description: '', images: [], thumbnail: null,
  basePrice: PRICE_NOW, salePrice: null, certifications: [],
  variations: [{ id: 'v-dat-lai', sku: 'DATLAI', name: 'Chai 500ml', attributes: {}, retailPrice: PRICE_NOW, salePrice: null, stock: 20 }],
};

function setup(api: MockApi): void {
  api.get('/config/public', { ...publicConfig(), freeshipThreshold: 199000, webGuestCartEnabled: true, webGuestCheckoutEnabled: true });
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.get(`/products/${PRODUCT.slug}`, PRODUCT);
  api.get('/geo/provinces', [PROVINCE]);
  api.get('/geo/communes', [WARD]);
  api.allowUnmocked('GET /products', 'GET /products/:slug/related', 'GET /products/for-you', 'GET /affiliate/me', 'POST /affiliate/touch');
  const notFound = reply(404, { statusCode: 404, message: 'Không tìm thấy đơn hàng.' });
  api.get('/checkout/guest/orders/:code', ({ call }) =>
    call.headers['x-order-key'] !== KEY
      ? notFound
      : {
          code: CODE, status: 'DELIVERED', paymentMethod: 'COD', paymentStatus: 'PAID', createdAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
          deliveredAt: new Date(Date.now() - 2 * 86_400_000).toISOString(), statusTimes: {}, subtotal: 290_000, discount: 0, shippingFee: 0, total: 290_000,
          items: [
            { productName: PRODUCT.name, variationName: 'Chai 500ml', quantity: 2, unitPrice: PRICE_THEN, total: 2 * PRICE_THEN, isGift: false },
            { productName: 'Xà phòng thảo mộc', variationName: null, quantity: 1, unitPrice: 50_000, total: 50_000, isGift: false },
          ],
          phoneMasked: '091****678', area: { ward: WARD.name, province: PROVINCE.name }, siblings: [], expiresAt: null, quickReorder: true,
        },
  );
  // Như máy chủ: địa chỉ chỉ về máy đã đặt đơn.
  api.get('/checkout/guest/orders/:code/reorder', ({ call }) => ({
    lines: [{ variationId: 'v-dat-lai', slug: PRODUCT.slug, quantity: 2, maxQty: 20, productName: PRODUCT.name, variationName: 'Chai 500ml', paidPrice: PRICE_THEN }],
    skipped: [{ productName: 'Xà phòng thảo mộc', variationName: null, reason: 'OUT_OF_STOCK' }],
    ...(call.headers['x-guest-device'] === DEVICE ? { address: ADDRESS } : {}),
  }));
  api.post('/checkout/guest/orders', { code: NEW_CODE, status: 'PENDING', paymentMethod: 'COD', total: 2 * PRICE_NOW, codes: [NEW_CODE], keyAccepted: true });
  api.post('/checkout/guest/quote', ({ call }) => {
    const { lines, address } = call.body as { lines: { variationId: string; quantity: number }[]; address?: unknown };
    const subtotal = lines.reduce((s, l) => s + PRICE_NOW * l.quantity, 0);
    const base = { subtotal, discount: 0, comboDiscount: 0, blockedPaymentMethods: {}, codMax: 500_000 };
    if (!address) return { ...base, shippingFee: null, total: null, shipTo: null };
    return {
      ...base, flashNotice: false, shippingFee: 0, total: subtotal,
      items: lines.map((l) => ({ id: l.variationId, variationId: l.variationId, productName: PRODUCT.name, variationName: 'Chai 500ml', slug: PRODUCT.slug, thumbnail: null, unitPrice: PRICE_NOW, quantity: l.quantity, total: PRICE_NOW * l.quantity })),
    };
  });
}

async function shoot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png`, fullPage: true, animations: 'disabled' });
}

const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.describe('Đặt lại đơn cũ khi chưa đăng nhập, 360px', () => {
  test.use({ viewport: { width: 360, height: 780 } });

  test.beforeEach(async ({ request, api }, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'luồng khổ điện thoại');
    test.skip(!(await serverGuestCheckoutReady(testInfo.config.workers)), 'trang /don đọc cờ ở máy chủ: cần DB tạm của web-gate.sh (hoặc job CI) và một worker');
    await setServerGuestCheckout(request, true);
    setup(api);
  });
  test.afterEach(async ({ request }) => {
    await setServerGuestCheckout(request, false);
  });

  async function reorderToCart(page: Page) {
    await page.goto(`/don/${CODE}#k=${KEY}`);
    const btn = page.getByTestId('guest-reorder');
    await expect(btn).toHaveText('Đặt lại đơn này', { timeout: 20_000 });
    expect(await noSideScroll(page)).toBe(true);
    await shoot(page, 'don-360');
    await btn.click();
    await page.waitForURL('**/gio-hang', { timeout: 20_000 });
    await expect(page.getByTestId('cart-line')).toHaveCount(1, { timeout: 20_000 });
    await expect(page.getByTestId('guest-reorder-note')).toContainText('Xà phòng thảo mộc (hết hàng)');
    await expect(page.getByTestId('guest-reorder-price')).toHaveText('Giá đã đổi, lần trước 120.000đ');
    await expect(page.getByTestId('cart-total-value')).toContainText('300.000đ');
  }

  test('máy đã đặt: một chạm vào giỏ giá hôm nay, biểu mẫu điền sẵn địa chỉ, đặt được ngay', async ({ page, api }) => {
    await page.addInitScript((d) => localStorage.setItem('tubu.guestCheckout.device', d), DEVICE);
    await reorderToCart(page);
    expect(await noSideScroll(page)).toBe(true);
    await shoot(page, 'gio-hang-360');
    await page.locator('[data-testid="guest-cart-login"]:visible').click();
    const form = page.getByTestId('guest-checkout');
    await expect(form.getByLabel('Họ tên người nhận')).toHaveValue(ADDRESS.recipient, { timeout: 20_000 });
    await expect(form.getByLabel('Số điện thoại', { exact: true })).toHaveValue(ADDRESS.phone);
    await expect(form.getByLabel('Phường/Xã')).toContainText(WARD.name);
    await expect(form.getByLabel('Số nhà, tên đường')).toHaveValue(ADDRESS.street);
    await expect(page.locator('[data-testid="guest-place-order"]:visible').first()).toBeEnabled({ timeout: 15_000 });
    expect(await noSideScroll(page)).toBe(true);
    await shoot(page, 'thanh-toan-360');
    await page.locator('[data-testid="guest-place-order"]:visible').first().click();
    await page.waitForURL(new RegExp(`/don/${NEW_CODE}#k=`), { timeout: 20_000 });
    const placed = api.callsTo('POST', '/checkout/guest/orders');
    expect(placed).toHaveLength(1);
    const body = placed[0]!.body as { fillMs: number; address: { street: string } };
    expect(body.fillMs).toBeGreaterThanOrEqual(3_000);
    expect(body.address.street).toBe(ADDRESS.street);
  });

  test('người nhận đường dẫn, máy khác: vẫn đưa món vào giỏ, biểu mẫu trống, trang không có tên, số, địa chỉ', async ({ page }) => {
    await reorderToCart(page);
    await page.locator('[data-testid="guest-cart-login"]:visible').click();
    const form = page.getByTestId('guest-checkout');
    await expect(form.getByLabel('Họ tên người nhận')).toHaveValue('', { timeout: 20_000 });
    await expect(form.getByLabel('Số điện thoại', { exact: true })).toHaveValue('');
    await expect(form.getByLabel('Số nhà, tên đường')).toHaveValue('');
    const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    for (const secret of [ADDRESS.recipient, ADDRESS.phone, ADDRESS.street]) expect(stored).not.toContain(secret);
  });
});
