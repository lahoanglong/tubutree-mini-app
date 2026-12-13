import type { Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';

/**
 * R71: Zalo chưa duyệt ứng dụng (-14029). Lần đầu: callback nhớ 3 ngày rồi về /dang-nhap?zalo_unavailable=1. Lần sau: SĐT (khi sẵn sàng) hoặc Email
 * lên đầu, Zalo xuống dưới dạng phụ, lời hứa mã chào mừng chỉ khi cách đứng đầu thật sự cấp mã. Mock API; đo 320/390/1280. Đặt R71_SHOTS_DIR để chụp ảnh.
 */
const SHOTS = process.env.R71_SHOTS_DIR;
const WELCOME = { amount: 70000, minOrder: 199000 };

function mockCfg(api: MockApi, cfg: Record<string, unknown> = {}) {
  api.get('/config/public', { emailLoginConfigured: true, googleLoginConfigured: true, loginZaloFirst: true, newCustomer: { welcomeVoucher: WELCOME }, ...cfg });
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function expectNoSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

const zaloBtn = (page: Page) => page.getByRole('button', { name: /^(Đăng nhập với|Thử đăng nhập) Zalo$/ });

for (const [width, height] of [[320, 700], [390, 780], [1280, 800]] as const) {
  test.describe(`/dang-nhap Zalo chưa duyệt ở ${width}px`, () => {
    test.use({ viewport: { width, height } });
    test.beforeEach(({}, testInfo) => {
      test.skip(testInfo.project.name !== 'Web Customer Mobile', 'khổ đặt riêng: chỉ chạy ở project Web Customer Mobile');
    });

    test('-14029 ở callback: nhớ vào localStorage, về trang đăng nhập; lần sau SĐT đứng đầu, Zalo dạng phụ, hứa mã theo SĐT', async ({ page, api }) => {
      mockCfg(api, { phoneLoginConfigured: true });
      await page.goto('/dang-nhap/callback?error=-14029&error_description=application%20is%20not%20approved');
      await page.waitForURL(/\/dang-nhap\?zalo_unavailable=1$/);
      const notice = page.getByTestId('zalo-unavailable');
      await expect(notice).toHaveText('Đăng nhập Zalo đang chờ duyệt — bạn đăng nhập nhanh bằng số điện thoại hoặc Email bên dưới nhé.');
      expect(await page.evaluate(() => Number(localStorage.getItem('tubu_zalo_unavailable_until')))).toBeGreaterThan(Date.now() + 2.9 * 24 * 3600_000);
      await expectNoSideScroll(page);
      await shot(page, `r71-login-${width}-1-first-failure`);

      await page.goto('/dang-nhap');
      const phone = page.locator('input[type="tel"]');
      await expect(phone).toBeVisible();
      await expect(page.getByTestId('zalo-unavailable')).toHaveCount(0);
      await expect(page.getByTestId('login-benefit')).toHaveText('Đăng nhập bằng số điện thoại để nhận ưu đãi thành viên.');
      const emailLink = page.getByRole('button', { name: 'Dùng email' });
      const zalo = page.getByRole('button', { name: 'Thử đăng nhập Zalo' });
      await expect(page.getByRole('button', { name: 'Đăng nhập với Zalo' })).toHaveCount(0);
      const [p, e] = await Promise.all([phone.boundingBox(), emailLink.boundingBox()]);
      expect(e!.y).toBeGreaterThan(p!.y);
      // Nút Zalo theo NEXT_PUBLIC_ZALO_APP_ID lúc build: có thì nằm dưới liên kết Email.
      if ((await zalo.count()) > 0) expect((await zalo.boundingBox())!.y).toBeGreaterThan(e!.y);
      await expectNoSideScroll(page);
      await shot(page, `r71-login-${width}-2-phone-first`);
    });

    test('đã nhớ -14029, SĐT chưa sẵn sàng: Email là lối chính, Zalo phụ bên dưới, không hứa mã', async ({ page, api }) => {
      mockCfg(api);
      await page.addInitScript(() => localStorage.setItem('tubu_zalo_unavailable_until', String(Date.now() + 24 * 3600_000)));
      await page.goto('/dang-nhap');
      await expect(page.getByRole('heading', { level: 1, name: 'Đăng nhập' })).toBeVisible();
      const email = page.getByLabel('Email');
      await expect(email).toBeVisible();
      await expect(page.getByTestId('login-benefit')).toHaveCount(0);
      if ((await zaloBtn(page).count()) > 0) {
        const [e, z] = await Promise.all([email.boundingBox(), zaloBtn(page).boundingBox()]);
        expect(z!.y).toBeGreaterThan(e!.y);
      }
      await expectNoSideScroll(page);
      await shot(page, `r71-login-${width}-3-email-first`);
    });

    test('Zalo chạy bình thường (không nhớ gì): Zalo đứng đầu như cũ, hứa mã theo Zalo', async ({ page, api }) => {
      mockCfg(api, { phoneLoginConfigured: true });
      await page.goto('/dang-nhap');
      await expect(page.getByRole('heading', { level: 1, name: 'Đăng nhập' })).toBeVisible();
      test.skip((await zaloBtn(page).count()) === 0, 'bản build không có NEXT_PUBLIC_ZALO_APP_ID');
      await expect(page.getByRole('button', { name: 'Đăng nhập với Zalo' })).toBeVisible();
      await expect(page.getByTestId('login-benefit')).toHaveText('Đăng nhập Zalo để nhận ưu đãi thành viên.');
      await expectNoSideScroll(page);
      await shot(page, `r71-login-${width}-4-zalo-normal`);
    });
  });
}
