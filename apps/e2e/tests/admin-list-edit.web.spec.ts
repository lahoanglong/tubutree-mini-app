import type { Page } from '@playwright/test';
import { expect, test, type MockApi } from './support/mock-api';

/**
 * Admin > Kiểm tra catalog > "Dán danh sách sửa món": dán, xem trước từng dòng, áp dụng, hoàn tác cả lượt; và thẻ số lượt mở màn ở Sức khoẻ hệ thống.
 * 390px và 1280px, không tràn ngang. Mock mọi lệnh gọi /api/: KHÔNG cần API/DB. Ảnh chụp ra `LIST_EDIT_SHOTS_DIR` khi đặt biến này.
 */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const SHOTS = process.env.LIST_EDIT_SHOTS_DIR;
const LONG_NAME = 'Bó hoa hồng Ecuador đỏ phối baby trắng gói giấy kraft, size lớn 50 bông (đặt trước 1 ngày)';
const PLAN = {
  kind: 'OCCASION_ADD',
  planHash: 'hash-1',
  counts: { total: 4, change: 2, same: 1, error: 1 },
  lines: [
    { line: 1, code: 'bo-hong', productId: 'p1', productName: LONG_NAME, before: 'Chưa có dịp', after: 'Noel', status: 'CHANGE', reason: null },
    { line: 2, code: 'bo-ly', productId: 'p2', productName: 'Bó ly trắng', before: 'Sinh nhật', after: 'Sinh nhật, Noel', status: 'CHANGE', reason: null },
    { line: 3, code: 'bo-cuc', productId: 'p3', productName: 'Bó cúc', before: 'Noel', after: 'Noel', status: 'SAME', reason: 'Đã đúng sẵn, không cần đổi.' },
    { line: 4, code: 'https://tubutree.com/san-pham/mon-khong-con-ban-nua-duong-dan-rat-dai-khong-co-dau-cach', productId: null, productName: null, before: '', after: '', status: 'ERROR', reason: 'Không tìm thấy món nào có mã này. Dùng đường dẫn (slug), SKU, mã Pancake hoặc link trang sản phẩm.' },
  ],
};
const RUN = { id: 'r1', kind: 'OCCASION_ADD', actorName: 'Test Admin', total: 4, planned: 2, applied: 2, conflicts: 0, createdAt: '2026-12-24T03:00:00.000Z', finishedAt: '2026-12-24T03:00:02.000Z', undoneAt: null, undoSkipped: 0 };

function mockAdmin(api: MockApi) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/product-list-edits', [RUN]);
  api.post('/admin/product-list-edits/preview', PLAN);
  api.post('/admin/product-list-edits/apply', { id: 'r1', applied: 2, conflicts: [] });
  api.post('/admin/product-list-edits/r1/undo', { id: 'r1', undone: 2, skipped: [] });
  api.get('/admin/screen-views', {
    days: 30, from: '2026-11-25', since: '2026-12-24',
    screens: [
      { screen: 'orders', views: 128, lastDay: '2026-12-24', roles: [{ role: 'CSKH+KHO', views: 90 }, { role: 'ADMIN', views: 38 }] },
      { screen: 'cam-nang', views: 9, lastDay: '2026-12-24', roles: [{ role: 'MARKETING', views: 9 }] },
    ],
  });
  // Các khối khác của khung quản trị và hai tab này không thuộc spec: để chúng 404 thay vì mock giả.
  api.allowUnmocked(
    'GET /admin/ops/inbox', 'GET /admin/customer-refunds', 'GET /admin/orders', 'GET /admin/dealer-reward-claims', 'GET /admin/payouts', 'GET /me/loyalty/member-card', 'GET /admin/dashboard/stats',
    'GET /admin/catalog-quality/pancake-zero-price', 'GET /admin/catalog-quality/advisor-stats', 'GET /admin/ops/health', 'GET /admin/partner-b2c/failed-orders', 'GET /admin/perf/vitals',
  );
}
const open = async (page: Page, api: MockApi, width: number, tab: string) => {
  mockAdmin(api);
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/admin?tab=${tab}`);
};
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

for (const width of [390, 1280] as const) {
  test.describe(`admin: dán danh sách sửa món ${width}px`, () => {
    test('dán, xem trước, áp dụng rồi hoàn tác cả lượt', async ({ page, api }) => {
      const counted = page.waitForRequest((r) => r.url().endsWith('/admin/screen-views') && r.method() === 'POST');
      await open(page, api, width, 'catalogQuality');
      expect((await counted).postDataJSON()).toEqual({ screen: 'catalogQuality' });
      await page.getByRole('button', { name: /^Dán danh sách sửa món/ }).click();
      const box = page.getByRole('group', { name: 'Dán danh sách sửa món' });
      await box.getByLabel('Mỗi dòng một món: mã món, giá trị').fill('bo-hong, Noel\nbo-ly, Noel\nbo-cuc, Noel\nmon-khong-con, Noel');
      await box.getByRole('button', { name: 'Xem trước' }).click();
      await expect(box.getByText('Không tìm thấy món nào có mã này')).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      if (SHOTS) await box.screenshot({ path: `${SHOTS}/list-error-${width}.png` });

      await box.getByRole('button', { name: 'Sẽ đổi (2)' }).click();
      await expect(box.getByText(LONG_NAME)).toBeVisible();
      if (SHOTS) await box.screenshot({ path: `${SHOTS}/list-change-${width}.png` });

      await box.getByRole('button', { name: 'Áp dụng 2 dòng' }).click();
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/list-confirm-${width}.png` });
      const applied = page.waitForRequest((r) => r.url().endsWith('/product-list-edits/apply'));
      await page.getByRole('alertdialog').getByRole('button', { name: 'Áp dụng 2 dòng' }).click();
      expect((await applied).postDataJSON()).toMatchObject({ kind: 'OCCASION_ADD', planHash: 'hash-1' });
      await expect(box.getByRole('status')).toContainText('Đã sửa 2 dòng');

      await box.getByRole('button', { name: 'Hoàn tác' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Hoàn tác' }).click();
      await expect(box.getByRole('status')).toContainText('Đã hoàn tác 2 dòng');
      expect(await noOverflow(page)).toBe(true);
      if (SHOTS) await box.screenshot({ path: `${SHOTS}/list-undone-${width}.png` });
    });

    test('thẻ Lượt mở màn quản trị: số theo vai và các màn chưa ai mở', async ({ page, api }) => {
      await open(page, api, width, 'opsHealth');
      const card = page.getByRole('region', { name: 'Lượt mở màn quản trị', exact: true });
      await expect(card.getByText('CSKH + KHO 90')).toBeVisible();
      await card.getByText(/màn chưa ai mở/).click();
      await expect(card.getByText(/Kiểm tra catalog/)).toBeVisible();
      expect(await noOverflow(page)).toBe(true);
      if (SHOTS) await card.screenshot({ path: `${SHOTS}/screens-${width}.png` });
    });
  });
}
