import { expect, test, type MockApi } from './support/mock-api';
import type { ZoneLight, ZoneLightKey, ZonesReadinessDto } from '@tubutree/shared-types';

/**
 * R43: thẻ "Sẵn sàng mở bán Thực phẩm và Hoa" ở Tổng quan admin, 360px và 768px. Thẻ phản ánh ĐÚNG dữ liệu máy chủ trả (năm đèn, số điều kiện còn thiếu,
 * khu nào đang bật công khai), công tắc thử nghiệm nội bộ chỉ ghi đúng MỘT khoá và không có nút mở bán cho khách. Mock mọi lệnh gọi /api/: KHÔNG cần API/DB.
 */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

const FLAGS = { zonesEnabled: false, foodEnabled: false, flowerEnabled: false, hcmOnlyEnabled: true, internalPreviewEnabled: false };
const ok = (key: ZoneLightKey, label: string, detail: string): ZoneLight => ({ key, label, ok: true, detail });
const bad = (key: ZoneLightKey, label: string, detail: string): ZoneLight => ({ key, label, ok: false, detail });
const dto = (over: Partial<ZonesReadinessDto>): ZonesReadinessDto => ({
  generatedAt: '2026-12-12T03:00:00.000Z',
  lights: [],
  ready: false,
  flags: FLAGS,
  internalPreviewUserCount: 0,
  excludedWardCount: 0,
  storefronts: [],
  ...over,
});

const GREEN = [
  ok('wards', 'Danh sách phường loại trừ', '12 mã phường loại (Bình Dương cũ, Bà Rịa-Vũng Tàu cũ) đã nạp.'),
  ok('storefronts', 'Gian hàng Thực phẩm và Hoa', 'Thực phẩm: cho-deli (chưa công khai); Hoa: la-vie-est-belle (chưa công khai).'),
  ok('owners', 'Gian hàng có chủ vào được Cổng người bán', 'Thực phẩm: cho-deli có chủ; Hoa: la-vie-est-belle có chủ.'),
  ok('skus', 'Ít nhất 10 SKU mỗi khu', 'Thực phẩm 10/10 (0 đang bật), Hoa 10/10 (0 đang bật).'),
  ok('checkout', 'Checkout đóng an toàn', 'Hàng rào Chỉ giao TP.HCM đang BẬT ở báo giá, đặt đơn và khách sửa địa chỉ.'),
];
const PROD_NOW = [
  bad('wards', 'Danh sách phường loại trừ', 'Chưa có mã phường loại hợp lệ: phường Bình Dương cũ và Bà Rịa-Vũng Tàu cũ lọt hàng rào, và checkout đang ĐÓNG mọi đơn Thực phẩm/Hoa.'),
  bad('storefronts', 'Gian hàng Thực phẩm và Hoa', 'Chưa có gian hàng: cho-deli (Thực phẩm), la-vie-est-belle (Hoa).'),
  bad('owners', 'Gian hàng có chủ vào được Cổng người bán', 'Khu Thực phẩm chưa có gian hàng "cho-deli" nên khách không mua được.'),
  bad('skus', 'Ít nhất 10 SKU mỗi khu', 'Chưa có số liệu.'),
  GREEN[4]!,
];

function mockAdmin(api: MockApi, readiness: ZonesReadinessDto) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/zones-readiness', readiness);
  api.get('/admin/dashboard/stats', {
    totalRevenue: 0, totalOrders: 0, pendingOrders: 0, shippingOrders: 0, deliveredOrders: 0, cancelledOrders: 0,
    totalUsers: 0, totalAffiliates: 0, totalProducts: 0, plantedTreesCount: 0, recentOrders: [],
  });
  // Các khối khác của khung quản trị (Hôm nay, hoàn tiền, thưởng đại lý, chi trả) không thuộc spec này: để chúng 404 thay vì mock giả.
  api.allowUnmocked('GET /admin/ops/inbox', 'GET /admin/customer-refunds', 'GET /admin/orders', 'GET /admin/dealer-reward-claims', 'GET /admin/payouts', 'GET /me/loyalty/member-card', 'GET /admin/analytics/zone-funnel');
}

for (const width of [360, 768] as const) {
  test.describe(`admin: thẻ Sẵn sàng mở bán Thực phẩm và Hoa ${width}px`, () => {
    test.beforeEach(({}, testInfo) => {
      test.skip(testInfo.project.name !== 'Web Customer Mobile', 'Một project đủ: khổ do spec tự đặt');
    });

    const open = async (page: import('@playwright/test').Page, api: MockApi, d: ZonesReadinessDto) => {
      mockAdmin(api, d);
      await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/admin?tab=dashboard');
      await expect(page.getByRole('heading', { name: 'Sẵn sàng mở bán Thực phẩm và Hoa' })).toBeVisible();
    };

    test('đúng như PROD hiện tại: bốn đèn đỏ, "Còn 4 điều kiện chưa đạt", chưa khu nào bật cho khách, không có nút mở bán', async ({ page, api }) => {
      await open(page, api, dto({ lights: PROD_NOW }));
      const card = page.getByRole('region', { name: 'Sẵn sàng mở bán Thực phẩm và Hoa' });
      await expect(card.getByText('Còn 4 điều kiện chưa đạt')).toBeVisible();
      await expect(card.getByText('Hiện chưa bật khu nào cho khách.')).toBeVisible();
      await expect(card.getByText('Chưa đạt', { exact: true })).toHaveCount(4);
      await expect(card.getByText('Đạt', { exact: true })).toHaveCount(1);
      await expect(card.getByText(/lọt hàng rào/)).toBeVisible();
      await expect(card.getByRole('button', { name: /mở bán|bật khu|công khai/i })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    });

    test('đủ năm đèn: nhãn "Đủ điều kiện mở bán", năm dòng Đạt, khu vẫn chưa bật cho khách', async ({ page, api }) => {
      await open(page, api, dto({ lights: GREEN, ready: true, excludedWardCount: 12 }));
      const card = page.getByRole('region', { name: 'Sẵn sàng mở bán Thực phẩm và Hoa' });
      await expect(card.getByText('Đủ điều kiện mở bán')).toBeVisible();
      await expect(card.getByText('Đạt', { exact: true })).toHaveCount(5);
      await expect(card.getByText('Chưa đạt', { exact: true })).toHaveCount(0);
      await expect(card.getByText('Hiện chưa bật khu nào cho khách.')).toBeVisible();
    });

    test('một đèn đỏ là chưa đủ: hàng rào TP.HCM tắt thì đèn Checkout đỏ và nói cách bật lại', async ({ page, api }) => {
      const lights = [...GREEN.slice(0, 4), bad('checkout', 'Checkout đóng an toàn', 'Công tắc zones.hcm_only_enabled đang TẮT: hàng Thực phẩm/Hoa giao được ra ngoài TP.HCM. Bật lại trước khi mở khu.')];
      await open(page, api, dto({ lights, ready: false, flags: { ...FLAGS, hcmOnlyEnabled: false } }));
      const card = page.getByRole('region', { name: 'Sẵn sàng mở bán Thực phẩm và Hoa' });
      await expect(card.getByText('Còn 1 điều kiện chưa đạt')).toBeVisible();
      await expect(card.getByText(/zones\.hcm_only_enabled đang TẮT/)).toBeVisible();
    });

    test('khu Hoa đã bật công khai nhưng zones.enabled tắt: thẻ nói rõ (khách vẫn không thấy)', async ({ page, api }) => {
      await open(page, api, dto({ lights: GREEN, ready: true, flags: { ...FLAGS, flowerEnabled: true } }));
      await expect(page.getByText('Đang bật: Hoa (nhưng công tắc chung zones.enabled đang tắt).')).toBeVisible();
    });

    test('công tắc thử nghiệm nội bộ: bật chỉ ghi MỘT khoá zones.internal_preview_enabled=true, không đụng cờ công khai', async ({ page, api }) => {
      await open(page, api, dto({ lights: GREEN, ready: true }));
      api.put('/admin/config', { ok: true });
      const toggle = page.getByRole('switch', { name: 'Chế độ thử nghiệm nội bộ' });
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      await expect(page.getByText(/chưa ai thấy khu Thực phẩm/)).toBeVisible();
      const put = api.waitForCall('PUT', '/admin/config');
      await toggle.click();
      const call = await put;
      expect(call.body).toEqual({ key: 'zones.internal_preview_enabled', value: true });
      expect(api.callsTo('PUT', '/admin/config')).toHaveLength(1);
    });
  });
}
