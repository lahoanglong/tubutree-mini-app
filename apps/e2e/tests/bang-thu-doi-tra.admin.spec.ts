import type { AdminReturnRequest } from '../../web/src/lib/admin-client';
import { expect, test } from './support/mock-api';

/** Bảng thử website, phần quản trị đổi/trả: GET /admin/return-requests trả `{ data, meta }` như API thật. */

const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

// API thật đổi ảnh khách gửi thành đường dẫn /returns/<id>/images/<n>?v=<md5>, không trả data URL.
const IMAGES = [0, 1].map((n) => `/returns/ret-1/images/${n}?v=0123456789abcdef0123456789abcdef`);
const GIF = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');

const REQUEST: AdminReturnRequest = {
  id: 'ret-1',
  orderId: 'order-1',
  userId: 'user-1',
  reasonCode: 'DEFECTIVE',
  reasonLabel: 'Sản phẩm lỗi, hỏng',
  reason: 'Chai bị nứt, nước chảy ra ngoài hộp',
  images: IMAGES,
  status: 'REQUESTED',
  refundMethod: 'WALLET',
  items: [
    { orderItemId: 'oi-1', quantity: 1, refundAmount: 0, productName: 'Nước rửa chén Tubu', variationName: '500ml', orderedQuantity: 2 },
    { orderItemId: 'oi-2', quantity: 1, refundAmount: 0, productName: 'Xà phòng thảo mộc', variationName: '100g', orderedQuantity: 1 },
  ],
  adminNote: null,
  reviewedBy: null,
  reviewedAt: null,
  createdAt: '2026-12-28T03:00:00.000Z',
  order: { id: 'order-1', code: 'TUBU2812000020', total: 199_000, status: 'DELIVERED', paymentMethod: 'COD' },
  user: { id: 'user-1', fullName: 'Trần Văn Bình', phone: '0901234567' },
};

test('bảng thử dòng 20: quản trị thấy món, lý do, hình khách gửi và hai nút Duyệt hoàn tiền, Từ chối', async ({ page, api }) => {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
  api.get('/admin/config', {});
  api.get('/admin/return-requests', { data: [REQUEST], meta: { page: 1, limit: 20, total: 1 } });
  await page.route('**/api/returns/ret-1/images/*', (route) => route.fulfill({ contentType: 'image/gif', body: GIF }));
  await page.addInitScript(() => {
    window.localStorage.setItem('tubu_web_session', '1');
  });

  await page.goto('/admin?tab=returns');
  const row = page.locator('[data-return-id="ret-1"]');
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(row.getByText('TUBU2812000020')).toBeVisible();
  await expect(row.getByText('Trần Văn Bình')).toBeVisible();

  const items = row.getByRole('list', { name: 'Sản phẩm khách trả' }).getByRole('listitem');
  await expect(items).toHaveText([/Nước rửa chén Tubu · 500ml\s*Trả 1\/2/, /Xà phòng thảo mộc · 100g\s*Trả 1\/1/]);
  await expect(row.getByText('Lý do: Sản phẩm lỗi, hỏng. Chai bị nứt, nước chảy ra ngoài hộp')).toBeVisible();

  await row.getByRole('button', { name: 'Xem 2 ảnh minh chứng' }).click();
  for (const n of [1, 2]) {
    const image = row.getByRole('img', { name: `Ảnh minh chứng ${n}` });
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
  }

  await expect(row.getByRole('button', { name: 'Duyệt hoàn tiền', exact: true })).toBeEnabled();
  await expect(row.getByRole('button', { name: 'Từ chối', exact: true })).toBeEnabled();
});
