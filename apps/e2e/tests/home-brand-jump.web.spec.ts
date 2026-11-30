import { test, expect, publicConfig, type MockApi } from './support/mock-api';
import { CATEGORIES } from './support/discovery-mocks';
import { mockMergedHome } from './support/home-merged';

const card = (n: number) => ({
  id: `bj-${n}`, slug: `bj-sp-${n}`, brand: 'Tubu', name: `Món nhãn ${n}`, thumbnail: null, basePrice: 100_000 + n, salePrice: null, isFeatured: false, inStock: true,
  ratingAvg: 4.6, reviewCount: 9, sold: 120 + n,
});

function mockHome(api: MockApi) {
  api.get('/me/subscriptions', []);
  api.get('/me/wishlist/ids', []);
  api.get('/flash-sales/upcoming', []);
  mockMergedHome(api);
  api.get('/categories', CATEGORIES);
  // Cấu hình công khai mặc định của mock là `{}`, đầu và chân trang web cần đủ trường.
  api.get('/config/public', publicConfig());
  api.get('/products', ({ call }) => {
    const limit = Number(call.query.get('limit') ?? '20');
    return { data: Array.from({ length: limit }, (_, i) => card(i + 1)), meta: { page: 1, limit, total: limit }, filtersIgnored: false };
  });
}

/**
 * Web 375px và 1280px: Trang chủ không có lối duyệt theo thương hiệu (không thanh chip dưới Danh mục, không khối "Khám phá theo Thương hiệu" cuối trang).
 * Lối theo nhãn là lưới Thương hiệu của hub /san-pham và nhóm Thương hiệu trong bộ lọc. Hub là trang tĩnh dựng từ API thật (DB e2e) nên không có ca chạm nhãn ở đây.
 */
for (const width of [375, 1280]) {
  test(`web ${width}px: Trang chủ không còn thanh chip Thương hiệu, không khối thương hiệu cuối trang`, async ({ page, api }) => {
    await page.setViewportSize({ width, height: 900 });
    mockHome(api);
    await page.goto('/');
    // Chờ trang hydrate và mạng yên để "không có" là kết luận chứ không phải thanh chưa kịp vẽ.
    await expect(page.getByTestId('shortcut-grid').locator('.tubu-shortcut-cell').first()).toBeVisible({ timeout: 20_000 });
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    await expect(page.getByTestId('home-brand-bar')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Thương hiệu', exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Khám phá theo Thương hiệu' })).toHaveCount(0);
    await expect(page.locator('[data-testid="home-brand-section"], [id^="home-brand-"]')).toHaveCount(0);
  });
}
