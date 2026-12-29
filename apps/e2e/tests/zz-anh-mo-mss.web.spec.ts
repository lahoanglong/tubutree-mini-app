import { mkdirSync } from 'fs';
import type { Page } from '@playwright/test';
import { expect, reply, test, type MockApi } from './support/mock-api';

/** Nhánh nháp chỉ để chụp ảnh và thử nút trong trình duyệt thật, không gộp. Dữ liệu giả. */
const DIR = 'anh-mo-mss';
const TICKET_URL = 'https://mss.example.test/staff-signin#ve-gia';
const CARD = '[data-staff-order-alert]';

async function shot(page: Page, name: string) {
  mkdirSync(DIR, { recursive: true });
  await page.addStyleTag({ content: 'nextjs-portal{display:none}' });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${DIR}/${name}.png`, scale: 'css', animations: 'disabled' });
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, `${name} tràn ngang`).toBeLessThanOrEqual(0);
  const label = await page.locator('[data-portal-label]').boundingBox();
  const nav = await page.locator('nav[aria-label="Điều hướng cổng"]').boundingBox();
  if (label && nav && !name.startsWith('co-tat')) expect(label.x + label.width, `${name} nhãn cổng bị đè`).toBeLessThanOrEqual(nav.x);
}

function admin(api: MockApi, enabled: boolean) {
  api.post('/auth/refresh', {
    accessToken: 'a',
    refreshToken: 'r',
    user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Quảntrịviêntêndài', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
  });
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/config', [
    { key: 'mss.staff_order_zalo_enabled', value: true, description: '', category: 'mss' },
    { key: 'mss.staff_order_zalo_recipient', value: '0900000123', description: '', category: 'mss' },
  ]);
  api.get('/admin/mss/staff-signin', { enabled });
  api.get('/admin/ops/inbox', { generatedAt: '2026-12-29T03:00:00.000Z', items: [] });
  api.get('/admin/ops/health', { problems: [], cronJobs: [] });
  api.get('/admin/analytics/retention', []);
  api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
  api.allowUnmocked('GET /admin/:a', 'GET /admin/:a/:b', 'GET /admin/:a/:b/:c', 'GET /me/:a', 'GET /config/public', 'GET /me/:a/:b', 'GET /:a', 'GET /:a/:b');
}

for (const [w, h] of [[390, 844], [768, 1024], [1280, 900]] as const) {
  test.describe(`${w}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: w, height: h });
      await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
    });

    test('nút Mở MSS mở tab mới theo vé', async ({ page, api }) => {
      admin(api, true);
      api.post('/admin/mss/staff-signin', { url: TICKET_URL });
      await page.context().route('https://mss.example.test/**', (r) => r.fulfill({ contentType: 'text/html', body: '<title>MSS</title>' }));
      await page.goto('/admin');
      const button = page.getByRole('button', { name: 'Mở MSS' });
      await expect(button).toBeVisible({ timeout: 60_000 });
      await shot(page, `nut-${w}`);
      const [tab] = await Promise.all([page.waitForEvent('popup'), button.click()]);
      await tab.waitForURL(TICKET_URL);
      expect(await tab.evaluate(() => window.opener)).toBeNull();
      await expect(page).toHaveURL(/\/admin/);
    });

    test('MSS chưa trả vé: đóng tab, báo lỗi dưới thanh đầu', async ({ page, api }) => {
      admin(api, true);
      api.post('/admin/mss/staff-signin', reply(503, { statusCode: 503, message: 'Chưa mở được MSS. Thử lại sau, hoặc đăng nhập MSS bằng mật khẩu.' }));
      await page.goto('/admin');
      const button = page.getByRole('button', { name: 'Mở MSS' });
      await expect(button).toBeVisible({ timeout: 60_000 });
      const [tab] = await Promise.all([page.waitForEvent('popup'), button.click()]);
      await expect(page.locator('header [role=alert]')).toContainText('Chưa mở được MSS');
      await expect.poll(() => tab.isClosed()).toBe(true);
      await shot(page, `loi-${w}`);
    });

    test('cờ tắt: thanh đầu như cũ', async ({ page, api }) => {
      admin(api, false);
      await page.goto('/admin');
      await expect(page.locator('[data-portal-settings]')).toBeVisible({ timeout: 60_000 });
      await shot(page, `co-tat-${w}`);
      await expect(page.locator('[data-open-mss]')).toHaveCount(0);
    });

    test('thẻ Báo đơn mới qua Zalo', async ({ page, api }) => {
      admin(api, true);
      await page.goto('/admin?tab=config#noi-zalo');
      const card = page.locator(CARD);
      await expect(card).toContainText('Đang bật', { timeout: 60_000 });
      await card.scrollIntoViewIfNeeded();
      await shot(page, `the-${w}`);
      await card.getByLabel('Nơi nhận').fill('12345');
      await card.getByRole('button', { name: 'Lưu' }).click();
      await expect(card).toContainText('Nơi nhận chưa đúng');
      await shot(page, `the-sai-${w}`);
      await card.getByLabel('Nơi nhận').fill('0900000456');
      await card.getByRole('button', { name: 'Lưu' }).click();
      await expect(page.getByRole('button', { name: 'Lưu thay đổi' })).toBeVisible();
      await shot(page, `the-hoi-lai-${w}`);
    });
  });
}
