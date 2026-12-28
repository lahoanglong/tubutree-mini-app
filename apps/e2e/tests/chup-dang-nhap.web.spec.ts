import { test } from './support/mock-api';
import { OUT, SCREENS, mockSignedInExtras, prepare, shot } from './support/chup-dang-nhap';
import { WHEEL_SHOTS } from './support/chup-quay';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, tourUser } from './support/tour-world';
import { seedSession } from './support/a11y-buyer';

test.skip(!OUT, 'chỉ chạy khi có CHUP_OUT');
test.setTimeout(240_000);

for (const width of [360, 390, 1440]) {
  for (const s of SCREENS) {
    test(`chụp ${s.id} ${width}`, async ({ page, api }) => {
      await prepare(page, width);
      await seedSession(page);
      mockTourWorld(api, tourUser('CUSTOMER'));
      SETUPS[s.key]?.(api);
      mockSignedInExtras(api);
      await page.goto(s.web);
      await page.waitForTimeout(2500);
      await shot(page, 'web', s.id);
    });
  }
  for (const [id, shoot] of Object.entries(WHEEL_SHOTS)) {
    test(`chụp quay ${id} ${width}`, async ({ page, api }) => {
      await prepare(page, width);
      await seedSession(page);
      mockTourWorld(api, tourUser('CUSTOMER'));
      mockSignedInExtras(api);
      await shoot(page, api, 'web', '/quay-qua');
    });
  }
}
