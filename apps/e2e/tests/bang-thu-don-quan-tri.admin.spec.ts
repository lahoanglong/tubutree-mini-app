import type { Page } from '@playwright/test';
import type { AdminOrder } from '../../web/src/lib/admin-client';
import { expect, test, type MockApi } from './support/mock-api';

/**
 * Bảng thử website, phần quản trị đơn: dòng 15 (huỷ đơn) và 17 (nút đúng bước). GET /admin/orders trả `{ data, meta }` kèm `allowedTransitions` từng đơn như
 * AdminService.listOrders; PUT /admin/orders/:id/status nhận `{ status, cancelReasonCode, note }` (UpdateOrderStatusDto).
 */

const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

const orderOf = (n: number, over: Partial<AdminOrder>): AdminOrder => ({
  id: `order-${n}`,
  code: `TUBU291200000${n}`,
  status: 'CONFIRMED',
  type: 'RETAIL',
  paymentMethod: 'COD',
  paymentStatus: 'UNPAID',
  subtotal: 190_000,
  discount: 0,
  shippingFee: 30_000,
  total: 220_000,
  createdAt: '2026-12-29T02:00:00.000Z',
  user: { id: `user-${n}`, phone: '0901234567', fullName: 'Trần Văn Bình' },
  items: [],
  ...over,
});

async function openOrders(page: Page, api: MockApi, orders: () => AdminOrder[]) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
  api.get('/admin/config', []);
  api.get('/admin/orders/status-counts', () => ({ all: orders().length, byStatus: {} }));
  api.get('/admin/orders', () => ({ data: orders(), meta: { page: 1, limit: 20, total: orders().length } }));
  api.allowUnmocked('GET /admin/orders/:id/status-history');
  await page.addInitScript(() => {
    window.localStorage.setItem('tubu_web_session', '1');
  });
  await page.goto('/admin?tab=orders');
}

const orderRow = (page: Page, code: string) => page.getByRole('row', { name: new RegExp(code) });
const openRow = (page: Page, code: string) => orderRow(page, code).getByRole('button', { name: 'Xem & Sửa' }).click({ timeout: 15_000 });

/** Hàng nút "Chuyển trạng thái:" của đơn đang mở. */
const statusButtons = (page: Page) => page.getByText('Chuyển trạng thái:', { exact: true }).locator('xpath=..').getByRole('button');

test('bảng thử dòng 15: quản trị huỷ đơn, phải chọn lý do, gửi đúng lý do và đơn thành Đã huỷ', async ({ page, api }) => {
  let order = orderOf(1, { pancakeOrderId: 'pk-thu', allowedTransitions: ['PACKED', 'SHIPPING', 'DELIVERED', 'CANCELLED'] });
  api.put(`/admin/orders/${order.id}/status`, () => {
    order = { ...order, status: 'CANCELLED', allowedTransitions: [] };
    return order;
  });
  await openOrders(page, api, () => [order]);
  await openRow(page, order.code);

  await statusButtons(page).filter({ hasText: 'Huỷ đơn' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(`Xác nhận huỷ đơn ${order.code}?`);
  await expect(dialog).toContainText('Khách chưa trả tiền — không có khoản hoàn tiền.');
  await expect(dialog).toContainText('Hệ thống sẽ huỷ cả đơn trên kho Pancake.');
  const accept = dialog.getByRole('button', { name: 'Huỷ đơn', exact: true });
  await expect(accept).toBeDisabled();

  await dialog.getByLabel('Lý do huỷ').selectOption({ label: 'Đơn thử' });
  await dialog.getByLabel('Lý do báo khách (không bắt buộc)').fill('Đơn thử');
  const sent = api.waitForCall('PUT', `/admin/orders/${order.id}/status`);
  await accept.click();
  expect((await sent).body).toEqual({ status: 'CANCELLED', cancelReasonCode: 'TEST', note: 'Đơn thử' });

  await expect(orderRow(page, order.code).getByText('Đã huỷ', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Chuyển trạng thái:', { exact: true })).toHaveCount(0);
});

test('bảng thử dòng 17: mỗi đơn chỉ hiện đúng nút máy chủ cho phép, chữ dễ hiểu, xem thôi thì không gửi gì', async ({ page, api }) => {
  const orders = [
    orderOf(1, { allowedTransitions: ['PACKED', 'CANCELLED'] }),
    orderOf(2, { status: 'PACKED', pancakeOrderId: 'pk-2', allowedTransitions: ['SHIPPING', 'DELIVERED', 'CANCELLED'] }),
    orderOf(3, { status: 'SHIPPING', pancakeOrderId: 'pk-3', allowedTransitions: ['DELIVERED'] }),
    orderOf(4, { status: 'DELIVERED', deliveredEffectsAt: '2026-12-29T05:00:00.000Z', allowedTransitions: ['RETURNED'] }),
  ];
  const expected = [['Đã đóng gói', 'Huỷ đơn'], ['Giao vận', 'Đã giao hàng', 'Huỷ đơn'], ['Đã giao hàng'], []];
  await openOrders(page, api, () => orders);

  for (const [i, order] of orders.entries()) {
    await openRow(page, order.code);
    await expect(page.getByText('Sản phẩm trong đơn:')).toBeVisible();
    await expect(statusButtons(page)).toHaveText(expected[i]!);
    await orderRow(page, order.code).getByRole('button', { name: 'Đóng' }).click();
  }
  expect(api.calls.filter((c) => c.method === 'PUT')).toEqual([]);
});
