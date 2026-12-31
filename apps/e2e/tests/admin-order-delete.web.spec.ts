import { expect, test, type MockApi } from './support/mock-api';

/**
 * Xoá đơn đã huỷ ở tab Đơn hàng, 390px và 1280px: nút mờ kèm lý do trên đơn không đủ điều kiện, MỘT hộp xác nhận, mục Đã xoá ghi đơn
 * chưa xoá được trên Pancake. Mock mọi lệnh gọi /api/. Đặt ANH_DIR thì ghi ảnh vào đó.
 */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

const order = (id: string, status: string, deleteBlock: string | null) => ({
  id,
  code: `TBTHU${id.toUpperCase()}`,
  status,
  type: 'RETAIL',
  total: 185000,
  subtotal: 160000,
  discount: 0,
  shippingFee: 25000,
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  createdAt: '2026-12-30T03:00:00.000Z',
  user: { id: 'u1', fullName: 'Khách thử', phone: '0900000000' },
  shippingAddress: { recipient: 'Khách thử', phone: '0900000000', street: '1 Đường Thử', ward: 'Phường Thử', district: '', province: 'Hà Nội' },
  items: [],
  allowedTransitions: [],
  deleteBlock,
});

const ORDERS = [
  order('a1', 'CANCELLED', null),
  order('a2', 'CANCELLED', null),
  order('a3', 'CONFIRMED', 'Chỉ xoá đơn đã huỷ'),
  { ...order('a4', 'CANCELLED', null), paymentMethod: 'BANK_TRANSFER', recentTransfer: true },
];

function mockAdmin(api: MockApi) {
  const sent: unknown[] = [];
  let deleted = false;
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.on('GET', '/admin/orders', () => {
    const data = deleted ? ORDERS.slice(2) : ORDERS;
    return { data, meta: { page: 1, limit: 20, total: data.length, totalPages: 1 } };
  });
  api.on('GET', '/admin/order-deletions', () => ({
    enabled: true,
    deletable: deleted ? [] : ORDERS.slice(0, 2).map((o) => ({ id: o.id, code: o.code })),
    deleted: deleted
      ? ORDERS.slice(0, 2).map((o, i) => ({
          id: o.id,
          code: o.code,
          total: o.total,
          createdAt: o.createdAt,
          deletedAt: '2027-01-01T01:00:00.000Z',
          deletedByName: 'Test Admin',
          pancakeDeleteStatus: i === 0 ? 'DELETED' : 'FAILED',
          pancakeDeleteError: i === 0 ? null : 'Pancake không phản hồi.',
        }))
      : [],
  }));
  api.on('POST', '/admin/order-deletions', ({ call }) => {
    sent.push(call.body);
    deleted = true;
    return { deleted: ORDERS.slice(0, 2).map((o) => ({ id: o.id, code: o.code })), skipped: [] };
  });
  api.allowUnmocked('GET /admin/orders/status-counts', 'GET /admin/ops/inbox','GET /me/loyalty/member-card', 'GET /admin/customer-refunds', 'GET /admin/dealer-reward-claims', 'GET /admin/payouts');
  return sent;
}

for (const width of [390, 1440] as const) {
  test(`admin xoá đơn đã huỷ ${width}px`, async ({ page, api }, testInfo) => {
    test.skip(testInfo.project.name !== 'Web Customer Mobile', 'Một project đủ: khổ do spec tự đặt');
    const shot = async (name: string) => {
      if (process.env.ANH_DIR) await page.screenshot({ path: `${process.env.ANH_DIR}/${name}-${width}.png` });
    };
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => localStorage.setItem('tubu_web_session', '1'));
    const sent = mockAdmin(api);
    await page.goto('/admin?tab=orders');

    await expect(page.getByRole('button', { name: 'Xoá đơn TBTHUA3' })).toBeDisabled();
    await expect(page.getByText('Chỉ xoá đơn đã huỷ')).toBeVisible();
    await shot('1-danh-sach');

    const dialog = page.getByRole('dialog').or(page.getByRole('alertdialog'));
    await page.getByRole('button', { name: 'Xoá đơn TBTHUA4' }).click();
    await expect(dialog).toContainText('Đơn chuyển khoản mới huỷ, tiền có thể về trễ.');
    await shot('2-nhac-chuyen-khoan');
    await dialog.getByRole('button', { name: /^(Huỷ|Hủy|Không|Đóng|Thôi)/ }).click();
    await expect(dialog).toBeHidden();

    await page.getByRole('button', { name: 'Xoá đơn đã huỷ (2)' }).click();
    await expect(dialog).not.toContainText('tiền có thể về trễ');
    await expect(dialog).toContainText('TBTHUA1, TBTHUA2');
    await expect(dialog).toContainText('Xoá cả trên Pancake');
    await shot('2-xac-nhan');
    await dialog.getByRole('button', { name: 'Xoá', exact: true }).click();

    await expect(page.getByText('Đã xoá 2 đơn.')).toBeVisible();
    expect(sent).toEqual([{ ids: ['a1', 'a2'] }]);
    await page.getByRole('button', { name: /^Đã xoá \(2\)/ }).click();
    await expect(page.getByText('Chưa xoá trên Pancake: Pancake không phản hồi.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Thử lại' })).toBeVisible();
    await shot('3-da-xoa');

    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}
