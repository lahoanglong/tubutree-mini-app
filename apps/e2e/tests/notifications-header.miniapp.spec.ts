import { test, expect } from './support/mock-api';
import { mockNotifications } from './support/touch-p5-mocks';

/**
 * Mini App 375: danh sách thông báo về trước số chưa đọc thì nút "Đọc tất cả" (cao 48px) hiện theo danh sách rồi ẩn khi số về 0. Dải tiêu đề không được
 * đổi chiều cao, nếu không cả danh sách nhảy 18px. Cùng luật với ca web trong footer-cls.web.spec.ts. API mock toàn bộ.
 */
test('Thông báo 375: nút "Đọc tất cả" hiện rồi ẩn thì danh sách đứng yên', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  mockNotifications(api);
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  api.get('/me/summary', async () => { await held; return { unreadNotifications: 0 }; });
  await page.goto('/notifications');
  const row = page.getByText('Nước Rửa Chén Sinh Học Tubu 500ml').first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const readAll = page.getByRole('button', { name: 'Đọc tất cả' });
  await expect(readAll).toBeVisible();
  expect((await readAll.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const top = () => row.evaluate((el) => el.getBoundingClientRect().top);
  const withButton = await top();

  release();
  await expect(readAll).toHaveCount(0);
  expect(await top(), 'danh sách nhảy khi nút ẩn').toBeCloseTo(withButton, 0);
});
