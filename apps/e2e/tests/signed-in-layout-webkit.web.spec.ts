import { test } from './support/mock-api';
import { seedSession } from './support/a11y-buyer';
import { expectMissionsWithinTwoLines, mockMissions } from './support/signed-in-layout';
import { mockTourWorld, tourUser } from './support/tour-world';

/** Bề rộng chữ ở Safari khác Chrome một chút, mà cột chữ web ở 360 chỉ rộng 124px: đo lại bằng WebKit. */
test.use({ browserName: 'webkit' });

for (const width of [360, 390]) {
  test(`Quay quà ${width} (WebKit): mỗi nhiệm vụ tối đa hai dòng chữ`, async ({ page, api }) => {
    await seedSession(page);
    mockTourWorld(api, tourUser('CUSTOMER'));
    api.get('/auth/me', { ...tourUser('CUSTOMER'), ownsBrand: false });
    await page.setViewportSize({ width, height: 844 });
    mockMissions(api);
    await page.goto('/quay-qua');
    await expectMissionsWithinTwoLines(page);
  });
}
