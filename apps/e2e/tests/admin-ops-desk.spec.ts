import { test, expect, type MockApi } from './support/mock-api';
import type { AdminWasteRequestRowDTO, WasteRequestAdminDetailDTO } from '@tubutree/shared-types';
import type { AdminOrder, OrderOpsCounts, Page } from '../../web/src/lib/admin-client';
import type { Page as PwPage } from '@playwright/test';

/**
 * Admin — bàn vận hành w7-03: ô trạng thái kèm hàng đợi (chờ chuyển khoản, tự huỷ quá hạn CK), ngăn "Lọc thêm" (khách vãng lai web) và
 * chip cách giao / trạng thái + nút một chạm ở bảng yêu cầu đổi rác. Mock mọi lệnh gọi /api, không cần API/DB.
 * Chạy ở 375 px (điện thoại) và 1280 px: trang không được tràn ngang ở cả hai khổ.
 */

const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

const VIEWPORTS = [
  { width: 1280, height: 900, tag: '1280' },
  { width: 375, height: 812, tag: '375' },
] as const;

/** Phiên admin giả — cùng cơ chế `mockAdminSession` của admin.spec.ts (không import chéo giữa các file test). */
function mockAdminSession(api: MockApi) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
  api.get('/admin/config', []);
}

const page = <T,>(data: T[]): Page<T> => ({ data, meta: { page: 1, limit: 20, total: data.length } });

const COUNTS: OrderOpsCounts = { guestWeb: 7, guestWebUnmerged: 3, bankTransferPending: 4, bankTransferOverdue: 2, overdueCancelled: 5, ttlHours: 24 };

const GUEST_ORDER: AdminOrder = {
  id: 'o1',
  code: 'TT-20261119-WEB1',
  status: 'PENDING_PAYMENT',
  type: 'RETAIL',
  paymentMethod: 'BANK_TRANSFER',
  paymentStatus: 'UNPAID',
  subtotal: 250_000,
  discount: 0,
  shippingFee: 0,
  total: 250_000,
  createdAt: '2026-11-18T01:00:00.000Z',
  user: { id: 'g1', phone: null, fullName: null },
  guestPhone: '0977000111',
  guestSource: 'guest',
  paymentDeadline: '2026-11-19T01:00:00.000Z',
  paymentRemindersSent: 2,
  paymentLastRemindedAt: '2026-11-18T13:02:00.000Z',
  items: [],
};

const OVERDUE_ORDER: AdminOrder = {
  ...GUEST_ORDER,
  id: 'o2',
  code: 'TT-20261117-WEB2',
  status: 'CANCELLED',
  guestSource: 'merged',
  paymentDeadline: null,
  cancellation: { at: '2026-11-18T02:05:00.000Z', note: 'Tự động hủy do quá hạn chuyển khoản 24h', actorType: 'SYSTEM', overdue: true },
};

const noHorizontalOverflow = (p: PwPage) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/** Ảnh chỉ chụp khi đặt W703_SHOT_DIR, để chạy CI không ghi file ra ngoài thư mục test. */
async function shot(p: PwPage, name: string) {
  const dir = process.env.W703_SHOT_DIR;
  if (dir) await p.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

test.describe('Admin — bàn vận hành đơn (w7-03)', () => {
  for (const vp of VIEWPORTS) {
    test(`ô trạng thái và ngăn "Lọc thêm" lọc đơn, giữ trên link, dòng đơn hiện nguồn khách + hạn CK + lý do huỷ (${vp.tag} px)`, async ({ page: p, api }) => {
      mockAdminSession(api);
      await p.setViewportSize({ width: vp.width, height: vp.height });
      await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      api.get('/admin/orders/status-counts', { all: 2, byStatus: { PENDING_PAYMENT: 1, CANCELLED: 1 } });
      api.get('/admin/orders/ops-counts', COUNTS);
      api.get('/admin/orders', page([GUEST_ORDER, OVERDUE_ORDER]));

      await p.goto('/admin?tab=orders');
      const status = p.getByRole('combobox', { name: 'Lọc đơn theo trạng thái' });
      await expect(status).toBeVisible({ timeout: 15_000 });
      await expect(status.locator('option[value="queue:bank_transfer_to_confirm"]')).toHaveText('Chờ chuyển khoản (4, 2 quá hạn)');
      await expect(status.locator('option[value="queue:bank_transfer_overdue_cancelled"]')).toHaveText('Tự huỷ quá hạn chuyển khoản 24h (5)');
      await expect(p.getByText('Vãng lai', { exact: true }).first()).toBeVisible();
      await expect(p.getByText('Đã gộp Zalo', { exact: true }).first()).toBeVisible();
      // Bảng có bản sao md:hidden cho khổ hẹp trong ô mã đơn: chỉ đếm bản đang hiện.
      await expect(p.locator('[data-cancellation]:visible')).toContainText(['Tự huỷ quá hạn CK · nhả kho 09:05 18/11/2026Tự động hủy do quá hạn chuyển khoản 24h']);
      await expect(p.locator('[data-payment-deadline]:visible').first()).toContainText('CK');
      // w8-01: số tin đã nhắc chuyển khoản, cạnh quá hạn CK (đơn chờ tiền) và cạnh lý do tự huỷ.
      await expect(p.locator('[data-payment-reminders]:visible')).toHaveText([
        'Đã nhắc chuyển khoản 2 lần · gần nhất 20:02 18/11/2026',
        'Đã nhắc chuyển khoản 2 lần · gần nhất 20:02 18/11/2026',
      ]);
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
      await shot(p, `orders-${vp.tag}`);

      await status.selectOption('queue:bank_transfer_overdue_cancelled');
      const active = p.getByRole('group', { name: 'Đang lọc' });
      await expect(active.locator('[data-active-filter="queue"]')).toHaveText('Đơn chuyển khoản hệ thống tự huỷ vì quá hạn, mới nhất trước');
      await expect(p).toHaveURL(/status=CANCELLED&queue=bank_transfer_overdue_cancelled/);
      await expect.poll(() => api.callsTo('GET', '/admin/orders').at(-1)?.query.get('queue')).toBe('bank_transfer_overdue_cancelled');
      await p.getByRole('button', { name: /^Lọc thêm/ }).click();
      const guest = p.getByRole('combobox', { name: 'Lọc đơn khách vãng lai' });
      await expect(guest.locator('option')).toHaveText(['Mọi khách', 'Khách vãng lai (7, 3 chưa gộp Zalo)']);
      await guest.selectOption('web');
      await expect(p).toHaveURL(/guest=web/);
      await expect.poll(() => api.callsTo('GET', '/admin/orders/ops-counts').at(-1)?.query.get('guest')).toBe('web');
      await p.getByRole('button', { name: /^Xem .*đơn$/ }).click();
      await expect(active.locator('[data-active-filter]')).toHaveText(['Đơn chuyển khoản hệ thống tự huỷ vì quá hạn, mới nhất trước', 'Khách vãng lai']);
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
      await active.getByRole('button', { name: 'Xoá hết' }).click();
      await expect(p).toHaveURL(/\?tab=orders$/);
    });
  }
});

test.describe('Admin — đơn treo quá số ngày cấu hình (Y75)', () => {
  for (const vp of VIEWPORTS) {
    test(`mục "Quá 3 ngày chưa xử lý" có số, chọn ra danh sách đơn treo kèm số ngày (${vp.tag} px)`, async ({ page: p, api }) => {
      mockAdminSession(api);
      await p.setViewportSize({ width: vp.width, height: vp.height });
      await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      const stuck: AdminOrder = { ...GUEST_ORDER, id: 'o3', code: 'TT-20261116-TREO', status: 'CONFIRMED', paymentMethod: 'COD', paymentDeadline: null, paymentRemindersSent: null, paymentLastRemindedAt: null, stuckDays: 39 };
      api.get('/admin/orders/status-counts', { all: 1, byStatus: { CONFIRMED: 1 } });
      api.get('/admin/orders/ops-counts', { ...COUNTS, stuckOrders: 6, stuckDays: 3 });
      api.get('/admin/orders', page([stuck]));

      await p.goto('/admin?tab=orders');
      const status = p.getByRole('combobox', { name: 'Lọc đơn theo trạng thái' });
      await expect(status.locator('option[value="queue:stuck"]')).toHaveText('Quá 3 ngày chưa xử lý (6)', { timeout: 15_000 });
      await expect(p.locator('[data-stuck-days]:visible')).toHaveText(['Treo 39 ngày']);
      await status.selectOption('queue:stuck');
      await expect(status).toHaveValue('queue:stuck');
      await expect(p).toHaveURL(/queue=stuck/);
      await expect.poll(() => api.callsTo('GET', '/admin/orders').at(-1)?.query.get('queue')).toBe('stuck');
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
      await shot(p, `don-treo-${vp.tag}`);
    });
  }
});

test.describe('Admin — nguồn khách trên đơn', () => {
  for (const vp of VIEWPORTS) {
    test(`lọc đơn theo nguồn khách và chi tiết đơn có dòng Nguồn (${vp.tag} px)`, async ({ page: p, api }) => {
      mockAdminSession(api);
      await p.setViewportSize({ width: vp.width, height: vp.height });
      await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      api.get('/admin/orders/status-counts', { all: 2, byStatus: { PENDING_PAYMENT: 1, CANCELLED: 1 } });
      api.get('/admin/orders/ops-counts', {
        ...COUNTS,
        entrySources: [
          { value: '_none', label: 'Không rõ nguồn', count: 5 },
          { value: 'card-2612', label: 'Thẻ hộp hàng 2612', count: 2 },
        ],
      } satisfies OrderOpsCounts);
      api.get('/admin/orders', page([{ ...GUEST_ORDER, entrySourceLabel: 'Thẻ hộp hàng 2612', firstTouchCampaign: 'noel' }, { ...OVERDUE_ORDER, entrySourceLabel: null }]));

      await p.goto('/admin?tab=orders');
      const narrow = vp.width < 768;
      await p.getByRole('button', { name: /^Lọc thêm/ }).click({ timeout: 15_000 });
      const select = p.getByLabel('Lọc đơn theo nguồn khách');
      await expect(select).toBeVisible({ timeout: 15_000 });
      await expect(select.locator('option')).toHaveText(['Mọi nguồn khách', 'Không rõ nguồn (5)', 'Thẻ hộp hàng 2612 (2)']);
      await select.selectOption('card-2612');
      await expect.poll(() => api.callsTo('GET', '/admin/orders').at(-1)?.query.get('entrySource')).toBe('card-2612');
      await expect.poll(() => api.callsTo('GET', '/admin/orders/ops-counts').at(-1)?.query.get('entrySource')).toBe('card-2612');
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
      await shot(p, `entry-source-filter-${vp.tag}`);

      await p.getByRole('button', { name: /^Xem .*đơn$/ }).click();
      if (narrow) {
        await p.getByRole('button', { name: new RegExp(GUEST_ORDER.code) }).click();
      } else {
        await p.getByRole('row', { name: new RegExp(GUEST_ORDER.code) }).getByRole('button', { name: 'Xem & Sửa' }).click();
      }
      await expect(p.locator('[data-order-entry-source]')).toHaveText('Nguồn: Thẻ hộp hàng 2612 · noel');
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
      await shot(p, `entry-source-detail-${vp.tag}`);
    });
  }
});

const ROW: AdminWasteRequestRowDTO = {
  id: 'wr-1',
  code: 'TR-7K3M9Q',
  method: 'MAIL_IN',
  status: 'RECEIVED',
  closeReason: null,
  createdAt: '2026-11-18T02:00:00.000Z',
  expiresAt: null,
  inTransitAt: null,
  receivedAt: '2026-11-18T03:00:00.000Z',
  completedAt: null,
  estimatedPoints: 20_000,
  pointsAwarded: null,
  pointId: 'pt-hcm',
  pointName: 'Kho Tubu HCM',
  customerName: 'N** V** A',
  customerPhone: '090****567',
  carrier: null,
  trackingCode: null,
  trackingConflict: false,
  orderCode: null,
  waitingReason: null,
  declaredQtyTotal: 8,
};

const PICK_ROW: AdminWasteRequestRowDTO = { ...ROW, id: 'wr-2', code: 'TR-PICK22', method: 'PICKUP', status: 'OPEN', receivedAt: null, orderCode: 'TT-20261117-AB12' };
const OVER_CAP_ROW: AdminWasteRequestRowDTO = { ...ROW, id: 'wr-3', code: 'TR-PICK33', method: 'PICKUP', orderCode: 'TT-20261117-CD34', declaredQtyTotal: 24 };

const DETAIL = {
  id: 'wr-1',
  code: 'TR-7K3M9Q',
  method: 'MAIL_IN',
  status: 'RECEIVED',
  point: { id: 'pt-hcm', name: 'Kho Tubu HCM', kind: 'WAREHOUSE' },
  lines: [
    { itemId: 'i1', itemName: 'Thùng carton cũ', unitLabel: 'thùng', unitsPerPoint: 1, pointsPerGroup: 1000, dropsPerUnit: 0, gramsPerUnit: null, declaredQty: 8, receivedQty: null, shortfallReason: null, pointsAwarded: null, hazardous: false },
  ],
} as unknown as WasteRequestAdminDetailDTO;

test.describe('Admin — bảng yêu cầu đổi rác: lọc nhanh và nút một chạm (w7-03)', () => {
  for (const vp of VIEWPORTS) {
    test(`hai ô lọc, tra SĐT, Nhận kiện và Cộng điểm có hỏi lại (${vp.tag} px)`, async ({ page: p, api }) => {
      mockAdminSession(api);
      await p.setViewportSize({ width: vp.width, height: vp.height });
      await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      api.get('/config/public', { waste: { enabled: true, dropoff: true, mailin: false, pickup: true } });
      api.allowUnmocked('GET /admin/waste/overview');
      api.get('/admin/waste/items', []);
      api.get('/admin/waste/points', []);
      api.get('/admin/waste/unmatched', []);
      api.get('/admin/waste/gifts', []);
      api.get('/admin/waste/gift-redemptions', []);
      api.get('/admin/waste/requests/lookup', [PICK_ROW]);
      api.get('/admin/waste/requests/:id', DETAIL);
      api.get('/admin/waste/requests', { rows: [ROW, PICK_ROW, OVER_CAP_ROW], nextCursor: null });
      api.post('/admin/waste/requests/:id/receive', { outcome: 'RECEIVED', requestId: 'wr-2', receivedAt: '2026-11-19T02:05:00.000Z' });
      api.post('/admin/waste/requests/:id/confirm', { requestId: 'wr-1', code: 'TR-7K3M9Q', status: 'COMPLETED', pointsAwarded: 8_000, dropsAwarded: 0, quota: null, staffDailyCapRemaining: 5 });

      await p.goto('/admin?tab=waste');
      const status = p.getByRole('combobox', { name: 'Trạng thái', exact: true });
      await expect(status).toBeVisible({ timeout: 15_000 });
      await expect(status).toHaveValue('toCount');
      await expect(p.getByRole('combobox', { name: 'Cách giao', exact: true })).toBeVisible();
      const actions = await p.locator('[data-request="wr-1"] button').last().boundingBox();
      expect(actions!.x + actions!.width, 'nút thao tác nằm trong màn hình, không phải cuộn ngang').toBeLessThanOrEqual(vp.width);
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
      await shot(p, `waste-${vp.tag}`);

      await status.selectOption({ label: 'Chờ tiếp nhận' });
      await expect.poll(() => api.callsTo('GET', '/admin/waste/requests').at(-1)?.query.get('filter')).toBe('AWAITING_RECEIPT');

      const lookup = p.getByRole('textbox', { name: 'Mã yêu cầu, SĐT khách, mã đơn hoặc mã vận đơn' });
      if (vp.width < 768) {
        await expect(lookup).toBeHidden();
        await p.getByRole('button', { name: 'Tra mã', exact: true }).click();
        await expect(lookup).toBeFocused();
      }
      await expect(lookup).toHaveAttribute('maxlength', '64');
      await lookup.fill('0901234567');
      await p.getByRole('button', { name: 'Tra', exact: true }).click();
      const pick = p.locator('[data-lookup-results] [data-request="wr-2"]');
      await expect(pick).toBeVisible();
      await pick.locator('[data-quick="receive"]').click();
      const dialog = p.getByRole('alertdialog');
      await expect(dialog).toContainText('TT-20261117-AB12');
      await dialog.locator('[data-confirm="accept"]').click();
      await expect(p.getByText('Đã nhận TR-PICK22 lúc 09:05.')).toBeVisible();
      expect(api.callsTo('POST', '/admin/waste/requests/:id/receive')).toHaveLength(1);

      // w8-01: khai trên 10 vỏ thì không có nút một chạm, chỉ chú thích đếm tay.
      const over = p.locator('[data-request="wr-3"]').first();
      await expect(over.locator('[data-quick-locked="count"]')).toHaveText('Đơn trên 10 vỏ — vui lòng nhập số đếm thực tế từng dòng');
      await expect(over.locator('[data-quick="count"]')).toHaveCount(0);

      await p.locator('[data-request="wr-1"] [data-quick="count"]').first().click();
      await expect(dialog).toContainText('Cộng 8.000 điểm theo đúng số khách khai: 8 thùng Thùng carton cũ');
      await dialog.locator('[data-confirm="accept"]').click();
      await expect(p.getByText('Đã cộng 8.000 điểm cho TR-7K3M9Q.')).toBeVisible();
      const sent = api.callsTo('POST', '/admin/waste/requests/:id/confirm');
      expect(sent).toHaveLength(1);
      expect(sent[0]!.body).toEqual({ lines: [{ itemId: 'i1', declaredQty: 8, receivedQty: 8 }], oneTap: true });
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
    });
  }
});

const TRANSIT_ROW: AdminWasteRequestRowDTO = { ...ROW, id: 'wr-4', code: 'TR-MAIL44', method: 'MAIL_IN', status: 'IN_TRANSIT', receivedAt: null, inTransitAt: '2026-11-10T02:00:00.000Z', carrier: 'SPX', trackingCode: 'SPX4444' };

test.describe('Admin — nhận kiện hàng loạt (w17-03)', () => {
  for (const vp of VIEWPORTS) {
    test(`ô chọn 44 px, thanh dính đáy đếm số đã chọn, hộp xem trước giữ phím trong hộp, lượt thật gửi đúng mã đã xem (${vp.tag} px)`, async ({ page: p, api }) => {
      mockAdminSession(api);
      await p.setViewportSize({ width: vp.width, height: vp.height });
      await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
      api.get('/config/public', { waste: { enabled: true, dropoff: true, mailin: true, pickup: true } });
      api.allowUnmocked('GET /admin/waste/overview');
      api.get('/admin/waste/items', []);
      api.get('/admin/waste/points', []);
      api.get('/admin/waste/unmatched', []);
      api.get('/admin/waste/gifts', []);
      api.get('/admin/waste/gift-redemptions', []);
      api.get('/admin/waste/requests', { rows: [ROW, PICK_ROW, TRANSIT_ROW], nextCursor: null });
      const result = (dryRun: boolean) => ({
        dryRun,
        action: 'MARK_RECEIVED',
        total: 2,
        okCount: 2,
        skippedCount: 0,
        failedCount: 0,
        results: [
          { id: 'wr-2', code: 'TR-PICK22', method: 'PICKUP', from: 'OPEN', ok: true, outcome: dryRun ? 'READY' : 'UPDATED', reason: null, needsPhoneConfirm: false },
          { id: 'wr-4', code: 'TR-MAIL44', method: 'MAIL_IN', from: 'IN_TRANSIT', ok: true, outcome: dryRun ? 'READY' : 'UPDATED', reason: null, needsPhoneConfirm: true },
        ],
        auditLogId: dryRun ? null : 'log-1',
        auditError: null,
      });
      api.post('/admin/waste/requests/bulk-action', ({ call }) => result((call.body as { dryRun: boolean }).dryRun));

      await p.goto('/admin?tab=waste');
      const box = p.locator('[data-waste-bulk-select="TR-PICK22"]');
      await expect(box).toBeVisible({ timeout: 15_000 });
      await expect(p.locator('[data-waste-bulk-select="TR-7K3M9Q"]')).toHaveCount(0);
      const size = await box.boundingBox();
      expect(size!.width).toBeGreaterThanOrEqual(44);
      expect(size!.height).toBeGreaterThanOrEqual(44);
      await box.locator('input').check();
      await p.locator('[data-waste-bulk-select="TR-MAIL44"] input').check();
      const bar = p.getByRole('region', { name: 'Thao tác với yêu cầu đã chọn' });
      await expect(bar).toContainText('Đã chọn 2/50 yêu cầu');
      expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
      await shot(p, `waste-bulk-bar-${vp.tag}`);

      await bar.getByRole('button', { name: /Xem trước/ }).click();
      const d = p.getByRole('dialog');
      await expect(d).toContainText('2 yêu cầu làm được');
      await expect(d.locator('[data-waste-bulk-close]')).toBeFocused();
      const confirm = d.locator('[data-waste-bulk-confirm]');
      await expect(confirm).toBeDisabled();
      await d.locator('[data-waste-bulk-phone] input').check();
      await expect(confirm).toHaveText('Nhận 2 yêu cầu');
      const box2 = await d.boundingBox();
      expect(box2!.x).toBeGreaterThanOrEqual(0);
      expect(box2!.x + box2!.width).toBeLessThanOrEqual(vp.width);
      for (let i = 0; i < 8; i++) {
        await p.keyboard.press('Tab');
        expect(await d.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      }
      await shot(p, `waste-bulk-dialog-${vp.tag}`);
      await confirm.click();
      await expect(d.locator('[data-waste-bulk-summary]')).toHaveText('Đã nhận 2 yêu cầu.');
      const sent = api.callsTo('POST', '/admin/waste/requests/bulk-action').map((c) => c.body);
      expect(sent).toEqual([
        { action: 'MARK_RECEIVED', requestIds: ['wr-2', 'wr-4'], dryRun: true },
        { action: 'MARK_RECEIVED', requestIds: ['wr-2', 'wr-4'], dryRun: false, phoneMatchConfirmed: true },
      ]);
      await p.keyboard.press('Escape');
      await expect(d).toHaveCount(0);
    });
  }
});
