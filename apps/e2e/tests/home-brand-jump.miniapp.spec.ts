import { test, expect } from './support/mock-api';
import { mockDiscovery } from './support/discovery-mocks';
import { mockMergedHome } from './support/home-merged';

/**
 * Mini 375px: Trang chủ không có lối duyệt theo thương hiệu (không thanh chip dưới Danh mục, không khối "Khám phá theo Thương hiệu" cuối trang, không gọi
 * `/brands`). Lối duy nhất theo nhãn là lưới Thương hiệu của hub Danh mục (`#browse-brands`) và nhóm Thương hiệu trong bộ lọc; chạm nhãn thì mở danh sách lọc theo nhãn.
 */
test.describe('Mini App: thương hiệu chỉ còn ở hub Danh mục', () => {
  test('375px: Trang chủ không có thanh chip, không khối thương hiệu và không gọi /brands', async ({ page, api }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    mockDiscovery(api, { returning: true });
    mockMergedHome(api);
    await page.goto('/');
    // Chờ hàng Danh mục dựng xong để "không có" là kết luận chứ không phải trang chưa vẽ.
    await expect(page.getByRole('region', { name: 'Danh mục', exact: true }).getByText('Danh mục gộp')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('shortcut-grid').locator('.tubu-shortcut-cell').first()).toBeVisible();
    await expect(page.getByTestId('home-brand-bar')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Thương hiệu', exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Khám phá theo Thương hiệu' })).toHaveCount(0);
    await expect(page.locator('[data-testid="home-brand-section"], [id^="home-brand-"]')).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(api.callsTo('GET', '/brands')).toHaveLength(0);
  });

  test('375px: hub Danh mục có lưới Thương hiệu, chạm "Visante" mở /browse lọc theo nhãn', async ({ page, api }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    mockDiscovery(api, { returning: true });
    mockMergedHome(api);
    await page.goto('/browse');
    const brands = page.locator('#browse-brands');
    await expect(brands).toBeVisible({ timeout: 20_000 });
    await brands.getByRole('button', { name: 'Visante, xem thương hiệu', exact: true }).click();
    await expect(page).toHaveURL(/\/browse\?brand=Visante$/, { timeout: 15_000 });
  });
});
