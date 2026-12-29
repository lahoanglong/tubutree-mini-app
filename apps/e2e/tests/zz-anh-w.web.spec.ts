// Tạm trên nhánh chore, không gộp: chụp các màn chuyến w đổi, cùng kịch bản cho mã trước và mã sau.
import type { Page } from '@playwright/test';
import { expect, publicConfig, reply, test, type MockApi } from './support/mock-api';
import { seedSession } from './support/a11y-buyer';
import { baMon, moCuaHang } from './support/cua-hang-gia';
import { setServerGuestCheckout } from './support/guest-checkout-flag';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, tourUser } from './support/tour-world';

const SIZES = [{ width: 390, height: 844 }, { width: 1280, height: 900 }];

async function shot(page: Page, name: string, width: number): Promise<void> {
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `../anh/${name}-${width}.png`, fullPage: true });
}

function world(api: MockApi): void {
  mockTourWorld(api, tourUser('CUSTOMER'));
  api.get('/auth/me', { ...tourUser('CUSTOMER'), ownsBrand: false });
}

const MAN: { name: string; path: string; login: boolean; setup?: (api: MockApi) => void }[] = [
  { name: 'ca-nhan', path: '/tai-khoan', login: true, setup: (api) => SETUPS['/profile']?.(api) },
  { name: 'uu-dai', path: '/uu-dai', login: true, setup: (api) => SETUPS['/offers']?.(api) },
  { name: 'refill', path: '/tiet-kiem-refill', login: true, setup: (api) => SETUPS['/refill-deals']?.(api) },
  { name: 'ctv-khach', path: '/ctv', login: false, setup: (api) => void api.get('/config/public', { ...publicConfig(), affiliateDefaultRatePct: 10 } as never) },
  { name: 'cau-chuyen', path: '/cau-chuyen', login: false },
  { name: 'dinh-ky-hop', path: '/hop-dinh-ky', login: false },
  { name: 'dinh-ky-mon', path: '/san-pham?filter=subscription', login: false },
  { name: 'doi-rac', path: '/doi-rac', login: true, setup: (api) => SETUPS['/recycle']?.(api) },
  { name: 'mua-chung', path: '/mua-chung', login: true, setup: (api) => SETUPS['/group-buy']?.(api) },
  { name: 'cam-nang-khong-co', path: '/cam-nang/chu-de/khong-co-chu-de-nay', login: false },
];

for (const size of SIZES) {
  test.describe(`${size.width}`, () => {
    test.beforeEach(({ page }) => page.setViewportSize(size));

    for (const m of MAN) {
      test(m.name, async ({ page, api }) => {
        if (m.login) await seedSession(page);
        world(api);
        m.setup?.(api);
        await page.goto(m.path);
        await expect(page.locator('main').first()).toBeVisible({ timeout: 60_000 });
        await shot(page, m.name, size.width);
      });
    }

    test('tra đơn sai số', async ({ page, api, request }) => {
      expect(await setServerGuestCheckout(request, true)).toBe(true);
      world(api);
      api.get('/config/public', { ...publicConfig(), webGuestCartEnabled: true, webGuestCheckoutEnabled: true, loginZaloFirst: true });
      api.post('/checkout/guest/lookup', reply(404, { statusCode: 404, message: 'Không tìm thấy' }));
      await page.goto('/don?ma=TUBU2026111800042');
      await page.getByTestId('guest-lookup-phone').fill('0900000009');
      await page.getByTestId('guest-lookup-submit').click();
      await expect(page.getByTestId('guest-lookup-error')).toBeVisible({ timeout: 20_000 });
      await shot(page, 'tra-don', size.width);
    });

    test('giỏ và thanh toán của khách', async ({ page, api, request }) => {
      const { mua, cu, choDeli } = (await baMon(request))!;
      await moCuaHang(page, api, [mua, cu, choDeli], [mua, cu, choDeli], false);
      await page.goto('/gio-hang');
      await expect(page.locator('[data-testid="cart-line"]:visible')).toHaveCount(3, { timeout: 30_000 });
      await shot(page, 'gio-khach', size.width);
      await page.goto('/thanh-toan');
      await expect(page.getByTestId('guest-checkout')).toBeVisible({ timeout: 30_000 });
      await shot(page, 'thanh-toan-khach', size.width);
    });

    test('Mua ngay khi giỏ có sẵn món', async ({ page, api, request }) => {
      const { mua, cu } = (await baMon(request))!;
      await moCuaHang(page, api, [mua, cu], [cu], false);
      await page.goto(`/san-pham/${mua.slug}`);
      const buy = page.locator('[data-testid="buy-now"]:visible, [data-testid="pdp-buy-now"]:visible').first();
      await expect(buy).toBeEnabled({ timeout: 30_000 });
      await buy.click();
      await page.waitForURL('**/thanh-toan', { timeout: 30_000 });
      await expect(page.getByTestId('guest-checkout')).toBeVisible({ timeout: 30_000 });
      await shot(page, 'mua-ngay', size.width);
    });
  });
}
