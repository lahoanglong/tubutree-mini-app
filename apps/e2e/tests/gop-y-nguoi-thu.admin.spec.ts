import fs from 'fs';
import path from 'path';
import { test, expect, type MockApi } from './support/mock-api';
import type { AdminCoupon, AdminOrder, AdminUserDetail, Page, StaffPermission } from '../../web/src/lib/admin-client';
import type { Page as PwPage } from '@playwright/test';

/**
 * Góp ý của người dùng thử trang quản trị (29/12), phần nhìn thấy trên màn: tiền của đơn, báo thiếu quyền, mã không giới hạn lượt,
 * SĐT khách vãng lai, chuông Đơn mới. Mock mọi lệnh gọi /api. Ảnh chỉ chụp khi đặt GOPY_SHOT_DIR, chụp trước khi kiểm để mã cũ cũng có ảnh.
 */
const VIEWPORTS = [
  { width: 1280, height: 900, tag: '1280' },
  { width: 390, height: 844, tag: '390' },
] as const;

function mockStaff(api: MockApi, staffPermissions: StaffPermission[]) {
  api.post('/auth/refresh', {
    accessToken: 'mock-admin-access-token',
    refreshToken: 'mock-admin-refresh-token',
    user: { id: 'staff-1', role: 'STAFF', fullName: 'Nhân Viên Thử', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'STAFF1' },
  });
  api.get('/admin/ops/access', { role: 'STAFF', staffPermissions });
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/me/notifications/unread-count', { count: 7 });
  api.allowUnmocked('GET /admin/:a', 'GET /admin/:a/:b', 'GET /admin/:a/:b/:c', 'GET /me/:a', 'GET /config/public', 'GET /me/:a/:b', 'GET /:a', 'GET /:a/:b');
}

const pageOf = <T>(data: T[]): Page<T> => ({ data, meta: { page: 1, limit: 20, total: data.length } });

const ORDER: AdminOrder = {
  id: 'o1',
  code: 'TT-20261229-KH01',
  status: 'CONFIRMED',
  type: 'RETAIL',
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  subtotal: 200_000,
  discount: 50_000,
  couponCode: 'XANH10',
  couponDiscount: 20_000,
  comboDiscount: 0,
  tierDiscount: 0,
  pointsDiscount: 30_000,
  pointsUsed: 30_000,
  shippingFee: 25_000,
  total: 175_000,
  createdAt: '2026-12-29T03:00:00.000Z',
  user: { id: 'guest-1', phone: null, fullName: 'Khách Thử' },
  items: [{ id: 'i1', productName: 'Nước rửa chén Tubu', variationName: '1L', unitPrice: 100_000, quantity: 2, total: 200_000 }],
};

const GUEST: AdminUserDetail = {
  user: {
    id: 'guest-1',
    fullName: 'Khách Thử',
    phone: null,
    guestPhone: '0900000123',
    email: null,
    role: 'CUSTOMER',
    staffPermissions: [],
    referralCode: null,
    pointsBalance: 0,
    pointsConvertedBalance: 0,
    walletBalance: 0,
    isBlocked: false,
    blockedAt: null,
    blockedReason: null,
    affiliateRevokedAt: null,
    createdAt: '2026-12-28T03:00:00.000Z',
    tier: null,
  },
  orders: { items: [], total: 0 },
  wallet: [],
  points: [],
  roleHistory: [],
  blockHistory: [],
  grants: [],
};

const COUPON: AdminCoupon = {
  id: 'c1',
  code: 'TETXANH',
  type: 'PERCENT',
  value: 10,
  minOrder: 199_000,
  maxDiscount: 50_000,
  startAt: '2026-01-01T00:00:00.000Z',
  endAt: '2099-12-31T16:59:59.000Z',
  usageLimit: null,
  perUserLimit: 1,
  scope: 'PUBLIC',
  isActive: true,
  redeemedCount: 0,
};

function mockOrder(api: MockApi) {
  api.get('/admin/orders', pageOf([ORDER]));
  api.get('/admin/orders/status-counts', { all: 1, byStatus: { CONFIRMED: 1 } });
}
/** Máy tính mở dòng đơn trong bảng, điện thoại mở thẻ đơn thành ngăn kéo. */
async function openOrder(p: PwPage, narrow: boolean) {
  await p.goto('/admin?tab=orders');
  if (narrow) await p.getByRole('button', { name: new RegExp(ORDER.code) }).click({ timeout: 30_000 });
  else await p.getByRole('button', { name: 'Xem & Sửa', exact: true }).click({ timeout: 30_000 });
}

async function shot(p: PwPage, name: string) {
  const dir = process.env.GOPY_SHOT_DIR;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await p.screenshot({ path: path.join(dir, `${name}.png`), animations: 'disabled' });
}
const noOverflow = async (p: PwPage) => expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test.beforeEach(async ({ page: p }) => {
  await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
});

for (const vp of VIEWPORTS) {
  test.describe(`Góp ý người dùng thử ${vp.tag}px`, () => {
    test.beforeEach(async ({ page: p }) => p.setViewportSize({ width: vp.width, height: vp.height }));

    test('nhân viên CSKH thấy đủ tiền của đơn: mã giảm, điểm đã dùng, phí giao, tổng tiền', async ({ page: p, api }) => {
      mockStaff(api, ['CSKH']);
      mockOrder(api);
      await openOrder(p, vp.width < 768);
      const items = p.getByText('Sản phẩm trong đơn:');
      await expect(items).toBeVisible();
      await items.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await shot(p, `1-tien-don-${vp.tag}`);
      const money = p.getByRole('region', { name: 'Tiền của đơn', exact: true });
      await expect(money).toBeVisible();
      await expect(money.locator('dt')).toHaveText(['Tiền hàng', 'Mã giảm giá (XANH10)', 'Điểm Xanh (30.000 điểm)', 'Phí giao hàng', 'Tổng tiền']);
      await expect(money.locator('dd')).toHaveText(['200.000đ', '-20.000đ', '-30.000đ', '25.000đ', '175.000đ']);
      await expect(p.getByRole('region', { name: 'Hoá đơn bán hàng', exact: true })).toHaveCount(0);
      await noOverflow(p);
    });

    test('mở link màn không đủ quyền: vẫn chuyển sang màn mở được và nói rõ thiếu quyền gì', async ({ page: p, api }) => {
      mockStaff(api, ['KHO']);
      await p.goto('/admin?tab=users');
      await expect(p.getByRole('heading', { name: /^Việc đang chờ/ })).toBeVisible({ timeout: 30_000 });
      await shot(p, `3-thieu-quyen-${vp.tag}`);
      const note = p.locator('[data-denied-tab]');
      await expect(note).toContainText('Bạn chưa có quyền mở Người dùng. Cần nhóm Chăm sóc khách.');
      expect(new URL(p.url()).search).toBe('');
      await noOverflow(p);
      await note.getByRole('button', { name: 'Đóng thông báo thiếu quyền' }).click();
      await expect(note).toHaveCount(0);
    });

    test('mã không giới hạn lượt: ghi rõ không giới hạn', async ({ page: p, api }) => {
      mockStaff(api, ['MARKETING']);
      api.get('/admin/coupons', pageOf([COUPON]));
      await p.goto('/admin?tab=coupons');
      const row = p.locator('li').filter({ hasText: 'TETXANH' });
      await expect(row).toBeVisible({ timeout: 30_000 });
      await shot(p, `4-ma-giam-${vp.tag}`);
      await expect(row).toContainText('Đã dùng 0 lượt (không giới hạn)');
      await noOverflow(p);
    });

    test('hồ sơ khách vãng lai: hiện SĐT lấy từ đơn, ghi rõ nguồn', async ({ page: p, api }) => {
      mockStaff(api, ['CSKH']);
      mockOrder(api);
      api.get('/admin/users/:id/detail', GUEST);
      await openOrder(p, vp.width < 768);
      await p.getByRole('button', { name: 'Xem hồ sơ' }).click();
      const drawer = p.getByRole('dialog').filter({ hasText: 'Vai trò' });
      await expect(drawer).toBeVisible();
      await shot(p, `5-khach-vang-lai-${vp.tag}`);
      await expect(drawer).toContainText('0900000123');
      await expect(drawer).toContainText('Số trên đơn, chưa xác minh');
    });

    test('chuông ở đầu trang quản trị: số tin chưa đọc, dẫn tới trang Thông báo sẵn có', async ({ page: p, api }) => {
      mockStaff(api, ['KHO']);
      await p.goto('/admin');
      await expect(p.getByRole('heading', { name: /^Việc đang chờ/ })).toBeVisible({ timeout: 30_000 });
      await shot(p, `6-chuong-${vp.tag}`);
      const bell = p.locator('header').getByRole('link', { name: 'Thông báo, 7 chưa đọc' });
      await expect(bell).toBeVisible();
      await expect(bell).toHaveAttribute('href', '/tai-khoan/thong-bao');
      const box = (await bell.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(43.5);
      expect(box.height).toBeGreaterThanOrEqual(43.5);
      await noOverflow(p);
    });
  });
}
