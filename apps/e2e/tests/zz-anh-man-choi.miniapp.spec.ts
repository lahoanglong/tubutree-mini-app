import { test } from './support/mock-api';
import { SHOTS, shoot } from './support/anh-man-choi';

for (const shot of SHOTS) {
  test(`ảnh ${shot.file}`, async ({ page, api }) => {
    await shoot(page, api, shot, 'miniapp');
  });
}
