import { test, expect, type MockApi } from './support/mock-api';
import type {
  AdminCustomerRefund,
  AdminExternalClaimRow,
  AdminOrder,
  AdminReview,
  AdminUser,
  AdminUserDetail,
  Page,
} from '../../web/src/lib/admin-client';
import type { Page as PwPage } from '@playwright/test';

/**
 * Bảng thử tay của trang quản trị (lần 2): chỉ các bước chưa spec nào kiểm. Mọi lệnh gọi /api được giả, không cần API/DB.
 * Phần máy chủ (tìm đúng đơn, chặn tự duyệt, ẩn đánh giá khỏi khách) do race-spec của apps/api giữ.
 */

const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

function mockAdmin(api: MockApi) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.allowUnmocked('GET /admin/:a', 'GET /admin/:a/:b', 'GET /admin/:a/:b/:c', 'GET /me/:a', 'GET /config/public', 'GET /me/:a/:b', 'GET /:a', 'GET /:a/:b', 'GET /admin/waste/users/:id/flags');
}

const pageOf = <T>(data: T[]): Page<T> => ({ data, meta: { page: 1, limit: 20, total: data.length } });

const CODE = 'TB2612290001';

const ORDER: AdminOrder = {
  id: 'o1',
  code: CODE,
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
  note: 'Giao giờ hành chính',
  createdAt: '2026-12-29T03:00:00.000Z',
  user: { id: 'u1', phone: '0900000123', fullName: 'Nguyễn Thị Hoa' },
  shippingAddress: { recipient: 'Nguyễn Thị Hoa', phone: '0900000123', street: '12 Lê Lợi', ward: 'Phường Bến Nghé', province: 'TP. Hồ Chí Minh' },
  items: [{ id: 'i1', productName: 'Nước rửa chén Tubu', variationName: '1L', unitPrice: 100_000, quantity: 2, total: 200_000 }],
};

function mockOrders(api: MockApi, rows: AdminOrder[] = [ORDER]) {
  api.get('/admin/orders', pageOf(rows));
  api.get('/admin/orders/status-counts', { all: rows.length, byStatus: { CONFIRMED: rows.length } });
}

const openDetail = (p: PwPage) => p.getByRole('button', { name: 'Xem & Sửa', exact: true }).first().click({ timeout: 30_000 });

test.use({ viewport: { width: 1280, height: 900 } });

test.beforeEach(async ({ page: p, api }) => {
  mockAdmin(api);
  await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
});

test('dòng 9: tin Đơn mới trong chuông dẫn tới đúng đơn, chi tiết đủ món, số lượng, địa chỉ, ghi chú, tổng tiền', async ({ page: p, api }) => {
  const body = `🛒 Đơn mới ${CODE}: 175.000đ, thu tiền khi nhận hàng. Vào trang quản trị → Đơn hàng để chuẩn bị hàng.`;
  api.get('/me/notifications/unread-count', { count: 1 });
  api.get('/me/notifications', [{ id: 'n1', templateCode: 'OPS_ORDER_NEW', payload: { body, data: { order_code: CODE } }, status: 'SENT', sentAt: new Date().toISOString() }]);
  api.post('/me/notifications/:id/read', { ok: true });
  mockOrders(api);

  await p.goto('/admin');
  await p.locator('header').getByRole('link', { name: 'Thông báo, 1 chưa đọc' }).click({ timeout: 30_000 });
  await p.getByRole('button', { name: /Đơn mới cần chuẩn bị/ }).click({ timeout: 30_000 });
  await p.getByRole('dialog', { name: 'Chi tiết thông báo' }).getByRole('link', { name: 'Mở đơn' }).click();
  await expect(p).toHaveURL(new RegExp(`tab=orders.*q=${CODE}`));
  await expect.poll(() => api.callsTo('GET', '/admin/orders').some((c) => c.query.get('search') === CODE), { timeout: 30_000 }).toBe(true);

  await openDetail(p);
  const item = p.getByText('Sản phẩm trong đơn:').locator('..');
  await expect(item).toContainText('Nước rửa chén Tubu (1L)');
  await expect(item).toContainText('2 x 100.000đ');
  const address = p.getByRole('region', { name: 'Địa chỉ giao hàng' });
  await expect(address).toContainText('Nguyễn Thị Hoa');
  await expect(address).toContainText('0900000123');
  await expect(address).toContainText('12 Lê Lợi, Phường Bến Nghé, TP. Hồ Chí Minh');
  await expect(p.getByText('Ghi chú từ khách:').locator('..')).toContainText('Giao giờ hành chính');
  await expect(p.getByRole('region', { name: 'Hoá đơn bán hàng' })).toContainText('175.000đ');
});

test('dòng 10: từ đơn xem được hồ sơ (đơn cũ đã giao, ngày tham gia) và tin Zalo đã gửi của đơn', async ({ page: p, api }) => {
  const profile: AdminUserDetail = {
    user: {
      id: 'u1', fullName: 'Nguyễn Thị Hoa', phone: '0900000123', email: null, role: 'CUSTOMER', staffPermissions: [], referralCode: null,
      pointsBalance: 0, pointsConvertedBalance: 0, walletBalance: 0, isBlocked: false, blockedAt: null, blockedReason: null,
      affiliateRevokedAt: null, createdAt: '2026-10-02T03:00:00.000Z', tier: null,
    },
    orders: {
      items: [{ id: 'o0', code: 'TB2611010009', status: 'DELIVERED', paymentMethod: 'COD', paymentStatus: 'PAID', total: 320_000, createdAt: '2026-11-01T03:00:00.000Z', fulfiller: 'TUBU' }],
      total: 1,
    },
    wallet: [], points: [], roleHistory: [], blockHistory: [], grants: [],
  };
  mockOrders(api);
  api.get('/admin/users/:id/detail', profile);
  api.get('/admin/orders/:id/zalo-messages', {
    orderCode: CODE,
    messages: [{ id: 'm1', eventType: 'order.confirmed', recipientRole: 'buyer', status: 'RESULT_SENT', reason: null, phone: '090****123', createdAt: '2026-12-29T03:05:00.000Z', at: '2026-12-29T03:06:00.000Z', fallbackChannel: null, fallbackAt: null }],
  });

  await p.goto('/admin?tab=orders');
  await openDetail(p);
  await p.getByRole('button', { name: 'Tin Zalo gửi khách' }).click();
  const zalo = p.getByRole('region', { name: 'Tin Zalo của đơn' });
  await expect(zalo).toContainText('Đã tới Zalo');
  await expect(zalo).toContainText('090****123');

  await p.getByRole('button', { name: 'Xem hồ sơ' }).click();
  const drawer = p.getByRole('dialog').filter({ hasText: 'Vai trò' });
  await expect(drawer).toContainText('TB2611010009');
  await expect(drawer).toContainText('Đã giao');
  await expect(drawer).toContainText('02/10/2026');
});

test('dòng 21: danh sách hoàn tiền cho biết mã đơn nào cần hoàn, bao nhiêu tiền, không gửi lệnh ghi nào', async ({ page: p, api }) => {
  const refund = (id: string, orderCode: string, amount: number): AdminCustomerRefund => ({
    id, orderId: `order-${id}`, orderCode, amount, phone: '0912345678', recipientName: 'Trần Thị B', customerUserId: null, kind: 'END_CUSTOMER', userId: null,
    bankName: null, bankAccountNo: null, bankAccountName: null, method: 'MANUAL_TRANSFER', status: 'PENDING', reason: 'CANCELLED', completedAt: null,
    completedBy: null, bankRef: null, adminNote: null, createdAt: '2026-12-28T03:00:00.000Z',
  });
  api.get('/admin/customer-refunds', pageOf([refund('r1', 'TB2612280001', 1_250_000), refund('r2', 'TB2612280002', 480_000)]));

  await p.goto('/admin?tab=customerRefunds');
  const r1 = p.locator('[data-refund-id="r1"]');
  await expect(r1).toContainText('TB2612280001', { timeout: 30_000 });
  await expect(r1).toContainText('1.250.000đ');
  const r2 = p.locator('[data-refund-id="r2"]');
  await expect(r2).toContainText('TB2612280002');
  await expect(r2).toContainText('480.000đ');
  expect(api.calls.filter((c) => c.method !== 'GET' && c.path.startsWith('/admin/') && c.path !== '/admin/screen-views')).toHaveLength(0);
});

test('dòng 23: đánh giá chờ duyệt bấm Duyệt, hỏi lại rồi gửi đúng lệnh duyệt và dòng chuyển sang Đang hiện', async ({ page: p, api }) => {
  const review = {
    id: 'rv1', rating: 5, comment: 'Rửa sạch, thơm nhẹ', images: [], videoUrl: 'https://youtu.be/abc123def45', isVisible: false, isVerified: true,
    awaitingApproval: true, mediaKey: 'media-key-1', createdAt: '2026-12-29T03:00:00.000Z',
    user: { id: 'u1', fullName: 'Nguyễn Thị Hoa', phone: null },
    product: { id: 'p1', name: 'Nước rửa chén Tubu', slug: 'nuoc-rua-chen' },
  } satisfies AdminReview & { user: unknown; product: unknown };
  let row: AdminReview = review;
  api.get('/admin/reviews', () => pageOf([row]));
  api.post('/reviews/:id/approve', () => {
    row = { ...row, awaitingApproval: false, isVisible: true };
    return { ok: true, isVisible: true, alreadyApproved: false, rewardPoints: 100, rewardSkipped: null };
  });

  await p.goto('/admin?tab=reviews');
  const card = p.getByRole('article').filter({ hasText: 'Rửa sạch, thơm nhẹ' });
  await expect(card).toContainText('Chờ duyệt', { timeout: 30_000 });
  await card.getByRole('button', { name: 'Duyệt', exact: true }).click();
  expect(api.callsTo('POST', '/reviews/:id/approve')).toHaveLength(0);
  await p.getByRole('alertdialog').getByRole('button', { name: 'Duyệt', exact: true }).click();

  await expect(card).toContainText('Đang hiện');
  await expect(card.getByRole('button', { name: 'Duyệt', exact: true })).toHaveCount(0);
  const calls = api.callsTo('POST', '/reviews/:id/approve');
  expect(calls).toHaveLength(1);
  expect(calls[0]!.path).toBe('/reviews/rv1/approve');
  expect(calls[0]!.body).toEqual({ mediaKey: 'media-key-1' });
});

test('dòng 32: yêu cầu tích điểm của nhân viên hiện mã, sàn, số điểm và lý do cần người khác duyệt', async ({ page: p, api }) => {
  const claim: AdminExternalClaimRow = {
    id: 'claim-staff', maskedCode: 'SPXVN0****89', externalOrderId: 'ext-1', pancakeOrderId: '90001', channel: 'Shopee', source: 'MARKETPLACE', userId: 'staff-1',
    userName: 'Nhân Viên Thử', userPhoneMasked: '090****567', orderPhoneMasked: '090****567', goodsValue: 250_000, points: 250, kind: 'PHONE', state: 'REVIEW',
    holdUntil: null, orderStatus: 'DELIVERED', reviewReason: 'Thành viên là nhân viên Tubu Tree, cần người khác duyệt', voidReason: null, decidedById: null,
    deliveredAt: null, creditedAt: null, createdAt: '2026-12-28T03:00:00.000Z', memberPhoneVerifiedAt: '2026-12-01T00:00:00.000Z', memberPhoneStale: false,
    memberCreatedAt: '2026-01-01T00:00:00.000Z', memberDeliveredAppOrders: 2,
  };
  api.get('/admin/external-claims', pageOf([claim]));
  api.get('/admin/external-claims/attempts', pageOf([]));
  api.get('/admin/config', { 'loyalty.marketplace_claim_enabled': true });

  await p.goto('/admin?tab=externalClaims');
  const row = p.locator('[data-external-claim="claim-staff"]');
  await expect(row).toContainText('SPXVN0****89', { timeout: 30_000 });
  await expect(row).toContainText('Đơn sàn · Shopee');
  await expect(row).toContainText('250 điểm');
  await expect(row).toContainText('cần người khác duyệt');
});

test('dòng 45: tìm theo mã đơn, theo tên, lọc theo ngày gửi đúng tham số; đơn chưa lên Pancake có nhãn riêng', async ({ page: p, api }) => {
  const unsynced: AdminOrder = { ...ORDER, pancakeOrderId: null, pancakePushStatus: 'FAILED' };
  mockOrders(api, [unsynced]);

  await p.goto('/admin?tab=orders');
  await expect(p.getByRole('row').filter({ hasText: CODE })).toContainText('Pancake: đẩy lỗi', { timeout: 30_000 });

  const box = p.getByRole('textbox', { name: /^Tìm đơn theo mã đơn/ });
  const asked = (key: string) => api.callsTo('GET', '/admin/orders').map((c) => c.query.get(key));
  await box.fill(CODE);
  await box.press('Enter');
  await expect.poll(() => asked('search')).toContain(CODE);
  await box.fill('Nguyễn Thị Hoa');
  await box.press('Enter');
  await expect.poll(() => asked('search')).toContain('Nguyễn Thị Hoa');

  await p.getByLabel('Lọc đơn theo ngày đặt').selectOption({ label: 'Hôm nay' });
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  await expect.poll(() => api.callsTo('GET', '/admin/orders').some((c) => c.query.get('from') === today && c.query.get('to') === today && c.query.get('search') === 'Nguyễn Thị Hoa')).toBe(true);
});

test('dòng 46: tìm tài khoản ở Người dùng, mở hồ sơ thấy đơn đã đặt, số điểm và lịch sử điểm', async ({ page: p, api }) => {
  const account: AdminUser = { id: 'u1', fullName: 'Khách Test', phone: '0900000999', role: 'CUSTOMER', pointsBalance: 120, createdAt: '2026-12-01T03:00:00.000Z' };
  const order = (id: string, code: string) => ({ id, code, status: 'DELIVERED', paymentMethod: 'COD', paymentStatus: 'PAID', total: 200_000, createdAt: '2026-12-20T03:00:00.000Z', fulfiller: 'TUBU' });
  const detail: AdminUserDetail = {
    user: {
      ...account, email: null, staffPermissions: [], referralCode: null, pointsConvertedBalance: 0, walletBalance: 0, isBlocked: false, blockedAt: null,
      blockedReason: null, affiliateRevokedAt: null, tier: null,
    },
    orders: { items: [order('o1', 'TUBU2026122000001'), order('o2', 'TUBU2026122100002')], total: 2 },
    wallet: [],
    points: [{ id: 'pt1', delta: 120, reason: 'ORDER_DELIVERED:TUBU2026122000001', refType: null, refId: null, lot: null, expiresAt: null, createdAt: '2026-12-21T03:00:00.000Z' }],
    roleHistory: [], blockHistory: [], grants: [],
  };
  api.get('/admin/users', pageOf([account]));
  api.get('/admin/users/:id/detail', detail);

  await p.goto('/admin?tab=users');
  const search = p.getByLabel('Tìm theo SĐT, tên hoặc mã người dùng');
  await search.fill('Khách Test');
  await search.press('Enter');
  await expect.poll(() => api.callsTo('GET', '/admin/users').map((c) => c.query.get('search')), { timeout: 30_000 }).toContain('Khách Test');

  await p.getByRole('button', { name: 'Xem chi tiết Khách Test' }).click();
  const drawer = p.getByRole('dialog').filter({ hasText: 'Vai trò' });
  await expect(drawer).toContainText('TUBU2026122000001');
  await expect(drawer).toContainText('TUBU2026122100002');
  await expect(drawer).toContainText('Thường 120');
  await expect(drawer).toContainText('Tích điểm từ đơn hàng · TUBU2026122000001');
  await expect(drawer).toContainText('+120');
});

test('dòng 47: tìm một món ở Sản phẩm, mở ra thấy tên, giá đang bán, ảnh và tồn từng phân loại', async ({ page: p, api }, testInfo) => {
  const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const name = 'Nước rửa chén Tubu';
  const hit = { id: 'p1', name, thumbnail: null, brand: 'Tubu', pancakeId: 'pk1', isActive: true, categoryIds: [] };
  api.get('/admin/categories', { items: [], limits: { maxRoots: 20, maxChildren: 20 } });
  api.get('/admin/product-categories/products', ({ call }) => {
    const found = call.query.get('q') === 'rửa chén' ? [hit] : [];
    return { items: found, total: found.length, nextCursor: null };
  });
  api.get('/admin/catalog-products/:id', {
    id: 'p1', name, brand: 'Tubu', description: 'Mô tả', shortDesc: null, images: [image], isActive: true, isFeatured: false, categoryIds: [],
    basePrice: 120_000, salePrice: 99_000, managedByPancake: true, partnerOwned: false, cannotShowReason: null,
    webStock: [
      { id: 'v1', name: 'Chai 500ml', sku: 'NRC500', stock: 1250, isActive: true },
      { id: 'v2', name: 'Can 10L', sku: 'NRC10L', stock: 0, isActive: false },
    ],
  });

  await p.goto('/admin?tab=productCategories');
  await p.getByRole('searchbox', { name: 'Tìm theo tên, thương hiệu hoặc SKU' }).fill('rửa chén');
  await p.getByRole('button', { name: `Sửa ${name}` }).click({ timeout: 30_000 });
  const drawer = p.getByRole('dialog', { name });
  await expect(drawer).toContainText('99.000đ');
  await expect(drawer).toContainText('Tên và giá lấy từ Pancake');
  await expect(drawer.getByRole('img', { name: 'Ảnh 1' })).toHaveAttribute('src', image);
  const stock = drawer.getByTestId('product-web-stock');
  await expect(stock.getByRole('listitem')).toHaveText(['Chai 500ml · SKU NRC5001.250', 'Can 10L · SKU NRC10L (đang tắt)0']);
  for (const [width, height] of [[1280, 900], [390, 844]] as const) {
    await p.setViewportSize({ width, height });
    await stock.scrollIntoViewIfNeeded();
    await expect(stock).toBeInViewport({ ratio: 1 });
    await testInfo.attach(`man-ton-kho-quan-tri-${width}.png`, { body: await p.screenshot(), contentType: 'image/png' });
  }
  expect(api.callsTo('PATCH', '/admin/catalog-products/:id')).toHaveLength(0);
});
