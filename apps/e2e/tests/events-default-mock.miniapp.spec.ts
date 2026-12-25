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
  await page.clock.fastForward(11_000);

  // Đếm cả lô đã gửi trước lúc tua giờ: máy chậm thì trang tự gửi trong khi còn mở.
  await expect.poll(() => api.callsTo('POST', '/events').length).toBeGreaterThan(0);
});
