import type { Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { test, expect, publicConfig, type MockApi } from './support/mock-api';

/**
 * Ô "Nhớ thông tin trên máy này" ở thanh toán không đăng nhập: mặc định không chọn; đặt xong có chọn thì lần sau điền sẵn, bấm xoá thì máy không còn
 * giữ gì. Mọi lời gọi từ trình duyệt đi qua mock. Ca này chỉ chờ đường dẫn đổi sang trang theo dõi `/don` rồi mở lại thanh toán, không đọc đơn ở đó.
 * Có REMEMBER_SHOTS_DIR thì chụp ảnh từng khổ.
 */

const SHOTS_DIR = process.env.REMEMBER_SHOTS_DIR;
const KEY = 'tubu.guestCheckout.recipient';
const CART = JSON.stringify([{ variationId: 'v-rem', slug: 'gcr-a', quantity: 2, addedAt: 1 }]);
const PRODUCT = {
  id: 'p-rem', slug: 'gcr-a', brand: 'Tubu', name: 'Nước rửa chén bồ hòn', shortDesc: '', description: '', images: [], thumbnail: null,
  basePrice: 89_000, salePrice: null, certifications: [],
  variations: [{ id: 'v-rem', sku: 'GCR1', name: 'Chai 500ml', attributes: {}, retailPrice: 89_000, salePrice: null, stock: 20 }],
};
const RECIPIENT = {
  name: 'Nguyễn Lan', phone: '0912345678', street: '12 Lê Lợi',
  geo: { province: 'TP. Hồ Chí Minh', provinceCode: '84_VN79', ward: 'Phường Bến Thành', wardCode: '84_VN7901' },
};

function mock(api: MockApi): void {
  api.get('/config/public', { ...publicConfig(), freeshipThreshold: 199000, webGuestCartEnabled: true, webGuestCheckoutEnabled: true, loginZaloFirst: true });
  api.get('/flash-sales/active', []);
  api.get('/flash-sales/upcoming', []);
  api.get('/geo/provinces', [{ code: '84_VN79', name: 'TP. Hồ Chí Minh' }]);
  api.get('/geo/communes', [{ code: '84_VN7901', name: 'Phường Bến Thành' }]);
  api.get('/products/gcr-a', PRODUCT);
  api.post('/checkout/guest/quote', {
    flashNotice: false, blockedPaymentMethods: {}, codMax: 500_000, subtotal: 178_000, discount: 0, comboDiscount: 0, shippingFee: 19_000, total: 197_000,
    items: [{ id: 'v-rem', variationId: 'v-rem', productName: PRODUCT.name, variationName: 'Chai 500ml', slug: 'gcr-a', thumbnail: null, unitPrice: 89_000, quantity: 2, total: 178_000 }],
  });
  api.post('/checkout/guest/orders', { code: 'TUBU2026122500042', status: 'CONFIRMED', paymentMethod: 'COD', total: 197_000, codes: ['TUBU2026122500042'], keyAccepted: true });
  api.allowUnmocked('GET /checkout/guest/orders/:code');
}

async function open(page: Page): Promise<void> {
  await page.context().addCookies([{ name: 'tubu_guest_cart', value: '1', domain: 'localhost', path: '/' }]);
  await page.goto('/thanh-toan');
  await expect(page.getByTestId('guest-checkout')).toBeVisible({ timeout: 60_000 });
}

const box = (page: Page) => page.getByRole('checkbox', { name: 'Nhớ thông tin trên máy này' });
const forget = (page: Page) => page.getByRole('button', { name: 'Xoá thông tin đã nhớ' });
const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), KEY);

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS_DIR) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.getByTestId('guest-remember').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: `${SHOTS_DIR}/${name}.png` });
}

async function expectTouchable(page: Page): Promise<void> {
  const label = await page.getByTestId('guest-remember').locator('label').boundingBox();
  expect(label!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test.describe('Nhớ người nhận trên máy này', () => {
  for (const width of [360, 1440]) {
    test(`${width}: chọn nhớ, đặt xong, mở lại điền sẵn, xoá thì hết`, async ({ page, api }) => {
      mock(api);
      await page.addInitScript((c) => localStorage.setItem('tubu.guestCart.v1', c), CART);
      await page.setViewportSize({ width, height: 780 });
      await open(page);
      await expect(box(page)).not.toBeChecked();
      await expect(forget(page)).toHaveCount(0);
      await expectTouchable(page);
      await shot(page, `${width}-1-chua-chon`);

      await page.getByLabel('Họ tên người nhận').fill(RECIPIENT.name);
      await page.getByLabel('Số điện thoại').fill(RECIPIENT.phone);
      await page.getByLabel('Tỉnh/Thành phố').click();
      await page.getByRole('option', { name: RECIPIENT.geo.province }).click();
      await page.getByRole('option', { name: RECIPIENT.geo.ward }).click();
      await page.getByLabel('Số nhà, tên đường').fill(RECIPIENT.street);
      await box(page).check();
      expect(await stored(page)).toBeNull();
      const placeButton = page.locator('[data-testid="guest-place-order"]:visible');
      await expect(placeButton).toContainText('197.000đ', { timeout: 20_000 });
      await placeButton.click();
      await page.waitForURL(/\/don\/TUBU2026122500042/, { timeout: 60_000 });
      expect(JSON.parse((await stored(page))!)).toEqual({ ...RECIPIENT, savedAt: expect.any(Number) });

      await open(page);
      await expect(page.getByLabel('Họ tên người nhận')).toHaveValue(RECIPIENT.name);
      await expect(page.getByLabel('Số điện thoại')).toHaveValue(RECIPIENT.phone);
      await expect(page.getByLabel('Phường/Xã')).toContainText(RECIPIENT.geo.ward);
      await expect(page.getByLabel('Số nhà, tên đường')).toHaveValue(RECIPIENT.street);
      await expect(box(page)).toBeChecked();
      expect((await forget(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expectTouchable(page);
      await shot(page, `${width}-2-dien-san`);

      await forget(page).click();
      await expect(page.getByLabel('Họ tên người nhận')).toHaveValue('');
      await expect(page.getByLabel('Số nhà, tên đường')).toHaveValue('');
      await expect(box(page)).not.toBeChecked();
      await expect(box(page)).toBeFocused();
      expect(await stored(page)).toBeNull();
      await shot(page, `${width}-3-da-xoa`);

      await open(page);
      await expect(page.getByLabel('Họ tên người nhận')).toHaveValue('');
    });
  }
});
