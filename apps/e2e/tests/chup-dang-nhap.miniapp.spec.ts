import { mockSession, test } from './support/mock-api';
import { OUT, SCREENS, prepare, shot } from './support/chup-dang-nhap';
import { wheelFlow } from './support/chup-quay';
import { miniPath } from './support/pre-submit';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, tourUser } from './support/tour-world';

test.skip(!OUT, 'chỉ chạy khi có CHUP_OUT');
test.setTimeout(240_000);

for (const s of SCREENS) {
  test(`chụp ${s.id}`, async ({ page, api }) => {
    await prepare(page, 390);
    const user = tourUser('CUSTOMER');
    mockSession(api, user);
    mockTourWorld(api, user);
    SETUPS[s.key]?.(api);
    await page.goto(miniPath(s.key));
    await page.waitForTimeout(3000);
    await shot(page, 'mini', s.id);
  });
}

test('chụp vòng quay', async ({ page, api }) => {
  await prepare(page, 390);
  const user = tourUser('CUSTOMER');
  mockSession(api, user);
  mockTourWorld(api, user);
  await wheelFlow(page, api, 'mini', miniPath('/quay-qua'));
});
