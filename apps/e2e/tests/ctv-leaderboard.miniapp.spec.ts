import { join } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect, makeUser, mockSession } from './support/mock-api';
import { mockAffiliateDashboard } from './support/affiliate-mocks';
import { ME_ANON, ME_NAME, mockLeaderboard } from './support/ctv-leaderboard-mocks';

/**
 * Zalo Mini App: tab "Xếp hạng" của trang CTV (w76-02). 10 CTV dẫn đầu theo đơn đã giao trong tháng, chuyển tháng trước, công tắc hiện tên.
 * Ảnh 360px ghi vào W76_SHOTS_DIR khi có (báo cáo wave), không thì vào thư mục kết quả của Playwright.
 */
const shot = (testInfo: TestInfo, name: string) => (process.env.W76_SHOTS_DIR ? join(process.env.W76_SHOTS_DIR, name) : testInfo.outputPath(name));

/** Mini cuộn trong khung riêng nên `fullPage` chỉ ra màn đầu: chụp riêng bảng (cả chiều cao), rồi màn hình đang thấy công tắc hiện tên. */
async function snap(page: Page, testInfo: TestInfo, name: string) {
  await page.getByTestId('ctv-leaderboard').screenshot({ path: shot(testInfo, `${name}.png`) });
  await page.getByTestId('ctv-leaderboard-optin').scrollIntoViewIfNeeded();
  await page.screenshot({ path: shot(testInfo, `${name}-bottom.png`) });
}

async function noHorizontalOverflow(page: Page) {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(o.sw).toBeLessThanOrEqual(o.cw);
}

test.describe('CTV: bảng xếp hạng tháng', () => {
  test.use({ viewport: { width: 360, height: 780 } });

  test('tab Xếp hạng: 10 dòng, dòng của mình, chuyển tháng trước, bật hiện tên', async ({ page, api }, testInfo) => {
    mockSession(api, makeUser({ id: 'aff-1', role: 'AFFILIATE', fullName: ME_NAME, referralCode: 'AFF1' }));
    mockAffiliateDashboard(api);
    const seen = mockLeaderboard(api);

    await page.goto('/affiliate?tab=rank');
    const board = page.getByTestId('ctv-leaderboard');
    await expect(board.getByRole('heading', { name: 'Bảng xếp hạng CTV' })).toBeVisible();
    const rows = page.getByTestId('ctv-leaderboard-rows').locator('li');
    await expect(rows).toHaveCount(10);
    await expect(page.getByTestId('ctv-leaderboard-me')).toHaveText('Bạn đang hạng 3 với 31 đơn. Giữ vững để nhận 100.000 điểm.');
    const mine = page.locator('li[data-me]');
    await expect(mine).toContainText(ME_ANON);
    await expect(mine).toContainText('Bạn');
    await expect(rows.first()).toContainText('300.000 điểm');
    await expect(page.getByText('tháng 12/2026', { exact: true })).toBeVisible();
    await expect(board).toContainText('mỗi đơn từ 100.000đ tiền hàng');
    await expect(board).not.toContainText('Bảng tháng trước còn đổi');
    await expect(page.getByTestId('ctv-leaderboard-optin')).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('ctv-leaderboard-optin-hint')).toHaveText(`Đang ẩn tên. Bảng hiện bạn là ${ME_ANON}.`);
    await noHorizontalOverflow(page);
    // Không chữ nào dưới 12px, vùng chạm của công tắc và chip tháng ≥ 44px chiều cao hoặc có lớp nới vùng chạm.
    const tiny = await page.locator('[data-testid="ctv-leaderboard"] *').evaluateAll((els) =>
      els.filter((el) => el.childElementCount === 0 && (el.textContent ?? '').trim() && parseFloat(getComputedStyle(el).fontSize) < 12).length,
    );
    expect(tiny).toBe(0);
    const sw = await page.getByTestId('ctv-leaderboard-optin').boundingBox();
    expect(sw!.height).toBeGreaterThanOrEqual(44);
    await snap(page, testInfo, 'mini-360-rank-current');

    await page.getByRole('button', { name: 'Tháng trước' }).click();
    await expect(page.getByTestId('ctv-leaderboard-me')).toHaveText('Tháng 11/2026 bạn đứng hạng 3 với 36 đơn.');
    await expect(page.getByText('tháng 11/2026', { exact: true })).toBeVisible();
    await expect(board).toContainText('Bảng tháng trước còn đổi nếu có đơn bị trả trong hạn đổi trả.');
    expect(seen.periods).toContain('previous');
    await snap(page, testInfo, 'mini-360-rank-previous');

    await page.getByRole('button', { name: 'Tháng này' }).click();
    await page.getByTestId('ctv-leaderboard-optin').click();
    await expect(page.getByTestId('ctv-leaderboard-optin')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('ctv-leaderboard-optin-hint')).toHaveText(`Bảng hiện tên: ${ME_NAME}.`);
    await expect(mine).toContainText(ME_NAME);
    expect(seen.optInCalls).toEqual([true]);
    await snap(page, testInfo, 'mini-360-rank-optin');
  });

  test('tháng chưa có CTV nào có đơn: câu trống, vẫn có công tắc', async ({ page, api }, testInfo) => {
    mockSession(api, makeUser({ id: 'aff-1', role: 'AFFILIATE', fullName: ME_NAME, referralCode: 'AFF1' }));
    mockAffiliateDashboard(api);
    await page.goto('/affiliate?tab=rank');
    await expect(page.getByText('Tháng này chưa có CTV nào có đơn giao. Đơn giao đầu tiên sẽ đứng đầu bảng.')).toBeVisible();
    await expect(page.getByTestId('ctv-leaderboard-me')).toHaveText('Tháng này bạn chưa có đơn giao. Thêm 1 đơn để vào nhóm 10 người dẫn đầu.');
    await expect(page.getByTestId('ctv-leaderboard-optin')).toBeVisible();
    await snap(page, testInfo, 'mini-360-rank-empty');
  });
});
