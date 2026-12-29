import { test } from './support/mock-api';
import { seedTourPublicData } from './support/tour-db';
import { SHOTS, shoot } from './support/anh-man-choi';

test.beforeAll(async () => {
  await seedTourPublicData();
});

for (const shot of SHOTS) {
  test(`ảnh ${shot.file}`, async ({ page, api }) => {
    await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
    await shoot(page, api, shot, 'web');
  });
}
