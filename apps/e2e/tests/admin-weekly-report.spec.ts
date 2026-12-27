import { test, expect, type MockApi } from './support/mock-api';

/**
 * Admin: Báo cáo, tab "Tuần" (chỉ đọc), mở bằng link cũ `/admin/bao-cao-tuan`: sáu số so tuần trước, bước rơi nhiều nhất, nguồn, bài, cụm tìm không ra, nút chép tóm tắt. Kiểm ở 375px
 * và 1440px: không tràn ngang. Mock mọi lệnh gọi /api/ nên KHÔNG cần API/DB. Có VISUAL_DIR thì chụp cả trang.
 */
const LOGIN = (role: 'ADMIN' | 'STAFF') => ({
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role, fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
});

const DATA = {
  generatedAt: '2027-01-04T03:05:00.000Z',
  week: { from: '2026-12-28', to: '2027-01-03' },
  previousWeek: { from: '2026-12-21', to: '2026-12-27' },
  minSessions: 30,
  metrics: [
    { key: 'sessions', current: 12_480, previous: 10_020, changePct: 24.6 },
    { key: 'product_viewed', current: 6_310, previous: 6_900, changePct: -8.6 },
    { key: 'add_or_buy', current: 742, previous: 655, changePct: 13.3 },
    { key: 'checkout_started', current: 301, previous: 288, changePct: 4.5 },
    { key: 'orders', current: 118, previous: 126, changePct: null },
    { key: 'repeat_orders', current: 41, previous: 33, changePct: null },
  ],
  pendingOrders: 37,
  sources: [
    { key: 'google', sessions: 4_102, previousSessions: 3_020, orderSessions: 44, orderRatePct: 1.1 },
    { key: 'zalo_oa', sessions: 2_230, previousSessions: 2_410, orderSessions: 51, orderRatePct: 2.3 },
    { key: 'facebook', sessions: 1_005, previousSessions: 990, orderSessions: 9, orderRatePct: 0.9 },
    { key: 'ctv', sessions: 312, previousSessions: 120, orderSessions: 12, orderRatePct: 3.8 },
    { key: 'chatgpt', sessions: 21, previousSessions: 8, orderSessions: 1, orderRatePct: null },
  ],
  unknownSourceSessions: 4_810,
  worstDrop: { from: 'product_viewed', to: 'add_or_buy', entered: 6_310, lost: 5_568, lostPct: 88.2 },
  articles: [
    { id: 'a1', title: 'Giặt đồ sơ sinh lần đầu: nước giặt nào dịu cho da bé và cách xả sạch bọt', productTaps: 212, orders: 6 },
    { id: 'a2', title: 'Làm sạch bếp nhiều dầu mỡ', productTaps: 143, orders: 3 },
    { id: 'a3', title: 'Khử mùi tủ lạnh trước Tết', productTaps: 88, orders: 0 },
    { id: 'a4', title: 'Tắm nước mùi già tất niên', productTaps: 61, orders: 1 },
    { id: 'a5', title: 'Chọn hoa Tết để bàn', productTaps: 40, orders: 0 },
  ],
  zeroResults: ['nước rửa chén quế', 'xà bông cục', 'bột giặt', 'tinh dầu tràm', 'khăn giấy tre', 'nến thơm', 'sữa tắm bé', 'túi rác tự huỷ', 'kem đánh răng', 'dầu gội bồ kết'].map(
    (term, i) => ({ term, count: 31 - i * 3, people: 12 - i }),
  ),
  cancelReasons: [
    { key: 'OUT_OF_STOCK', orders: 9 },
    { key: 'WRONG_INFO', orders: 4 },
    { key: 'UNKNOWN', orders: 2 },
  ],
};

function mockAdmin(api: MockApi, role: 'ADMIN' | 'STAFF' = 'ADMIN') {
  api.post('/auth/refresh', LOGIN(role));
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
  api.get('/admin/growth/weekly', DATA);
}

for (const vp of [
  { width: 375, height: 812 },
  { width: 1440, height: 900 },
]) {
  test(`bao-cao-tuan ${vp.width}px: đủ khối, chép được tóm tắt, không tràn ngang`, async ({ page, api, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize(vp);
    mockAdmin(api);
    await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await page.goto('/admin/bao-cao-tuan');
    const main = page.locator('main');
    await expect(main).toContainText('28/12/2026 – 03/01/2027', { timeout: 15_000 });
    await expect(page).toHaveURL(/\/admin\?tab=reportWeekly$/);
    await expect(page.getByRole('tab', { name: 'Tuần' })).toHaveAttribute('aria-selected', 'true');
    await expect(main.locator('section')).toHaveCount(5);
    await expect(main.getByRole('region', { name: 'Đơn huỷ theo lý do' }).getByRole('listitem')).toHaveText(['Hết hàng9 đơn', 'Sai giá hoặc sai thông tin món4 đơn', 'Không rõ2 đơn']);
    await expect(main).toContainText('mất 5.568 trên 6.310 phiên (88,2%)');
    await expect(main).toContainText('Còn 37 đơn chưa thu tiền');
    const dir = process.env.VISUAL_DIR;
    if (dir) await page.screenshot({ path: `${dir}/bao-cao-tuan-${vp.width}.png`, fullPage: true });

    const copy = page.getByRole('button', { name: 'Chép tóm tắt' });
    expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await copy.click();
    await expect(page.getByRole('button', { name: 'Đã chép' })).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain('Phiên: 12.480 (+24,6%)');
    expect(text).toContain('Tìm không ra: nước rửa chén quế (31)');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

for (const [link, tab, url] of [
  ['/admin/theo-doi-1212', 'Doanh thu', /\/admin\?tab=reports$/],
  ['/admin?tab=dashboard', 'Doanh thu', /\/admin\?tab=reports$/],
  ['/admin?tab=growth', 'Phễu mua', /\/admin\?tab=reportFunnel$/],
  ['/admin?tab=launchWatch', 'Phễu mua', /\/admin\?tab=reportFunnel$/],
] as const) {
  test(`link cũ ${link} mở Báo cáo, tab ${tab}`, async ({ page, api }) => {
    mockAdmin(api);
    // Chỉ kiểm nơi đến; số liệu của tab đó có spec riêng.
    api.allowUnmocked('GET /admin/dashboard/:a', 'GET /admin/reports/:a', 'GET /admin/analytics/:a', 'GET /admin/growth/overview');
    await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await page.goto(link);
    await expect(page.getByRole('tablist', { name: 'Mục Báo cáo' }).getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
    await expect(page).toHaveURL(url);
  });
}

test('bao-cao-tuan: nhân viên mở link cũ thì về tab của mình, không gọi số liệu tuần', async ({ page, api }) => {
  mockAdmin(api, 'STAFF');
  api.get('/admin/ops/access', { staffPermissions: ['MARKETING'] });
  api.get('/admin/reports/vertical-funnel', { range: { from: '2026-12-05', to: '2027-01-03', days: 30 }, verticals: [] });
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/bao-cao-tuan');
  await expect(page.getByRole('heading', { name: 'Phễu đơn theo mảng' })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => api.calls.some((c) => c.path === '/admin/reports/vertical-funnel')).toBe(true);
  await expect(page.getByRole('button', { name: 'Chép tóm tắt' })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Tuần' })).toHaveCount(0);
  expect(api.calls.some((c) => c.path === '/admin/growth/weekly')).toBe(false);
});
