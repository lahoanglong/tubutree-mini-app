import { mockSession, test } from './support/mock-api';
import { miniPath } from './support/pre-submit';
import { expectCodeCopyable, expectMissionsWithinTwoLines, expectWholeTicketTappable, mockGifts, mockMissions } from './support/signed-in-layout';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, tourUser } from './support/tour-world';

test.beforeEach(async ({ api }) => {
  mockSession(api, tourUser('CUSTOMER'));
  mockTourWorld(api, tourUser('CUSTOMER'));
});

for (const width of [360, 390]) {
  test(`Quay quà ${width}: mỗi nhiệm vụ tối đa hai dòng chữ`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 844 });
    mockMissions(api);
    await page.goto(miniPath('/quay-qua'));
    await expectMissionsWithinTwoLines(page);
  });
}

for (const width of [360, 375, 390]) {
  test(`Quà của tôi ${width}: bấm đâu trên phiếu cũng là Dùng ngay`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 844 });
    SETUPS['/rewards/mine']?.(api);
    mockGifts(api);
    await page.goto(miniPath('/rewards/mine'));
    await expectWholeTicketTappable(page);
  });

  test(`Quà của tôi ${width}: bôi đen chép được mã, không kích Dùng ngay`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 844 });
    SETUPS['/rewards/mine']?.(api);
    mockGifts(api);
    await page.goto(miniPath('/rewards/mine'));
    await expectCodeCopyable(page);
  });
}
