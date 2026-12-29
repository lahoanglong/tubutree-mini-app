import { test } from './support/mock-api';
import { SHOTS, shoot } from './support/anh-dai-ly';

for (const shot of SHOTS.filter((s) => s.miniapp)) {
  test(`ảnh ${shot.file}`, async ({ page, api }) => {
    await shoot(page, api, shot, 'miniapp');
  });
}
