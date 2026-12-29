import { expect } from '@playwright/test';
import { test } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';

/** Nháp, không gộp: giữ kệ Enzyme ở khung chờ 1,5 giây để cú đo của bài test cũ luôn rơi vào lúc trang vừa dài thêm. */
test('đáy trang chủ 390px khi cụm cuối hiện chậm', async ({ page, api }, info) => {
  test.skip(info.project.name !== 'Web Customer');
  await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
  mockDiscovery(api, { returning: true, shipping: true });
  await page.route(/\/products\?.*q=enzyme/, async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.fallback();
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Thanh điều hướng dưới' });
  await expect(nav).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState('networkidle');
  const bottom = async (id: string) => {
    const b = (await page.getByTestId(id).last().boundingBox())!;
    return Math.round(b.y + b.height);
  };
  const toBottom = () => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await toBottom();
  await expect(page.locator('[data-shelf="enzyme"]')).toBeVisible({ timeout: 20_000 });
  const cu = await bottom('bottom-nav-spacer');
  const thanh = (await nav.boundingBox())!;
  await toBottom();
  const cuonLai = await bottom('bottom-nav-spacer');
  await page.waitForTimeout(2500);
  await toBottom();
  const xong = await bottom('bottom-nav-spacer');
  const chanTrang = await bottom('footer-company');
  console.log(`DO đo kiểu cũ=${cu} thanh=${thanh.y}..${thanh.y + thanh.height} cuộn lại=${cuonLai} dựng xong=${xong} chân trang=${chanTrang}`);
  expect(cu, 'đo kiểu cũ phải lệch').toBeGreaterThan(800);
  expect(thanh.y + thanh.height, 'thanh đáy vẫn ở đáy màn').toBe(800);
  expect(cuonLai).toBeLessThanOrEqual(800);
  expect(xong).toBeLessThanOrEqual(800);
  expect(chanTrang, 'dòng cuối nằm trên thanh').toBeLessThanOrEqual(740);
});
