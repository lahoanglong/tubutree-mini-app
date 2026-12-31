import { devices, type Page } from '@playwright/test';
import { test, type MockApi } from './support/mock-api';
import { assertSeededOnCi } from './support/a11y-db';
import { seedTourPublicData } from './support/tour-db';
import { solidPng } from './support/noise-png';
import { mockTourWorld, tourUser } from './support/tour-world';
import { cancelWorld, giftOnlyWorld, groupWorld, prepare, rulesWorld, see, shot, toBottom, W } from './support/nam-common';

test.beforeAll(async () => {
  assertSeededOnCi(await seedTourPublicData());
});
test.setTimeout(90_000);

const IMAGE_PNG = solidPng(150, 60, [47, 107, 79]);
async function signedIn(page: Page, api: MockApi, height?: number) {
  await prepare(page, height);
  await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
  mockTourWorld(api, tourUser('CUSTOMER'));
  await page.route((u) => u.pathname === '/api/img' || u.pathname.startsWith('/api/public-image/'), (r) => r.fulfill({ contentType: 'image/png', body: IMAGE_PNG }));
}

test('nam mua-chung', async ({ page, api }) => {
  await signedIn(page, api);
  groupWorld(api);
  await page.goto('/mua-chung');
  await see(page, 'Mở nhóm mới');
  await page.waitForTimeout(1500);
  await shot(page, 'web', '1-mua-chung');
});

test('nam trang-chu', async ({ page, api }) => {
  await signedIn(page, api);
  await page.goto('/');
  await page.waitForTimeout(2500);
  await toBottom(page);
  await shot(page, 'web', '2-trang-chu-cuoi');
});

test('nam the-le-trang', async ({ page, api }) => {
  await signedIn(page, api, 1000);
  rulesWorld(api);
  await page.goto('/doi-rac/quy-dinh');
  await see(page, /Thể lệ thử nghiệm/);
  await page.waitForTimeout(1500);
  await shot(page, 'web', '3a-the-le-trang', true);
});

test('nam the-le-sheet', async ({ page, api }) => {
  await signedIn(page, api, 1300);
  rulesWorld(api);
  await page.goto('/doi-rac');
  await page.locator('.tubu-waste-howto-head button').first().click({ timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await shot(page, 'web', '3b-the-le-sheet');
});

test.describe('dang nhap', () => {
  if (W < 600) test.use({ userAgent: devices['iPhone 13'].userAgent, hasTouch: true, isMobile: true });
  test('nam dang-nhap', async ({ page, api }) => {
    await prepare(page);
    api.get('/config/public', { emailLoginConfigured: true, googleLoginConfigured: false, loginZaloFirst: true });
    await page.goto('/dang-nhap');
    await see(page, 'Đăng nhập với Zalo');
    await page.waitForTimeout(1500);
    await shot(page, 'web', '4-dang-nhap', true);
  });
});

test('nam gio-chi-qua', async ({ page, api }) => {
  await signedIn(page, api);
  giftOnlyWorld(api);
  await page.goto('/gio-hang');
  await see(page, 'Ly tre Pineboo');
  await page.waitForTimeout(1500);
  await shot(page, 'web', '5a-gio-chi-qua', true);
});

test('nam thanh-toan-chi-qua', async ({ page, api }) => {
  await signedIn(page, api);
  giftOnlyWorld(api);
  await page.goto('/thanh-toan');
  await see(page, 'Ly tre Pineboo');
  await page.waitForTimeout(2000);
  await shot(page, 'web', '5b-thanh-toan-chi-qua', true);
  await page.getByRole('region', { name: 'Quà tặng sự kiện' }).filter({ visible: true }).first().scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
  await shot(page, 'web', '5c-thanh-toan-dong-qua');
});

test('nam thong-bao', async ({ page, api }) => {
  await signedIn(page, api);
  cancelWorld(api);
  await page.goto('/tai-khoan/thong-bao');
  await see(page, 'Đơn đã huỷ');
  await page.waitForTimeout(1000);
  await shot(page, 'web', '6-thong-bao');
});
