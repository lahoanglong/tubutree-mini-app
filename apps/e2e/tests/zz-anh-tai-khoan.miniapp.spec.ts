import { test } from './support/mock-api';
import { SHOTS, shoot } from './support/anh-tai-khoan';

// Kênh chính thức chỉ có trên web.
for (const shot of SHOTS.filter((s) => s.e)) {
  test(`ảnh ${shot.file} ${shot.mode}`, async ({ page, api }) => {
    await shoot(page, api, shot, 'miniapp');
  });
}
