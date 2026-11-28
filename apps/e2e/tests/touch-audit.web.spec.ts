import { test, expect } from './support/mock-api';
import { assertSeededOnCi } from './support/a11y-db';
import { mockExternalPoints } from './support/external-points-mocks';
import { seedTourPublicData } from './support/tour-db';
import { solidPng } from './support/noise-png';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';
import { settle } from './support/visual';
import { AUDIT_HEIGHT, AUDIT_WIDTH, MIN_CONTROLS, auditScreen, pathnameOf, probeOnTinyButton } from './support/touch-audit';

/**
 * Kiểm toán vùng chạm toàn trang của web ở 360px (tubu-w58-01): Trang chủ, Danh mục, Chi tiết sản phẩm, Giỏ hàng, Thanh toán, Vườn Xanh, Quét mã, Tài khoản.
 * Đo MỌI điều khiển của cả trang (đầu trang, thân, thanh đáy, chân trang) bằng `probeTapTargets`; dưới 44 × 44px không có trong `KNOWN_GAPS` là đỏ.
 * Dùng chung thế giới giả với bản tham quan (`visual-tour.web.spec.ts`): dữ liệu server dựng (SSR) lấy từ DB e2e đã seed, mọi lời gọi từ trình duyệt đi qua mock.
 */
const SCREENS = ['/', '/browse', '/product/:slug', '/cart', '/checkout', '/game', '/points/scan', '/profile'];

const IMAGE_PNG = solidPng(150, 60, [47, 107, 79]);
const isServedImage = (url: URL) => url.pathname === '/api/img' || url.pathname.startsWith('/api/public-image/');

test.use({ viewport: { width: AUDIT_WIDTH, height: AUDIT_HEIGHT } });
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'Web Customer Mobile', 'khổ điện thoại do spec tự đặt: một project là đủ');
});
test.beforeAll(async () => {
  assertSeededOnCi(await seedTourPublicData());
});

const entries = tourEntries().filter((e) => SCREENS.includes(e.key));

test('đủ tám màn trong danh sách kiểm toán (route-map đổi tên thì ca này đỏ, không bỏ sót im lặng)', () => {
  expect(entries.map((e) => e.key).sort()).toEqual([...SCREENS].sort());
});

test('đối chứng âm: bộ dò bắt được nút 20 × 20px (không thì mọi ca "0 vi phạm" bên dưới vô nghĩa)', async ({ page }) => {
  const found = await probeOnTinyButton(page);
  expect(found.some((l) => l.includes('audit-negative-control') && l.includes('20×20')), found.join('\n')).toBe(true);
});

for (const entry of entries) {
  test(`Web 360px ${entry.name} (${entry.web}): mọi điều khiển ≥ 44 × 44px`, async ({ page, api }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => {
      try {
        localStorage.setItem('tubu_web_session', '1');
      } catch {
        // không có localStorage: màn vẫn dựng, chỉ không có phiên khôi phục
      }
    });
    mockTourWorld(api, tourUser(entry.role));
    entry.setup?.(api);
    // Quét mã chỉ dựng ô nhập mã khi cấu hình công khai bật `loyalty.marketplaceClaimEnabled`; thế giới giả mặc định không bật nên phải dựng thêm, nếu không phép đo chỉ thấy màn trống.
    if (entry.key === '/points/scan') mockExternalPoints(api);
    // Hai lời gọi phụ mà thế giới giả chưa có (mã giảm giá tự áp ở Thanh toán, hồ sơ chủ nhãn ở Tài khoản): màn tự lùi về trạng thái không có, không ảnh hưởng phép đo.
    api.allowUnmocked('POST /cart/coupon', 'GET /auth/me');
    await page.route(isServedImage, (route) => route.fulfill({ contentType: 'image/png', body: IMAGE_PNG }));
    const res = await page.goto(entry.web);
    expect(res?.status(), `${entry.web} phải mở được`).toBeLessThan(400);
    await settle(page);
    // Màn bị chuyển hướng (đăng nhập, về giỏ) sẽ đo nhầm màn khác dưới tên này.
    expect(pathnameOf(page.url()), `${entry.web}: bị chuyển hướng sang màn khác`).toBe(pathnameOf(new URL(entry.web, page.url()).href));
    // Quét mã chỉ có ô nhập mã khi cấu hình bật; thiếu ô này thì màn đo là màn trống.
    if (entry.key === '/points/scan') await expect(page.locator('main input:visible').first(), 'Quét mã: chưa dựng ô nhập mã').toBeVisible();
    const result = await auditScreen(page, 'web', entry.name);
    expect(result.controls, `${entry.name} 360px: bộ dò chỉ xét ${result.controls} điều khiển (màn chưa dựng hay bị phủ)`).toBeGreaterThanOrEqual(MIN_CONTROLS);
    expect(result.unexpected, `${entry.name} 360px: điều khiển dưới 44 × 44px (đo cả trang)`).toEqual([]);
  });
}
