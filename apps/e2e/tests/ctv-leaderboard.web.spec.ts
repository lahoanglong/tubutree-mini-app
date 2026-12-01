import { join } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect, makeUser, mockSession, type MockApi } from './support/mock-api';
import { ME_ANON, ME_NAME, mockLeaderboard } from './support/ctv-leaderboard-mocks';

/**
 * Web /ctv?tab=rank (w76-02): cùng bảng xếp hạng với Mini App ở 360px và khuôn rộng 1280px. Ảnh ghi vào W76_SHOTS_DIR khi có.
 */
const shot = (testInfo: TestInfo, name: string) => (process.env.W76_SHOTS_DIR ? join(process.env.W76_SHOTS_DIR, name) : testInfo.outputPath(name));

const DASH = {
  todayCommission: 0, monthCommission: 125_000, pendingCommission: 30_000, withdrawableCommission: 0, withdrawingCommission: 0,
  totalClicks: 4, totalConversions: 1, monthRevenue: 0,
  tier: { name: 'Tân binh', emoji: '🌱', nextName: 'Đồng', nextThreshold: 3_000_000, toNext: 3_000_000 },
};

function mockCtv(api: MockApi) {
  mockSession(api, makeUser({ id: 'aff-1', role: 'AFFILIATE', fullName: ME_NAME, referralCode: 'AFF1' }));
  api.get('/config/public', { freeshipThreshold: 500000, waste: { enabled: false, dropoff: false, mailin: false, pickup: false } });
  api.get('/affiliate/me', { isAffiliate: true, referralCode: 'AFF1', walletBalance: 0 });
  api.get('/affiliate/dashboard', DASH);
  api.get('/me/wallet', { walletBalance: 0, cashbackPending: 0, commissionApproved: 0, commissionPending: 30_000 });
  api.get('/academy/courses', []);
  return mockLeaderboard(api);
}

async function noHorizontalOverflow(page: Page) {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(o.sw).toBeLessThanOrEqual(o.cw);
}

for (const width of [360, 1280]) {
  test.describe(`Web /ctv tab Xếp hạng ${width}px`, () => {
    test.use({ viewport: { width, height: width === 360 ? 780 : 900 } });

    test.beforeEach(async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'Web Customer', 'chạy một lần ở project web, khổ đặt trong spec');
      await page.addInitScript(() => {
        try {
          localStorage.setItem('tubu_web_session', '1');
        } catch {
          // không có localStorage: vẫn chạy, chỉ không có phiên khôi phục
        }
      });
    });

    test('10 dòng, dòng của mình, tháng trước, bật hiện tên', async ({ page, api }, testInfo) => {
      const seen = mockCtv(api);
      await page.goto('/ctv?tab=rank');
      await expect(page.getByRole('heading', { name: 'Bảng xếp hạng CTV' })).toBeVisible();
      await expect(page.getByTestId('ctv-leaderboard-rows').locator('li')).toHaveCount(10);
      await expect(page.getByTestId('ctv-leaderboard-me')).toHaveText('Bạn đang hạng 3 với 31 đơn. Giữ vững để nhận 100.000 điểm.');
      const mine = page.locator('li[data-me]');
      await expect(mine).toContainText(ME_ANON);
      await expect(page.getByTestId('ctv-leaderboard')).toContainText('mỗi đơn từ 100.000đ tiền hàng');
      await noHorizontalOverflow(page);
      const sw = await page.getByTestId('ctv-leaderboard-optin').boundingBox();
      expect(sw!.height).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: shot(testInfo, `web-${width}-rank-current.png`), fullPage: true });

      await page.getByRole('button', { name: 'Tháng trước' }).click();
      await expect(page.getByTestId('ctv-leaderboard-me')).toHaveText('Tháng 11/2026 bạn đứng hạng 3 với 36 đơn.');
      await expect(page.getByTestId('ctv-leaderboard')).toContainText('Bảng tháng trước còn đổi nếu có đơn bị trả trong hạn đổi trả.');
      expect(seen.periods).toContain('previous');
      await page.screenshot({ path: shot(testInfo, `web-${width}-rank-previous.png`), fullPage: true });

      await page.getByRole('button', { name: 'Tháng này' }).click();
      await page.getByRole('switch', { name: 'Hiện tên tôi trên bảng' }).click();
      await expect(page.getByTestId('ctv-leaderboard-optin')).toHaveAttribute('aria-checked', 'true');
      await expect(mine).toContainText(ME_NAME);
      await expect(page.getByTestId('ctv-leaderboard-optin-hint')).toHaveText(`Bảng hiện tên: ${ME_NAME}.`);
      // Núm công tắc trượt sang phải hết hiệu ứng (1.3125rem) rồi mới chụp: ảnh cho thấy đúng trạng thái bật.
      await expect(page.getByTestId('ctv-leaderboard-optin').locator('span[aria-hidden="true"] > span')).toHaveCSS('left', '21px');
      expect(seen.optInCalls).toEqual([true]);
      await page.screenshot({ path: shot(testInfo, `web-${width}-rank-optin.png`), fullPage: true });
    });
  });
}
