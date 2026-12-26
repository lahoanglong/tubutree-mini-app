import { mkdirSync } from 'fs';
import path from 'path';
import { test, expect } from './support/mock-api';

/**
 * Admin › Sức khoẻ hệ thống: thẻ "Đơn ERP bị từ chối" (đơn Chợ Deli ERP gửi hỏng hoặc chưa rõ kết quả). Mọi lệnh gọi /api/ được giả.
 * Kiểm ở 375 và 1280: không tràn ngang, nút đủ to, Thử lại / Đã kiểm tay gọi đúng đơn. Ảnh vào SHOT_DIR khi có.
 */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

const HEALTH = {
  generatedAt: '2026-11-18T03:00:00.000Z',
  thresholds: { unsyncedMinutes: 30, stuckOrders: 1, webhookFailed: 1, queueFailed1h: 5, repeatHours: 6, gomdonBacklogMinutes: 15 },
  pancake: {
    configured: true,
    lastPushOkAt: '2026-11-18T02:55:00.000Z',
    lastWebhookAt: '2026-11-18T02:58:00.000Z',
    lastWebhookProcessedAt: '2026-11-18T02:58:00.000Z',
    webhookFailed24h: 0,
    webhookFailedOpen: 0,
    webhookStuck: 0,
    failedEvents: [],
    unsynced: 0,
    stuck: 0,
    stuckOrders: [],
    attention: 0,
    attentionOrders: [],
    catalog: { lastOkAt: '2026-11-18T02:45:00.000Z', lastErrorAt: null, lastError: null, detail: { count: 120, failed: 0 } },
  },
  gomdon: {
    configured: true,
    connection: { lastOkAt: '2026-11-18T02:00:00.000Z', lastErrorAt: null, lastError: null, credentialsRejected: false },
    credentialsRejected: false,
    lastWebhookAt: null,
    webhookFailed24h: 0,
    webhookFailedOpen: 0,
    failedEvents: [],
    openAlerts: 0,
    alerts: [],
    attention: 0,
    backlog: 0,
    backlogOrders: [],
  },
  queues: { ok: true, items: [] },
  problems: [],
};

const ORDERS = [
  { externalRef: 'TB1234567', kind: 'tao', reason: '409_item_unavailable', attempts: 1, failedAt: '2026-12-17T14:00:00.000Z' },
  { externalRef: 'TB2345678', kind: 'huy', reason: 'cancel_manual', attempts: 1, failedAt: '2026-12-17T14:30:00.000Z' },
  { externalRef: 'TB3456789', kind: 'chua_ro', reason: 'chua_ro', attempts: 2, failedAt: '2026-12-17T15:00:00.000Z' },
];

const SHOT_DIR = process.env.SHOT_DIR;

for (const size of [{ w: 375, h: 800 }, { w: 1280, h: 900 }]) {
  test(`Admin: thẻ Đơn ERP bị từ chối ở ${size.w}px`, async ({ page, api }) => {
    await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await page.setViewportSize({ width: size.w, height: size.h });
    api.post('/auth/refresh', ADMIN_LOGIN);
    api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
    api.get('/admin/config', []);
    api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
    api.allowUnmocked('GET /admin/mss/order-events');
    api.get('/admin/mss/catalog', { items: [] });
    api.get('/admin/ops/inbox', { generatedAt: '2026-12-17T03:00:00.000Z', items: [] });
    api.get('/admin/ops/health', HEALTH);
    api.get('/admin/perf/vitals', { days: 7, since: '2026-12-10T03:00:00.000Z', minSamples: 50, rows: [] });
    let orders = [...ORDERS];
    api.get('/admin/partner-b2c/failed-orders', () => ({ orders }));
    const acked: string[] = [];
    const retried: string[] = [];
    api.post('/admin/partner-b2c/failed-orders/TB1234567/retry', () => (retried.push('TB1234567'), { ok: true }));
    api.post('/admin/partner-b2c/failed-orders/TB3456789/ack', () => {
      acked.push('TB3456789');
      orders = orders.filter((o) => o.externalRef !== 'TB3456789');
      return { ok: true };
    });

    await page.goto('/admin?tab=opsHealth#don-can-xu-ly');
    const card = page.locator('section[aria-label="Đơn ERP bị từ chối"]');
    await expect(card).toBeVisible();
    await expect(card).toContainText('TB1234567');
    await expect(card).toContainText('Có món không còn trong bảng giá ERP');
    await expect(card).toContainText('Khách đã huỷ: từ chối nháp đơn này trên ERP rồi bấm Đã kiểm tay');
    await expect(card).toContainText('ERP chưa xác nhận đã nhận đơn hay chưa');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const boxes = await card.locator('button').evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect().height));
    expect(Math.min(...boxes)).toBeGreaterThanOrEqual(32);

    await card.scrollIntoViewIfNeeded();
    if (SHOT_DIR) {
      mkdirSync(SHOT_DIR, { recursive: true });
      await card.screenshot({ path: path.join(SHOT_DIR, `admin-erp-failed-orders-${size.w}.png`) });
    }

    await card.locator('li').first().getByRole('button', { name: 'Thử lại' }).click();
    await expect.poll(() => retried).toEqual(['TB1234567']);
    await card.locator('li').nth(2).getByRole('button', { name: 'Đã kiểm tay' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Đã kiểm tay' }).click();
    await expect.poll(() => acked).toEqual(['TB3456789']);
    await expect(card.getByText('TB3456789')).toHaveCount(0);
  });
}
