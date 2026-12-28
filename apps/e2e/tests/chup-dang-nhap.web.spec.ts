import { test } from './support/mock-api';
import { OUT, SCREENS, prepare, shot } from './support/chup-dang-nhap';
import { wheelFlow } from './support/chup-quay';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, tourUser } from './support/tour-world';
import { seedSession } from './support/a11y-buyer';

test.skip(!OUT, 'chỉ chạy khi có CHUP_OUT');
test.setTimeout(240_000);

for (const width of [390, 1440]) {
  for (const s of SCREENS) {
    test(`chụp ${s.id} ${width}`, async ({ page, api }) => {
      await prepare(page, width);
      await seedSession(page);
      mockTourWorld(api, tourUser('CUSTOMER'));
      SETUPS[s.key]?.(api);
      await page.goto(s.web);
      await page.waitForTimeout(2500);
      await shot(page, 'web', s.id);
    });
  }
  test(`chụp vòng quay ${width}`, async ({ page, api }) => {
    await prepare(page, width);
    await seedSession(page);
    mockTourWorld(api, tourUser('CUSTOMER'));
    await wheelFlow(page, api, 'web', '/quay-qua');
  });
}
