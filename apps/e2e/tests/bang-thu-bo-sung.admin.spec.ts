import type { AdminOrder, AdminReview, Page } from '../../web/src/lib/admin-client';
import { expect, test, type MockApi } from './support/mock-api';
import { assertProductOnCi, firstProduct } from './support/pdp-product';

/** Bảng test website, phần quản trị chưa spec nào kiểm: dòng 13 (đơn đã sửa), 23 (ẩn, hiện đánh giá), 45 (lọc trạng thái). */

function mockAdmin(api: MockApi) {
  api.post('/auth/refresh', {
    accessToken: 'mock-admin-access-token',
    refreshToken: 'mock-admin-refresh-token',
    user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
  });
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.allowUnmocked('GET /:a', 'GET /:a/:b', 'GET /:a/:b/:c', 'GET /admin/waste/users/:id/flags', 'GET /products/:slug/reviews/can-review','POST /events', 'POST /events/:a', 'POST /affiliate/touch', 'POST /admin/screen-views');
}

const pageOf = <T>(data: T[]): Page<T> => ({ data, meta: { page: 1, limit: 20, total: data.length } });

test.use({ viewport: { width: 1280, height: 900 } });

test.beforeEach(async ({ page: p, api }) => {
  mockAdmin(api);
  await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
});

test('dòng 13: quản trị mở đơn khách vừa sửa thấy địa chỉ và ghi chú mới', async ({ page: p, api }) => {
  const order: AdminOrder = {
    id: 'o13', code: 'TB2612300013', status: 'CONFIRMED', type: 'RETAIL', paymentMethod: 'COD', paymentStatus: 'UNPAID',
    subtotal: 200_000, discount: 0, shippingFee: 25_000, total: 225_000, note: 'Giao sau 18 giờ', createdAt: '2026-12-30T03:00:00.000Z',
    user: { id: 'u1', phone: '0900000123', fullName: 'Nguyễn Thị Hoa' },
    shippingAddress: { recipient: 'Nguyễn Thị Hoa', phone: '0900000123', street: '45 Nguyễn Huệ', ward: 'Phường Sài Gòn', province: 'TP. Hồ Chí Minh' },
    items: [{ id: 'i1', productName: 'Nước rửa chén Tubu', variationName: '1L', unitPrice: 100_000, quantity: 2, total: 200_000 }],
  };
  api.get('/admin/orders', pageOf([order]));
  api.get('/admin/orders/status-counts', { all: 1, byStatus: { CONFIRMED: 1 } });

  await p.goto('/admin?tab=orders');
  await p.getByRole('button', { name: 'Xem & Sửa', exact: true }).first().click({ timeout: 30_000 });
  await expect(p.getByRole('region', { name: 'Địa chỉ giao hàng' })).toContainText('45 Nguyễn Huệ, Phường Sài Gòn, TP. Hồ Chí Minh');
  await expect(p.getByText('Ghi chú từ khách:').locator('..')).toContainText('Giao sau 18 giờ');
});

test('dòng 45: lọc theo trạng thái gửi đúng tham số và chỉ còn đơn đúng trạng thái', async ({ page: p, api }) => {
  const don = (id: string, code: string, status: 'CONFIRMED' | 'SHIPPING'): AdminOrder => ({
    id, code, status, type: 'RETAIL', paymentMethod: 'COD', paymentStatus: 'UNPAID', subtotal: 200_000, discount: 0, shippingFee: 25_000, total: 225_000,
    createdAt: '2026-12-30T03:00:00.000Z', user: { id: 'u1', phone: '0900000123', fullName: 'Nguyễn Thị Hoa' }, items: [],
  });
  const rows = [don('o1', 'TB2612300001', 'CONFIRMED'), don('o2', 'TB2612300002', 'SHIPPING')];
  api.get('/admin/orders', ({ call }) => pageOf(rows.filter((r) => !call.query.get('status') || r.status === call.query.get('status'))));
  api.get('/admin/orders/status-counts', { all: 2, byStatus: { CONFIRMED: 1, SHIPPING: 1 } });

  await p.goto('/admin?tab=orders');
  await expect(p.getByRole('row').filter({ hasText: 'TB2612300001' })).toBeVisible({ timeout: 30_000 });
  await p.getByLabel('Lọc đơn theo trạng thái').selectOption('SHIPPING');
  await expect(p.getByRole('row').filter({ hasText: 'TB2612300001' })).toHaveCount(0);
  await expect(p.getByRole('row').filter({ hasText: 'TB2612300002' })).toBeVisible();
  expect(api.callsTo('GET', '/admin/orders').some((c) => c.query.get('status') === 'SHIPPING')).toBe(true);
});

test('dòng 23: duyệt xong khách thấy đánh giá ở trang sản phẩm, ẩn thì không thấy', async ({ page: p, api, request }) => {
  test.setTimeout(120_000);
  const product = await firstProduct(request);
  assertProductOnCi(product, 'sản phẩm để xem đánh giá');
  test.skip(!product, 'DB e2e chưa có sản phẩm nào');
  const slug = product!.slug;
  const comment = 'Rửa sạch, thơm nhẹ, sẽ mua lại';
  let row: AdminReview = {
    id: 'rv23', rating: 5, comment, images: [], videoUrl: 'https://youtu.be/abc123def45', isVisible: false, isVerified: true, awaitingApproval: true,
    mediaKey: 'media-key-1', createdAt: '2026-12-29T03:00:00.000Z',
    user: { id: 'u1', fullName: 'Nguyễn Thị Hoa', phone: null },
    product: { id: 'p1', name: 'Nước rửa chén Tubu', slug },
  } as AdminReview;
  api.get('/admin/reviews', () => pageOf([row]));
  api.post('/reviews/:id/approve', () => {
    row = { ...row, awaitingApproval: false, isVisible: true };
    return { ok: true, isVisible: true, alreadyApproved: false, rewardPoints: 100, rewardSkipped: null };
  });
  api.post('/reviews/:id/visibility', ({ call }) => {
    const { isVisible } = call.body as { isVisible: boolean };
    row = { ...row, isVisible };
    return { ok: true, isVisible };
  });
  // Máy chủ giả trả cho khách đúng những đánh giá đang hiện; luật lọc thật do spec của apps/api giữ.
  api.get(`/products/${slug}/reviews`, () => {
    const items = row.isVisible ? [{ id: row.id, rating: 5, comment, images: [], videoUrl: null, createdAt: row.createdAt, author: 'Nguyễn Thị Hoa', verifiedPurchase: true }] : [];
    return { average: items.length ? 5 : 0, count: items.length, videoCount: 0, distribution: items.length ? { 5: 1 } : {}, items, nextCursor: null };
  });

  const khachThay = async (co: boolean) => {
    const loaded = api.waitForCall('GET', `/products/${slug}/reviews`);
    await p.goto(`/san-pham/${slug}`);
    await loaded;
    // Khung chờ dựng sẵn cũng mang id danh-gia rồi bị khối thật thay: phải thấy nội dung thật trước khi cuộn.
    const block = p.locator('#danh-gia');
    const real = co ? block.getByText(comment).first() : block.getByTestId('pdp-reviews-empty');
    await expect(real).toBeVisible({ timeout: 20_000 });
    await expect(async () => {
      await real.scrollIntoViewIfNeeded({ timeout: 2_000 });
      await expect(real).toBeInViewport({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    if (!co) await expect(p.locator('main').getByText(comment)).toHaveCount(0);
  };
  const card = p.getByRole('article').filter({ hasText: comment });

  await p.goto('/admin?tab=reviews');
  await card.getByRole('button', { name: 'Duyệt', exact: true }).click({ timeout: 30_000 });
  await p.getByRole('alertdialog').getByRole('button', { name: 'Duyệt', exact: true }).click();
  await expect(card).toContainText('Đang hiện');
  await khachThay(true);

  await p.goto('/admin?tab=reviews');
  await card.getByRole('button', { name: 'Việc khác với đánh giá của Nguyễn Thị Hoa' }).click({ timeout: 30_000 });
  await p.getByRole('menuitem', { name: 'Ẩn đánh giá' }).or(p.getByRole('button', { name: 'Ẩn đánh giá' })).first().click();
  await p.getByRole('alertdialog').getByRole('button', { name: 'Ẩn đánh giá' }).click();
  await expect.poll(() => api.callsTo('POST', '/reviews/:id/visibility').length).toBe(1);
  await khachThay(false);
});
