import { test, expect } from '@playwright/test';

/**
 * Bấm "Xem quà Tết" từ Trang chủ và từ /bo-qua-tang tới /tet trên API thật (cần máy chủ web dựng được /tet nên không mock được).
 * Chạy: E2E_TET_ON=1 apps/e2e/scripts/web-gate.sh tests/tet-landing-entry-real-api.web.spec.ts --project="Web Customer"
 */
const WEB = `http://localhost:${process.env.E2E_WEB_PORT}`;

test.use({ viewport: { width: 360, height: 780 } });

test('Trang chủ → hàng "Xem quà Tết" → trang quà Tết', async ({ page }) => {
  await page.goto(`${WEB}/`);
  const row = page.getByTestId('tet-season-row');
  await expect(row).toHaveAttribute('href', '/tet', { timeout: 30_000 });
  await row.click();
  await expect(page).toHaveURL(`${WEB}/tet`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Tết');
});

test('/bo-qua-tang → "Xem quà Tết" → trang quà Tết', async ({ page }) => {
  await page.goto(`${WEB}/bo-qua-tang`);
  await page.getByRole('main').getByRole('link', { name: 'Xem quà Tết' }).click();
  await expect(page).toHaveURL(`${WEB}/tet`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Tết');
});
