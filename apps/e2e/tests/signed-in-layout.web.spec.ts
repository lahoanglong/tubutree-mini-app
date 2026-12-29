import { expect, test } from './support/mock-api';
import { seedSession } from './support/a11y-buyer';
import { expectCodeCopyable, expectMissionsWithinTwoLines, expectWholeTicketTappable, mockGifts, mockMissions } from './support/signed-in-layout';
import { SETUPS } from './support/tour-setups';
import { mockTourWorld, tourUser } from './support/tour-world';

test.beforeEach(async ({ page, api }) => {
  await seedSession(page);
  mockTourWorld(api, tourUser('CUSTOMER'));
  api.get('/auth/me', { ...tourUser('CUSTOMER'), ownsBrand: false });
});

for (const width of [360, 390]) {
  test(`Quay quà ${width}: mỗi nhiệm vụ tối đa hai dòng chữ`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 844 });
    mockMissions(api);
    await page.goto('/quay-qua');
    await expectMissionsWithinTwoLines(page);
  });
}

for (const width of [360, 375, 390, 1440]) {
  test(`Quà của tôi ${width}: bấm đâu trên phiếu cũng là Dùng ngay`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 844 });
    SETUPS['/rewards/mine']?.(api);
    mockGifts(api);
    await page.goto('/kho-qua/cua-toi');
    await expectWholeTicketTappable(page);
  });

  test(`Quà của tôi ${width}: bôi đen chép được mã, không kích Dùng ngay`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 844 });
    SETUPS['/rewards/mine']?.(api);
    mockGifts(api);
    await page.goto('/kho-qua/cua-toi');
    await expectCodeCopyable(page);
  });
}

for (const width of [1024, 1440]) {
  test(`Tài khoản ${width}: mọi nút lọc đơn nằm trọn trong khung`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 900 });
    SETUPS['/profile']?.(api);
    await page.goto('/tai-khoan');
    const group = page.getByRole('group', { name: 'Lọc đơn hàng theo trạng thái' });
    await expect(group.getByRole('button')).toHaveCount(6, { timeout: 60_000 });
    const cut = await group.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return Array.from(el.querySelectorAll('button')).filter((b) => b.getBoundingClientRect().right > box.right + 0.5).map((b) => b.textContent);
    });
    expect(cut).toEqual([]);
  });
}

test('Tài khoản 1280: nút lọc đơn một hàng, danh sách đơn rộng hết cột nội dung', async ({ page, api }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  SETUPS['/profile']?.(api);
  await page.goto('/tai-khoan');
  const group = page.getByRole('group', { name: 'Lọc đơn hàng theo trạng thái' });
  await expect(group.getByRole('button')).toHaveCount(6, { timeout: 60_000 });
  const rows = await group.evaluate((el) => new Set(Array.from(el.querySelectorAll('button'), (b) => b.offsetTop)).size);
  expect(rows).toBe(1);
  const list = (await page.getByTestId('account-orders-section').boundingBox())!;
  const menu = (await page.locator('main ul.divide-y').boundingBox())!;
  expect(list.x + list.width).toBeGreaterThanOrEqual(menu.x + menu.width - 1);
  // Danh sách bám ngay dưới thẻ "Đơn của tôi", kể cả khi mở một dòng menu.
  const card = page.locator('section[aria-label="Đơn của tôi"] > div').first();
  const gap = async () => {
    const a = (await card.boundingBox())!;
    return (await page.getByTestId('account-orders-section').boundingBox())!.y - (a.y + a.height);
  };
  expect(await gap()).toBeLessThanOrEqual(16);
  const invite = page.getByRole('button', { name: /Mời bạn/ });
  await invite.click();
  await expect(invite).toHaveAttribute('aria-expanded', 'true');
  expect(await gap()).toBeLessThanOrEqual(16);
});
