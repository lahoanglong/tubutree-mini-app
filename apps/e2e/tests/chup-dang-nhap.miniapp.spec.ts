import { mockSession, test } from './support/mock-api';
import { OUT, SCREENS, mockSignedInExtras, prepare, shot } from './support/chup-dang-nhap';
import { WHEEL_SHOTS } from './support/chup-quay';
import { miniPath } from './support/pre-submit';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, tourUser } from './support/tour-world';

test.skip(!OUT, 'chỉ chạy khi có CHUP_OUT');
test.setTimeout(240_000);

for (const width of [360, 390]) {
  for (const s of SCREENS) {
    test(`chụp ${s.id} ${width}`, async ({ page, api }) => {
      await prepare(page, width);
      const user = tourUser('CUSTOMER');
      mockSession(api, user);
      mockTourWorld(api, user);
      SETUPS[s.key]?.(api);
      mockSignedInExtras(api);
      await page.goto(miniPath(s.key));
      await page.waitForTimeout(3000);
      await shot(page, 'mini', s.id);
    });
  }

  for (const [id, shoot] of Object.entries(WHEEL_SHOTS)) {
    test(`chụp quay ${id} ${width}`, async ({ page, api }) => {
      await prepare(page, width);
      const user = tourUser('CUSTOMER');
      mockSession(api, user);
      mockTourWorld(api, user);
      mockSignedInExtras(api);
      await shoot(page, api, 'mini', miniPath('/quay-qua'));
    });
  }
}
