import { expect, test, type MockApi } from './support/mock-api';
import type { Page } from '@playwright/test';

/**
 * Admin > Gian hàng > chi tiết: giao gian hàng đối tác cho người phụ trách khác. Hộp xác nhận nêu tên gian hàng, tên người, tài khoản nhận
 * tiền đối soát (đã che); còn đơn hay phiếu dở thì không mở hộp, nêu lý do. 375px và 1280px, không tràn ngang. Mock mọi lệnh gọi /api/: KHÔNG cần API/DB. Ảnh chụp ra `OWNER_SHOTS_DIR` khi đặt biến này.
 */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const SHOTS = process.env.OWNER_SHOTS_DIR;

const OWNER = { id: 'old', fullName: 'Hà Thu', phone: '0900000009', role: 'DEALER', isBlocked: false };
const ROW = {
  id: 'sf1', slug: 'cho-deli', title: 'Chợ Deli (TP.HCM)', type: 'MERCHANT', isPartner: true, isSample: false, isPublished: false, publishedAt: null, approved: true, approvedAt: '2026-12-01T00:00:00.000Z',
  contentChangedAt: null, takenDownAt: null, takenDownReason: null, createdAt: '2026-11-20T00:00:00.000Z', updatedAt: '2026-12-10T00:00:00.000Z', ownerUserId: 'old', owner: OWNER,
  itemCount: 12, publicVisible: false, hiddenReason: null,
};
const DETAIL = { ...ROW, headerNote: 'Thực phẩm tươi giao trong ngày', avatarUrl: null, coverUrl: null, subdomain: null, collections: [] };
const CLEAN = { openOrders: 0, returning: 0, unsettledSales: 0, unsettledReversals: 0, consignmentPending: 0, pendingPayouts: 0, liveOrders: 0, payouts: 0 };
const IMPACT = { storefrontId: 'sf1', title: ROW.title, currentOwner: OWNER, blockers: CLEAN, blockedReason: null as string | null, bank: { bankName: 'VCB', accountNoMasked: '••••••3344', accountName: 'CTY CHO DELI' } };
const NEW_OWNER = { id: 'new', fullName: 'Lan Phương', phone: '0911222333', role: 'DEALER' };

const BLOCKED = 'Chưa giao được cho người khác: gian hàng còn 3 đơn chưa giao xong; 1 phiếu đối soát chưa tất toán (kể cả phiếu âm còn nợ Tubu). Giao hết đơn, lập phiếu và chuyển tiền cho xong rồi giao lại, vì tiền của các khoản này sẽ về tài khoản ngân hàng của gian hàng mà người mới sửa được.';

function mockAdmin(api: MockApi, impact = IMPACT) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/storefronts', { data: [ROW], meta: { page: 1, limit: 50, total: 1 }, changedAfterApproval: 0 });
  api.get('/admin/storefronts/sf1', DETAIL);
  api.get('/admin/storefronts/sf1/owner-change', impact);
  api.get('/admin/users', { data: [NEW_OWNER], meta: { page: 1, limit: 8, total: 1 } });
  api.post('/admin/storefronts/sf1/owner', { storefrontId: 'sf1', owner: NEW_OWNER, previousOwnerUserId: 'old' });
  api.allowUnmocked('GET /admin/ops/inbox', 'GET /admin/customer-refunds', 'GET /admin/orders', 'GET /admin/dealer-reward-claims', 'GET /admin/payouts', 'GET /me/loyalty/member-card', 'GET /admin/dashboard/stats');
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

for (const width of [375, 1280] as const) {
  test.describe(`admin: giao gian hàng cho người khác ${width}px`, () => {
    test.beforeEach(({}, testInfo) => {
      test.skip(testInfo.project.name !== 'Web Customer Mobile', 'Một project đủ: khổ do spec tự đặt');
    });

    test('chọn người, hộp xác nhận nêu đủ tên và tài khoản nhận tiền; xác nhận gửi đúng chủ cũ đã thấy', async ({ page, api }) => {
      mockAdmin(api);
      await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/admin?tab=storefronts');
      await page.getByRole('button', { name: 'Xem' }).first().click();
      const drawer = page.getByRole('dialog').first();
      await expect(drawer.getByText('Giao cho người phụ trách khác')).toBeVisible();
      await expect(drawer.getByRole('button', { name: 'Giao gian hàng' })).toBeDisabled();

      await drawer.getByLabel('Chọn người làm chủ gian hàng').fill('0911');
      await drawer.getByRole('option').first().click();
      await expect(drawer.getByRole('button', { name: 'Giao gian hàng' })).toBeEnabled();
      if (SHOTS) await drawer.screenshot({ path: `${SHOTS}/owner-drawer-${width}.png` });

      await drawer.getByRole('button', { name: 'Giao gian hàng' }).click();
      const box = page.getByRole('alertdialog');
      await expect(box).toContainText('Chợ Deli (TP.HCM)');
      await expect(box).toContainText('Lan Phương');
      await expect(box).toContainText('không còn đơn hay phiếu đối soát nào dở');
      await expect(box).toContainText('VCB ••••••3344 (CTY CHO DELI)');
      await expect(box).toContainText('Người mới sửa được tài khoản này');
      expect(await noOverflow(page)).toBe(true);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/owner-confirm-${width}.png` });

      const posted = page.waitForRequest((r) => r.url().endsWith('/admin/storefronts/sf1/owner') && r.method() === 'POST');
      await box.getByRole('button', { name: 'Giao gian hàng' }).click();
      expect((await posted).postDataJSON()).toEqual({ userId: 'new', expectedOwnerUserId: 'old' });
      await expect(drawer.getByText(/Đã giao "Chợ Deli \(TP\.HCM\)" cho/)).toBeVisible();
    });

    test('còn đơn và phiếu dở: không mở hộp xác nhận, nêu đúng lý do, không gửi lệnh đổi chủ', async ({ page, api }) => {
      mockAdmin(api, { ...IMPACT, blockers: { ...CLEAN, openOrders: 3, liveOrders: 3, pendingPayouts: 1, payouts: 1 }, blockedReason: BLOCKED });
      await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/admin?tab=storefronts');
      await page.getByRole('button', { name: 'Xem' }).first().click();
      const drawer = page.getByRole('dialog').first();
      await drawer.getByLabel('Chọn người làm chủ gian hàng').fill('0911');
      await drawer.getByRole('option').first().click();
      await drawer.getByRole('button', { name: 'Giao gian hàng' }).click();
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
      await expect(drawer).toContainText('3 đơn chưa giao xong');
      await expect(drawer).toContainText('1 phiếu đối soát chưa tất toán');
      expect(await noOverflow(page)).toBe(true);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/owner-blocked-${width}.png` });
      expect(api.callsTo('POST', '/admin/storefronts/:id/owner')).toHaveLength(0);
    });
  });
}
