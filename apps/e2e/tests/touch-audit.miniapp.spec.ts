import { test, expect, mockSession } from './support/mock-api';
import { mockExternalPoints } from './support/external-points-mocks';
import { tourEntries } from './support/tour';
import { mockTourWorld, tourUser } from './support/tour-world';
import { settle } from './support/visual';
import { AUDIT_HEIGHT, AUDIT_WIDTH, MIN_CONTROLS, auditScreen, pathnameOf, probeOnTinyButton } from './support/touch-audit';

/**
 * Kiểm toán vùng chạm toàn trang của Mini App ở 360px (tubu-w58-01), cùng tám màn với `touch-audit.web.spec.ts`: Trang chủ, Danh mục, Chi tiết sản phẩm, Giỏ hàng,
 * Thanh toán, Vườn Xanh, Quét mã, Cá nhân. Đo MỌI điều khiển của cả trang (đầu trang, thân, thanh đáy) bằng `probeTapTargets`; dưới 44 × 44px không có trong `KNOWN_GAPS` là đỏ.
 * Dùng chung thế giới giả với bản tham quan (`visual-tour.miniapp.spec.ts`): toàn bộ API đi qua mock nên không cần DB.
 */
const SCREENS = ['/', '/browse', '/product/:slug', '/cart', '/checkout', '/game', '/points/scan', '/profile'];

test.use({ viewport: { width: AUDIT_WIDTH, height: AUDIT_HEIGHT } });

const entries = tourEntries().filter((e) => SCREENS.includes(e.key));

test('đủ tám màn trong danh sách kiểm toán (route-map đổi tên thì ca này đỏ, không bỏ sót im lặng)', () => {
  expect(entries.map((e) => e.key).sort()).toEqual([...SCREENS].sort());
});

test('đối chứng âm: bộ dò bắt được nút 20 × 20px (không thì mọi ca "0 vi phạm" bên dưới vô nghĩa)', async ({ page }) => {
  const found = await probeOnTinyButton(page);
  expect(found.some((l) => l.includes('audit-negative-control') && l.includes('20×20')), found.join('\n')).toBe(true);
});

for (const entry of entries) {
  test(`Mini App 360px ${entry.name} (${entry.miniapp}): mọi điều khiển ≥ 44 × 44px`, async ({ page, api }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const user = tourUser(entry.role);
    mockSession(api, user);
    mockTourWorld(api, user);
    entry.setup?.(api);
    // Quét mã chỉ dựng ô nhập mã khi cấu hình công khai bật `loyalty.marketplaceClaimEnabled`; thế giới giả mặc định không bật nên phải dựng thêm, nếu không phép đo chỉ thấy màn trống.
    if (entry.key === '/points/scan') mockExternalPoints(api);
    // Hai lời gọi phụ mà thế giới giả chưa có (mã giảm giá tự áp ở Thanh toán, hồ sơ chủ nhãn ở Cá nhân): màn tự lùi về trạng thái không có, không ảnh hưởng phép đo.
    api.allowUnmocked('POST /cart/coupon', 'GET /auth/me');
    await page.goto(entry.miniapp);
    // Phiên khôi phục bất đồng bộ: đo trước khi đăng nhập xong sẽ đo màn của khách chưa đăng nhập.
    await expect
      .poll(() => api.callsTo('POST', '/auth/guest').length + api.callsTo('POST', '/auth/zalo-mini-app').length + api.callsTo('POST', '/auth/refresh').length, { timeout: 8000 })
      .toBeGreaterThan(0);
    await settle(page);
    // Màn bị chuyển hướng (đăng nhập, về giỏ) sẽ đo nhầm màn khác dưới tên này.
    expect(pathnameOf(page.url()), `${entry.miniapp}: bị chuyển hướng sang màn khác`).toBe(pathnameOf(new URL(entry.miniapp, page.url()).href));
    // Quét mã chỉ có ô nhập mã khi cấu hình bật; thiếu ô này thì màn đo là màn trống.
    if (entry.key === '/points/scan') await expect(page.locator('input:visible').first(), 'Quét mã: chưa dựng ô nhập mã').toBeVisible();
    const result = await auditScreen(page, 'miniapp', entry.name);
    expect(result.controls, `${entry.name} 360px: bộ dò chỉ xét ${result.controls} điều khiển (màn chưa dựng hay bị phủ)`).toBeGreaterThanOrEqual(MIN_CONTROLS);
    expect(result.unexpected, `${entry.name} 360px: điều khiển dưới 44 × 44px (đo cả trang)`).toEqual([]);
  });
}
