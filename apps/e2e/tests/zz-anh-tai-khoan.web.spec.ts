import { test } from './support/mock-api';
import { seedTourPublicData } from './support/tour-db';
import { SHOTS, shoot } from './support/anh-tai-khoan';

test.beforeAll(async () => {
  await seedTourPublicData();
});

for (const shot of SHOTS) {
  test(`ảnh ${shot.file} ${shot.mode}`, async ({ page, api }) => {
    await shoot(page, api, shot, 'web');
  });
}
