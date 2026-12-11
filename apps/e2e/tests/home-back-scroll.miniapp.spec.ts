import type { Page } from '@playwright/test';
import { test, expect } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';
import { mockMergedHome } from './support/home-merged';

const scrollerOf = (page: Page) => page.locator('.zaui-page').first();
const scrollTop = (page: Page) => scrollerOf(page).evaluate((el) => Math.round(el.scrollTop));

/** Mini App Trang chủ khách cũ: cuộn sâu, chạm một món trong Gợi ý, Back thì scrollTop về lại; mở lại bằng thanh đáy (PUSH) thì về đầu trang (KHAMPHA-01). */
test.describe('Mini App: Trang chủ — Back giữ vị trí cuộn', () => {
  test.beforeEach(async ({ page, api }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    mockDiscovery(api, { returning: true });
    mockMergedHome(api);
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Gợi ý cho bạn' })).toBeVisible({ timeout: 20_000 });
  });

  async function scrollDeep(page: Page): Promise<number> {
    // Cuộn từng bước để các khối nạp lười (home-below) vẽ ra, tới khi đủ sâu hoặc hết trang.
    for (let i = 0; i < 12; i++) {
      await scrollerOf(page).evaluate((el) => el.scrollBy(0, 700));
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(500);
    return scrollTop(page);
  }

  test('cuộn sâu, chạm món, Back: scrollTop về trong 2px', async ({ page }) => {
    await scrollDeep(page);
    // Về khoảng giữa trang (không phải đáy để trình duyệt không kẹp ở đáy): sau R28 trang chủ gọn hơn (~900px cuộn) thay vì dài vô tận.
    await scrollerOf(page).evaluate((el) => {
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      el.scrollTop = Math.round(maxScroll * 0.65);
    });
    await page.waitForTimeout(500);
    const before = await scrollTop(page);
    test.info().annotations.push({ type: 'before', description: `scrollTop=${before}` });
    expect(before).toBeGreaterThan(300);

    // Món Gợi ý cuối cùng đang nằm trọn trong màn ở độ sâu hiện tại: không cuộn thêm, để vị trí lúc chạm vẫn là vị trí sâu.
    const tiles = page.getByRole('region', { name: 'Gợi ý cho bạn' }).locator('button.tubu-tile-link');
    let tile = tiles.first();
    let found = false;
    for (let i = (await tiles.count()) - 1; i >= 0; i--) {
      const box = await tiles.nth(i).boundingBox();
      if (box && box.y > 80 && box.y + box.height < 700) { tile = tiles.nth(i); found = true; break; }
    }
    expect(found, 'phải có món Gợi ý nằm trọn trong màn ở độ sâu hiện tại').toBe(true);
    const y = await scrollTop(page);
    expect(y).toBeGreaterThan(300);
    await page.waitForTimeout(400);
    // click() của Playwright tự cuộn món vào tầm nhìn nên chạm bằng DOM click. Sau chạm, trang đã đo được tự nhích vài trăm px trước khi rời đi,
    // nên đích đúng là vị trí hook đã lưu lúc rời trang, không phải y đọc trước chạm.
    await tile.evaluate((el) => (el as HTMLElement).click());
    await expect(page).toHaveURL(/\/product\//, { timeout: 15_000 });
    // Trang '/' còn trượt ra trong 400ms của AnimationRoutes; Back lúc đó nhận lại DOM cũ và scrollTop còn nguyên dù không có hook.
    await expect(page.locator('.zaui-page')).toHaveCount(1, { timeout: 5_000 });
    const saved = Number(await page.evaluate(() => sessionStorage.getItem('tubu_scroll:home')));
    expect(saved).toBeGreaterThan(300);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
    await expect(page.getByRole('region', { name: 'Gợi ý cho bạn' })).toBeVisible({ timeout: 15_000 });
    // Vòng khôi phục thử lại tới 1 s khi máy chậm: chờ tới khi đạt thay vì đọc một lần sau mốc cứng.
    await expect.poll(async () => Math.abs((await scrollTop(page)) - saved), { timeout: 5_000 }).toBeLessThanOrEqual(2);
    const after = await scrollTop(page);
    test.info().annotations.push({ type: 'after', description: `scrollTop=${after} (lưu ${saved}, trước khi chạm ${y})` });
  });

  test('mở Trang chủ bằng thanh đáy (PUSH) sau khi đã cuộn sâu: về đầu trang', async ({ page }) => {
    const before = await scrollDeep(page);
    expect(before).toBeGreaterThan(400);
    await page.getByRole('navigation').getByRole('button', { name: /^Danh mục/ }).click();
    await expect(page).toHaveURL(/\/(browse|categories)/, { timeout: 15_000 });
    await expect(page.locator('.zaui-page')).toHaveCount(1, { timeout: 5_000 });
    await page.getByRole('navigation').getByRole('button', { name: /^Trang chủ/ }).click();
    await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
    await expect(page.getByRole('region', { name: 'Gợi ý cho bạn' })).toBeVisible({ timeout: 15_000 });
    // Máy tải nặng: trang cũ còn trượt ra, hay lượt khôi phục vị trí cũ tới muộn rồi đẩy trang xuống lại. Chờ hết hiệu ứng, rồi đòi về 0 và đứng yên ở 0
    // qua năm lần đọc liền nhau (~0,8 s): một lần đọc 0 thoáng qua trước khi bị đẩy xuống không được tính là đạt.
    await expect(page.locator('.zaui-page')).toHaveCount(1, { timeout: 5_000 });
    let zeros = 0;
    await expect
      .poll(
        async () => {
          zeros = (await scrollTop(page)) === 0 ? zeros + 1 : 0;
          return zeros;
        },
        { timeout: 3_000, intervals: [200] },
      )
      .toBeGreaterThanOrEqual(5);
  });
});
