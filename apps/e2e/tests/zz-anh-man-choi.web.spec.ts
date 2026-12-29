import { test } from './support/mock-api';
import { seedTourPublicData } from './support/tour-db';
import { SHOTS, shoot } from './support/anh-man-choi';

test.beforeAll(async () => {
  await seedTourPublicData();
});

test('ảnh vuon-khach', async ({ page, api }) => {
  // Khách chưa đăng nhập: lưới game chiếm cả trang. Không có phiên nên không mock gì thêm.
  api.allowUnmocked('GET /game/matcher', 'GET /game/mini/today', 'POST /auth/refresh');
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1600 });
    await page.goto('/vuon-xanh');
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `anh-man-choi/web-vuon-khach-${width}.png` });
  }
});

for (const shot of SHOTS) {
  test(`ảnh ${shot.file}`, async ({ page, api }) => {
    await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
    await shoot(page, api, shot, 'web');
  });
}
