import { test, expect, makeUser, mockSession } from './support/mock-api';
import { mockAffiliateDashboard } from './support/affiliate-mocks';
import { mockLeaderboard } from './support/ctv-leaderboard-mocks';

/** Mini App gửi sự kiện đo lường mỗi 10 giây: spec chạy lâu hơn mốc đó không được đỏ chỉ vì không khai `POST /events`. */
test('spec không khai POST /events vẫn xanh khi trang mở quá 10 giây', async ({ page, api }) => {
  mockSession(api, makeUser({ id: 'aff-1', role: 'AFFILIATE', referralCode: 'AFF1' }));
  mockAffiliateDashboard(api);
  mockLeaderboard(api);
  await page.clock.install();

  await page.goto('/affiliate?tab=rank');
  await expect(page.getByTestId('ctv-leaderboard')).toBeVisible();
  const flushed = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/events');
  await page.clock.fastForward(11_000);

  expect((await flushed).ok()).toBe(true);
});
