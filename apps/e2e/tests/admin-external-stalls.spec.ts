import { test, expect } from './support/mock-api';
import type { ExternalOrder, ExternalOrderSourceRow, ExternalStalls } from '../../web/src/lib/admin-client';

/** Admin, tab Đơn ngoài app: gian im và đơn sàn đứng yên đếm theo gian, bấm ra đúng danh sách. Mock mọi lệnh gọi /api. */
const STALLS: ExternalStalls = {
  openDays: 3,
  returningDays: 10,
  open: 10,
  returning: 6,
  shops: [
    { sourceKey: '-5|1001|-5', label: 'Lazada 1001', lastOrderAt: '2026-12-10T03:00:00.000Z', silentDays: 10, open: 5, returning: 0 },
    { sourceKey: '-3|1000000002|-3', label: 'Shopee 1000000002', lastOrderAt: '2026-12-20T03:00:00.000Z', silentDays: null, open: 3, returning: 4 },
    { sourceKey: '-9|1000000003|-9', label: 'TikTok 1000000003', lastOrderAt: '2026-12-20T03:00:00.000Z', silentDays: null, open: 2, returning: 2 },
  ],
};

const SOURCES: ExternalOrderSourceRow[] = Array.from({ length: 8 }, (_, i) => ({
  sourceKey: `-3|${2000 + i}|-3`,
  orderSources: '-3',
  account: String(2000 + i),
  marketplaceId: '-3',
  currentKind: 'MARKETPLACE',
  currentChannel: 'shopee',
  total: 10,
  bySource: { MARKETPLACE: 10 },
  lastSeenAt: '2026-12-20T03:00:00.000Z',
}));

const ORDER: ExternalOrder = {
  id: 'x1',
  pancakeOrderId: '910001',
  source: 'MARKETPLACE',
  channel: 'lazada',
  sourceKey: '-5|1001|-5',
  trackingCode: 'LEXVN0123456789',
  trackingCodes: ['LEXVN0123456789'],
  marketplaceOrderSn: '500000000000001',
  phone: null,
  goodsValue: 120_000,
  pancakeStatus: 1,
  status: 'OPEN',
  pancakeInsertedAt: '2026-12-12T03:00:00.000Z',
  pancakeUpdatedAt: '2026-12-14T03:00:00.000Z',
  deliveredAt: null,
  firstSeenAt: '2026-12-12T03:00:00.000Z',
};

for (const vp of [{ width: 1280, height: 900 }, { width: 375, height: 812 }]) {
  test(`Đơn ngoài app: gian im và đơn đứng yên, bấm ô ra danh sách của gian (${vp.width} px)`, async ({ page: p, api }) => {
    api.post('/auth/refresh', {
      accessToken: 'mock-admin-access-token',
      refreshToken: 'mock-admin-refresh-token',
      user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
    });
    api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
    api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
    api.get('/admin/config', []);
    api.get('/admin/external-orders/sources', { sources: SOURCES, truncated: false });
    api.get('/admin/external-orders/stalls', STALLS);
    api.get('/admin/external-orders', { data: [ORDER], meta: { page: 1, limit: 20, total: 5 } });
    await p.setViewportSize(vp);
    await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));

    await p.goto('/admin?tab=externalOrders');
    const shops = p.locator('[data-stall-shop]');
    await expect(shops).toHaveCount(3, { timeout: 15_000 });
    await expect(shops.first()).toContainText('10 ngày không có đơn');
    const chip = shops.first().getByRole('button', { name: '5 chưa giao' });
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => api.callsTo('GET', '/admin/external-orders').at(-1)?.query.get('stalled')).toBe('OPEN');
    expect(api.callsTo('GET', '/admin/external-orders').at(-1)?.query.get('sourceKey')).toBe('-5|1001|-5');
    await expect(p.locator('[data-external-order]')).toContainText('Đặt lúc');
    await expect(p.locator('[data-external-order]').first()).toBeInViewport({ ratio: 0.5 });
    if (process.env.STALLS_SHOT_DIR) await p.screenshot({ path: `${process.env.STALLS_SHOT_DIR}/sau-khi-bam-${vp.width}.png` });
    expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    if (process.env.STALLS_SHOT_DIR) await p.screenshot({ path: `${process.env.STALLS_SHOT_DIR}/gian-${vp.width}.png`, fullPage: true });
    await p.getByRole('button', { name: 'Bỏ lọc gian' }).click();
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
  });
}
