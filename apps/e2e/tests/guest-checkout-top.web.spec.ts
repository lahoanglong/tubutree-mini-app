import type { Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { test, expect, publicConfig, type MockApi } from './support/mock-api';

/**
 * Đầu trang thanh toán không đăng nhập: mở trang, chưa cuộn đã thấy ảnh, tên món, số lượng, tạm tính; lời mời đăng nhập nằm cuối biểu mẫu.
 * Giỏ nằm trong localStorage, mọi lời gọi từ trình duyệt đi qua mock. Có CHECKOUT_TOP_SHOTS_DIR thì chụp ảnh từng khổ.
 */

const SHOTS_DIR = process.env.CHECKOUT_TOP_SHOTS_DIR;
const SLUG = 'gct-';
const PIXEL = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2248%22 height=%2248%22%3E%3Crect width=%2248%22 height=%2248%22 fill=%22green%22/%3E%3C/svg%3E';

const product = (id: string, name: string, price: number) => ({
  id: `p-${id}`, slug: `${SLUG}${id}`, brand: 'Tubu', name, shortDesc: '', description: '', images: [PIXEL], thumbnail: PIXEL,
  basePrice: price, salePrice: null, certifications: [],
  variations: [{ id: `v-${id}`, sku: `GCT${id}`, name: 'Chai 500ml', attributes: {}, retailPrice: price, salePrice: null, stock: 20 }],
});
const PRODUCTS = [
  product('a', 'Nước rửa chén bồ hòn hữu cơ hương chanh sả cho gia đình có trẻ nhỏ', 89_000),
  product('b', 'Nước giặt bồ hòn', 120_000),
  product('c', 'Nước lau sàn', 70_000),
];

async function open(page: Page, api: MockApi, size: { width: number; height: number }, count: number): Promise<void> {
  api.get('/config/public', {
    ...publicConfig(), freeshipThreshold: 199000, webGuestCartEnabled: true, webGuestCheckoutEnabled: true, loginZaloFirst: true,
    newCustomer: { welcomeVoucher: { amount: 30000 } },
  });
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.get('/geo/provinces', [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }]);
  for (const p of PRODUCTS) api.get(`/products/${p.slug}`, p);
  api.post('/checkout/guest/quote', ({ call }) => {
    const { lines } = call.body as { lines: { variationId: string; quantity: number }[] };
    const subtotal = lines.reduce((s, l) => s + PRODUCTS.find((p) => p.variations[0]!.id === l.variationId)!.basePrice * l.quantity, 0);
    return { subtotal, comboDiscount: 0, shippingFee: null, total: null, shipTo: null, shippingEstimate: 19_000, totalEstimate: subtotal + 19_000, blockedPaymentMethods: {} };
  });
  const cart = PRODUCTS.slice(0, count).map((p, i) => ({ variationId: p.variations[0]!.id, slug: p.slug, quantity: i === 0 ? 2 : 1, addedAt: 1 }));
  await page.addInitScript((v) => localStorage.setItem('tubu.guestCart.v1', v), JSON.stringify(cart));
  await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);
  await page.setViewportSize(size);
  await page.goto('/thanh-toan');
  await expect(page.getByTestId('guest-checkout')).toBeVisible({ timeout: 60_000 });
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png` });
  await page.screenshot({ path: `${SHOTS_DIR}/${name}-ca-trang.png`, fullPage: true });
}

const top = (page: Page) => page.getByTestId('guest-top-items');
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.describe('Đầu trang thanh toán không đăng nhập thấy món và tiền', () => {
  for (const [count, height] of [[1, 640], [3, 640], [3, 780]] as const) {
    test(`360×${height}, giỏ ${count} món: chưa cuộn đã thấy ảnh, tên, số lượng, tạm tính, không bị thanh Đặt hàng che`, async ({ page, api }) => {
      await open(page, api, { width: 360, height }, count);
      const subtotal = top(page).getByText(count === 1 ? '178.000đ' : '368.000đ', { exact: true }).last();
      await expect(subtotal).toBeVisible({ timeout: 20_000 });
      await expect(top(page).locator('img').first()).toBeVisible();
      await expect(top(page).getByText(PRODUCTS[0]!.name)).toBeVisible();
      await expect(top(page).getByText('89.000đ × 2')).toBeVisible();
      const more = top(page).getByRole('button', { name: /và 2 món nữa/ });
      await expect(more).toHaveCount(count === 1 ? 0 : 1);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      const bar = await page.locator('[data-testid="guest-place-order"]:visible').boundingBox();
      const box = await subtotal.boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(bar!.y);
      expect(await noSideScroll(page)).toBe(true);
      await shot(page, `360x${height}-${count}-mon`);

      const pay = await page.getByRole('radiogroup').boundingBox();
      const login = await page.getByTestId('guest-login-link').boundingBox();
      expect(login!.y).toBeGreaterThan(pay!.y + pay!.height);
      expect(login!.height).toBeGreaterThanOrEqual(44);

      if (count > 1) {
        expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await more.click();
        await expect(top(page).getByText('Nước lau sàn')).toBeVisible();
        await top(page).getByRole('button', { name: 'Thu gọn' }).click();
        await expect(top(page).getByText('Nước lau sàn')).toHaveCount(0);
      }
    });
  }

  for (const width of [768, 1440]) {
    test(`${width}: mỗi món chỉ hiện một chỗ trên màn`, async ({ page, api }) => {
      await open(page, api, { width, height: 900 }, 1);
      const name = page.getByText(PRODUCTS[0]!.name).locator('visible=true');
      await expect(name).toHaveCount(1, { timeout: 20_000 });
      await expect(top(page)).toBeVisible({ visible: width < 1024 });
      expect(await noSideScroll(page)).toBe(true);
      await shot(page, `${width}-1-mon`);
    });
  }
});
