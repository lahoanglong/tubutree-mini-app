import type { Page } from '@playwright/test';
import { test, expect } from './support/mock-api';
import { expectSettledAt, setupBackScrollEnv, slowCpu, slowNetwork, type BackScrollEnv } from './support/back-scroll';
import { mockDiscovery } from './support/discovery-mocks';
import { mockMergedHome } from './support/home-merged';

const scrollerOf = (page: Page) => page.locator('.zaui-page').first();
const scrollTop = (page: Page) => scrollerOf(page).evaluate((el) => Math.round(el.scrollTop));

/**
 * Mini App Trang chủ khách cũ: cuộn sâu, chạm một món trong Gợi ý, Back thì món đó về đúng chỗ cũ TRÊN MÀN HÌNH; mở lại bằng thanh đáy thì về đầu trang
 * (KHAMPHA-01). Không so `scrollTop`: chính cú chạm làm dải "Đã xem gần đây" mọc ra phía trên lưới, nên cùng một `scrollTop` là một chỗ khác của trang.
 */
test.describe('Mini App: Trang chủ — Back giữ vị trí cuộn', () => {
  test.beforeEach(async ({ page, api }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await slowCpu(page);
    mockDiscovery(api, { returning: true });
    mockMergedHome(api);
  });

  async function openHome(page: Page): Promise<void> {
    await page.goto('/');
    await expect(page.getByRole('region', { name: 'Gợi ý cho bạn' })).toBeVisible({ timeout: 20_000 });
  }

  async function scrollDeep(page: Page): Promise<number> {
    // Cuộn từng bước để các khối nạp lười (home-below) vẽ ra, tới khi đủ sâu hoặc hết trang.
    for (let i = 0; i < 12; i++) {
      await scrollerOf(page).evaluate((el) => el.scrollBy(0, 700));
      await page.waitForTimeout(250);
    }
    await page.waitForTimeout(500);
    return scrollTop(page);
  }

  const CASES: { name: string; env: BackScrollEnv }[] = [
    { name: 'máy thường', env: {} },
    { name: 'đệm nút lùi gỡ muộn', env: { lateBackPad: true } },
    { name: 'máy không tự giữ neo cuộn', env: { noAnchor: true } },
    { name: 'API và ảnh chậm', env: { slowNet: true } },
    { name: 'không giữ neo, đệm gỡ muộn, API và ảnh chậm', env: { noAnchor: true, lateBackPad: true, slowNet: true } },
  ];
  for (const { name, env } of CASES) {
    test(`cuộn sâu, chạm món, Back: món về đúng chỗ trong 2px (${name})`, async ({ page }) => {
      await setupBackScrollEnv(page, env);
      await openHome(page);
      await scrollDeep(page);
      // Về khoảng giữa trang (không phải đáy để trình duyệt không kẹp ở đáy): sau R28 trang chủ gọn hơn (~900px cuộn) thay vì dài vô tận.
      await scrollerOf(page).evaluate((el) => {
        const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
        el.scrollTop = Math.round(maxScroll * 0.65);
      });
      await page.waitForTimeout(500);
      expect(await scrollTop(page)).toBeGreaterThan(300);

      // Món Gợi ý cuối cùng đang nằm trọn trong màn ở độ sâu hiện tại: không cuộn thêm, để vị trí lúc chạm vẫn là vị trí sâu.
      const tiles = page.getByRole('region', { name: 'Gợi ý cho bạn' }).locator('button.tubu-tile-link');
      let index = -1;
      for (let i = (await tiles.count()) - 1; i >= 0; i--) {
        const box = await tiles.nth(i).boundingBox();
        if (box && box.y > 80 && box.y + box.height < 700) { index = i; break; }
      }
      expect(index, 'phải có món Gợi ý nằm trọn trong màn ở độ sâu hiện tại').toBeGreaterThanOrEqual(0);
      const label = (await tiles.nth(index).textContent()) ?? '';
      const tile = tiles.filter({ hasText: label }).first();
      const tileTop = async () => ((await tile.count()) === 1 ? ((await tile.boundingBox())?.y ?? null) : null);
      const box = await tile.boundingBox();
      expect(box).not.toBeNull();
      const before = box!.y;

      // Chạm thật (touchstart, pointerdown rồi click) đúng toạ độ: click() và tap() của locator tự cuộn món vào tầm nhìn.
      await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + 40);
      await expect(page).toHaveURL(/\/product\//, { timeout: 15_000 });
      // Trang '/' còn trượt ra trong 400ms của AnimationRoutes; Back lúc đó nhận lại DOM cũ và scrollTop còn nguyên dù không có hook.
      await expect(page.locator('[data-home-block]')).toHaveCount(0, { timeout: 5_000 });
      expect(Number(await page.evaluate(() => sessionStorage.getItem('tubu_scroll:home')))).toBeGreaterThan(300);
      if (env.slowNet) await slowNetwork(page);
      await page.goBack();
      await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
      await expect(page.getByRole('region', { name: 'Gợi ý cho bạn' })).toBeVisible({ timeout: 15_000 });
      await expectSettledAt(tileTop, before, 2);
    });
  }

  const HEADER_CASES: { name: string; env: BackScrollEnv }[] = [
    { name: '', env: {} },
    { name: ' (máy chậm: đệm nút lùi gỡ sau khi app đã kiểm lại vị trí)', env: { padAfterCheck: true } },
  ];
  for (const { name, env } of HEADER_CASES) {
    test(`cuộn sâu, chạm giỏ ở thanh dính đầu trang, Back: vẫn ở chỗ đang xem${name}`, async ({ page }) => {
      await setupBackScrollEnv(page, env);
      await openHome(page);
      await scrollDeep(page);
      await scrollerOf(page).evaluate((el) => {
        el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * 0.65);
      });
      await page.waitForTimeout(500);
      const before = await scrollTop(page);
      expect(before).toBeGreaterThan(300);
      // Giỏ, không phải ô tìm: ô tìm mở tab Danh mục bằng REPLACE nên không có đường Back về Trang chủ.
      const box = (await page.locator('[data-home-block="search"]').getByRole('button', { name: /^Giỏ hàng/ }).boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
      await expect(page).toHaveURL(/\/cart/, { timeout: 15_000 });
      await expect(page.locator('[data-home-block]')).toHaveCount(0, { timeout: 5_000 });
      await page.goBack();
      await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
      await expect(page.getByRole('region', { name: 'Gợi ý cho bạn' })).toBeVisible({ timeout: 15_000 });
      await expectSettledAt(() => scrollTop(page), before, 2);
    });
  }

  async function expectHomeAtTop(page: Page): Promise<void> {
    await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
    await expect(page.getByRole('region', { name: 'Gợi ý cho bạn' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.zaui-page')).toHaveCount(1, { timeout: 5_000 });
    await expectSettledAt(() => scrollTop(page), 0, 0, 4_000);
  }

  test('mở Trang chủ bằng thanh đáy sau khi đã cuộn sâu: về đầu trang', async ({ page }) => {
    await openHome(page);
    expect(await scrollDeep(page)).toBeGreaterThan(400);
    await page.getByRole('navigation').getByRole('button', { name: /^Danh mục/ }).click();
    await expect(page).toHaveURL(/\/(browse|categories)/, { timeout: 15_000 });
    // Trang chủ đã rời hẳn. Đếm `.zaui-page` = 1 không đủ: lúc trang Danh mục chưa kịp vẽ, số đó cũng là 1 mà trang còn lại là Trang chủ.
    await expect(page.locator('[data-home-block]')).toHaveCount(0, { timeout: 5_000 });
    await page.getByRole('navigation').getByRole('button', { name: /^Trang chủ/ }).click();
    await expectHomeAtTop(page);
  });

  test('chạm Danh mục rồi chạm Trang chủ ngay khi Trang chủ cũ chưa trượt ra hết: vẫn về đầu trang', async ({ page }) => {
    await openHome(page);
    expect(await scrollDeep(page)).toBeGreaterThan(400);
    // Hai cú chạm sát nhau trong cùng một lượt chạy: chờ qua Playwright thì hiệu ứng trượt có thể đã xong.
    const oldHomeStillThere = await page.evaluate(async () => {
      const tab = (label: string) => [...document.querySelectorAll<HTMLElement>('nav button')].find((b) => b.getAttribute('aria-label')?.startsWith(label));
      tab('Danh mục')!.click();
      const until = performance.now() + 5_000;
      while (location.pathname === '/' && performance.now() < until) await new Promise((ok) => setTimeout(ok, 5));
      await new Promise((ok) => setTimeout(ok, 60));
      const still = document.querySelector('[data-home-block]') !== null;
      tab('Trang chủ')!.click();
      return still;
    });
    expect(oldHomeStillThere, 'Trang chủ cũ phải còn đang trượt ra lúc chạm lần hai, không thì ca chỉ kiểm đường mở mới').toBe(true);
    await expectHomeAtTop(page);
  });
});
