import { test } from './support/mock-api';
import { seedSession } from './support/a11y-buyer';
import { expectCodeCopyable, expectMissionsWithinTwoLines, expectWholeTicketTappable, mockGifts, mockMissions } from './support/signed-in-layout';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, tourUser } from './support/tour-world';

// Safari trên iPhone: thanh cuộn nổi, không chiếm bề rộng như Safari máy tính thu nhỏ cửa sổ.
test.use({ browserName: 'webkit', isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

test.beforeEach(async ({ page, api }) => {
  await seedSession(page);
  mockTourWorld(api, tourUser('CUSTOMER'));
  api.get('/auth/me', { ...tourUser('CUSTOMER'), ownsBrand: false });
});

for (const width of [360, 390]) {
  test(`Quay quà ${width} (WebKit): mỗi nhiệm vụ tối đa hai dòng chữ`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 844 });
    mockMissions(api);
    await page.goto('/quay-qua');
    const li = page.getByRole('region', { name: 'Nhiệm vụ', exact: true }).getByRole('listitem').first();
    await li.waitFor({ timeout: 60_000 });
    console.log(`DO WebKit iPhone ${width}: cột chữ ${await li.evaluate((el) => (el.firstElementChild!.children[1] as HTMLElement).getBoundingClientRect().width)}px`);
    await expectMissionsWithinTwoLines(page);
  });

  test(`Quà của tôi ${width} (WebKit): cả phiếu bấm được, mã bôi đen chép được`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 844 });
    SETUPS['/rewards/mine']?.(api);
    mockGifts(api);
    await page.goto('/kho-qua/cua-toi');
    await expectWholeTicketTappable(page);
    await expectCodeCopyable(page);
  });
}
