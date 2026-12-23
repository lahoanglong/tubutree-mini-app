import { mkdirSync } from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';
import { CHECKOUT_ADDRESS, CHECKOUT_QUOTE, mockCheckout } from './support/checkout-mocks';
import { probeTapTargets } from './support/touch-probe';

/**
 * Wave tubu-w2-06, Mini App ở 360×780 và 393×852: địa chỉ một dòng, "Đổi" mở tấm chọn, đổi sang địa chỉ đã lưu khác trong 2 chạm và tổng tiền không nhảy về "…";
 * vùng chạm ≥ 44px; 360px không tràn ngang.
 * Đặt W206_SHOT_DIR để chụp ảnh.
 */
const OTHER_ADDRESS = { ...CHECKOUT_ADDRESS, id: 'addr-office-2', recipient: 'Trần Thị B', phone: '0987654321', street: '45 Nguyễn Huệ, toà nhà văn phòng tầng 12', isDefault: false };
const QUOTE_OTHER = { ...CHECKOUT_QUOTE, shippingFee: 25000, total: CHECKOUT_QUOTE.subtotal + 25000 };
const later = <T>(value: T, ms: number) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
const vnd = (n: number) => `${n.toLocaleString('vi-VN')}đ`;

async function shoot(page: Page, name: string): Promise<void> {
  const dir = process.env.W206_SHOT_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `mini-${page.viewportSize()?.width}-${name}.png`) });
}

function mockTwoAddresses(api: MockApi): void {
  mockCheckout(api);
  api.get('/me/addresses', [CHECKOUT_ADDRESS, OTHER_ADDRESS]);
  api.post('/checkout/quote', ({ call }) =>
    (call.body as { addressId?: string } | undefined)?.addressId === OTHER_ADDRESS.id ? later(QUOTE_OTHER, 1500) : CHECKOUT_QUOTE,
  );
}

const totalRow = (page: Page) => page.locator('[data-ds="checkout-summary-total"]');
const placeButton = (page: Page) => page.getByRole('button', { name: /Đặt hàng/ }).last();

for (const vp of [{ width: 360, height: 780 }, { width: 393, height: 852 }]) {
  test.describe(`w2-06 thanh toán Mini ${vp.width}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(vp);
    });

    test('đổi địa chỉ đã lưu trong 2 chạm, tổng không nhảy về "…", nút khoá tới khi báo giá mới về', async ({ page, api }) => {
      mockTwoAddresses(api);
      await page.goto('/checkout');
      const row = page.getByTestId('checkout-address-row');
      await expect(row).toContainText('Nguyễn Văn A · 090****567');
      await expect(totalRow(page)).toContainText(vnd(CHECKOUT_QUOTE.total));
      await shoot(page, 'address-row');
      await row.getByRole('button', { name: /Đổi địa chỉ giao hàng/ }).click();
      const sheet = page.getByRole('dialog').filter({ hasText: 'Chọn địa chỉ giao hàng' });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole('radio')).toHaveCount(2);
      await shoot(page, 'address-sheet');
      await sheet.getByRole('radio', { name: /Trần Thị B/ }).click();
      await expect(row).toContainText('Trần Thị B · 098****321');
      await expect(totalRow(page)).toContainText(vnd(CHECKOUT_QUOTE.total));
      await expect(placeButton(page)).toBeDisabled();
      await expect(totalRow(page)).toContainText(vnd(QUOTE_OTHER.total), { timeout: 5_000 });
      await expect(placeButton(page)).toBeEnabled();
    });

    test('vùng chạm ≥ 44px ở dòng địa chỉ và tấm chọn; không tràn ngang', async ({ page, api }) => {
      mockTwoAddresses(api);
      await page.goto('/checkout');
      const row = page.getByTestId('checkout-address-row');
      await expect(row).toBeVisible();
      expect(await probeTapTargets(page, { scope: '[data-testid="checkout-address-row"]' })).toEqual([]);
      await row.getByRole('button', { name: /Đổi địa chỉ giao hàng/ }).click();
      const sheet = page.getByRole('dialog').filter({ hasText: 'Chọn địa chỉ giao hàng' });
      await expect(sheet).toBeVisible();
      expect(await probeTapTargets(page, { scope: '[role="radiogroup"][aria-label="Chọn địa chỉ giao hàng"]' })).toEqual([]);
      const overflow = await page.evaluate(() =>
        Math.max(...[document.documentElement, ...document.querySelectorAll<HTMLElement>('.zaui-page')].map((el) => el.scrollWidth - el.clientWidth)),
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });

  });
}
