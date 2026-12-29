import type { Page } from '@playwright/test';
import { expect, test } from './support/mock-api';
import { mockWorld as mockCheckoutWorld, lineOf } from './support/checkout-states';
import { CHECKOUT_ADDRESS } from './support/checkout-mocks';
import { mockDonDai } from './support/don-dai';
import { DIA_CHI_DAI, MA_DAI, NGUOI_NHAN_DAI, PHAN_LOAI_DAI, TEN_MON_DAI, tranKhung } from './support/du-lieu-dai';

/** Cổng tràn khung: mã giảm giá, tên món, phân loại, tên người nhận và địa chỉ dài như thật ở 390px và 320px (project Mobile), 1280px (project máy tính). */
const mobile = () => test.info().project.name === 'Web Customer Mobile';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(mobile() ? { width: 390, height: 844 } : { width: 1280, height: 800 });
});

async function expectInside(page: Page): Promise<void> {
  expect(await tranKhung(page)).toEqual([]);
  if (!mobile()) return;
  await page.setViewportSize({ width: 320, height: 844 });
  await expect.poll(() => tranKhung(page), { message: 'ở 320px' }).toEqual([]);
}

async function longCheckout(page: Page, api: Parameters<typeof mockCheckoutWorld>[0]): Promise<void> {
  await mockCheckoutWorld(
    api,
    page,
    'web',
    {
      key: 'du-lieu-dai',
      name: 'Dữ liệu dài',
      ready: () => undefined,
      world: (w) => {
        w.addresses = [{ ...CHECKOUT_ADDRESS, recipient: NGUOI_NHAN_DAI, street: DIA_CHI_DAI }];
        w.cart.items = [lineOf(1, { productName: TEN_MON_DAI, variationName: PHAN_LOAI_DAI, quantity: 12, unitPrice: 1_189_000, total: 14_268_000 }), lineOf(2)];
        w.cart.couponCode = MA_DAI;
        w.cart.discount = 1_250_000;
        w.cart.subtotal = w.cart.items.reduce((s, i) => s + i.total, 0);
        w.quote = { ...w.quote, subtotal: w.cart.subtotal, discount: 1_250_000, total: w.cart.subtotal - 1_250_000 + w.quote.shippingFee };
      },
    },
    Promise.resolve(),
  );
}

test('giỏ hàng: mã dài không đẩy số tiền giảm ra khỏi khung tóm tắt', async ({ page, api }) => {
  await longCheckout(page, api);
  api.get('/me/coupons', []);
  api.get('/me/wishlist/ids', []);
  api.get('/flash-sales/active', []);
  api.allowUnmocked('POST /coupons/preview', 'GET /coupons/available');
  await page.goto('/gio-hang');
  await expect(page.getByTestId('cart-line').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(MA_DAI).locator('visible=true').first()).toBeVisible();
  await expectInside(page);
});

test('thanh toán: mã dài không đẩy nút Đổi mã ra khỏi khung', async ({ page, api }) => {
  await longCheckout(page, api);
  await page.goto('/thanh-toan');
  await expect(page.getByText(MA_DAI).locator('visible=true').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(TEN_MON_DAI).locator('visible=true').first()).toBeVisible();
  await expectInside(page);
});

test('chi tiết đơn: mã dài không đẩy số tiền ra khỏi khung', async ({ page, api }) => {
  const code = await mockDonDai(api, page, 'web');
  await page.goto(`/tai-khoan/don-hang/${code}`);
  await expect(page.getByText(MA_DAI).locator('visible=true').first()).toBeVisible({ timeout: 20_000 });
  await expectInside(page);
});
