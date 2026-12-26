import { test, expect, type MockApi } from './support/mock-api';
import type { Page as PwPage } from '@playwright/test';

/**
 * Bàn đóng gói làm trọn việc trên điện thoại 390px: quét mã, thấy món và số lượng, bấm "Đã đóng gói" bằng ngón cái; thẻ "Đơn cần đóng gói"
 * ở Hôm nay mở đúng hàng đợi. Mock mọi lệnh gọi /api, không cần API/DB. Ảnh chỉ chụp khi đặt PACK_SHOT_DIR.
 */

const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const HEIGHT = 844;

const READY = {
  result: 'MATCHED',
  kind: 'ORDER',
  code: 'TB2612150001',
  channel: 'checkout',
  status: 'CONFIRMED',
  itemCount: 7,
  pancakeOrderId: '987654321',
  canPack: true,
  blockReason: null,
  items: [
    { name: 'Nước rửa chén bồ hòn hữu cơ hương sả chanh', variant: 'Chai 500ml', quantity: 2, gift: false },
    { name: 'Xà phòng thiên nhiên', variant: 'Bánh 100g', quantity: 12, gift: false },
    { name: 'Nước giặt sinh học', variant: 'Túi 2 lít', quantity: 1, gift: false },
    { name: 'Bàn chải tre', variant: null, quantity: 4, gift: false },
    { name: 'Dầu gội bưởi', variant: 'Chai 300ml', quantity: 1, gift: false },
    { name: 'Khăn lau đa năng', variant: 'Bộ 3', quantity: 1, gift: false },
    { name: 'Túi vải Tubu', variant: null, quantity: 1, gift: true },
  ],
};

function mockAdmin(api: MockApi) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
  api.get('/admin/config', []);
  api.get('/staff/packing/photos', []);
  api.allowUnmocked('GET /admin/:a', 'GET /admin/:a/:b', 'GET /admin/:a/:b/:c', 'GET /me/:a', 'GET /config/public', 'GET /me/:a/:b', 'GET /:a', 'GET /:a/:b');
}

const noHorizontalOverflow = (p: PwPage) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function shot(p: PwPage, name: string, fullPage = false) {
  const dir = process.env.PACK_SHOT_DIR;
  if (dir) await p.screenshot({ path: `${dir}/${name}.png`, fullPage });
}

test.use({ viewport: { width: 390, height: HEIGHT }, hasTouch: true, isMobile: true });

test.describe('Bàn đóng gói (390 px, một tay)', () => {
  test.beforeEach(async ({ page: p, api }) => {
    mockAdmin(api);
    await p.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  });

  test('tra mã, thấy món và số lượng, chạm đúp "Đã đóng gói" chỉ gửi một lệnh rồi sẵn sàng quét đơn kế', async ({ page: p, api }) => {
    api.get('/staff/packing/lookup', READY);
    api.put('/admin/orders/:id/status', { id: 'o1', code: READY.code, status: 'PACKED' });
    await p.goto('/admin/dong-goi');
    const input = p.locator('#packing-code');
    await expect(input).toBeVisible({ timeout: 30_000 });
    await input.fill(READY.code);
    await p.getByRole('button', { name: 'Tra mã' }).tap();

    const card = p.locator('[data-packing-order]');
    await expect(card.locator('[data-packing-items] li')).toHaveCount(READY.items.length);
    await expect(card.locator('[data-packing-items] li').nth(1)).toContainText('12×');
    await expect(card).toContainText('Món trong đơn (22)');

    // Đơn dài hơn màn: nút vẫn ghim ở nửa dưới, trong tầm ngón cái, không phải cuộn.
    const done = card.getByRole('button', { name: 'Đã đóng gói' });
    await expect(done).toBeInViewport({ ratio: 1 });
    const box = (await done.boundingBox())!;
    expect(box.y).toBeGreaterThan(HEIGHT / 2);
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.width).toBeGreaterThanOrEqual(300);
    expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
    await shot(p, 'dong-goi-390-san-sang');
    await shot(p, 'dong-goi-390-san-sang-full', true);

    await done.dblclick();
    await expect(card.getByRole('status')).toContainText(`Đã đóng gói đơn ${READY.code}`);
    await expect(done).toHaveCount(0);
    await expect(input).toHaveValue('');
    const puts = api.callsTo('PUT', '/admin/orders/:id/status');
    expect(puts).toHaveLength(1);
    expect(puts[0]!.path).toBe(`/admin/orders/${READY.code}/status`);
    expect(puts[0]!.body).toMatchObject({ status: 'PACKED' });
    await shot(p, 'dong-goi-390-xong');
  });

  test('đơn không đóng gói được: nói rõ lý do, không có nút', async ({ page: p, api }) => {
    api.get('/staff/packing/lookup', { ...READY, status: 'CANCELLED', canPack: false, blockReason: `Đơn ${READY.code} đã huỷ: không soạn, không đóng gói.` });
    await p.goto('/admin/dong-goi');
    await p.locator('#packing-code').fill(READY.code);
    await p.getByRole('button', { name: 'Tra mã' }).tap();
    const card = p.locator('[data-packing-order]');
    await expect(card.getByRole('alert')).toContainText('đã huỷ: không soạn, không đóng gói');
    await expect(card.getByRole('button', { name: 'Đã đóng gói' })).toHaveCount(0);
    expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
    await shot(p, 'dong-goi-390-bi-chan');
  });

  test('Hôm nay: thẻ "Đơn cần đóng gói" ghi đơn quá 24 giờ, chạm vào ra đúng hàng đợi, cũ nhất trước', async ({ page: p, api }) => {
    api.get('/admin/ops/inbox', {
      generatedAt: '2026-12-23T03:00:00.000Z',
      items: [
        { key: 'returnsPending', count: 1, oldestAt: '2026-12-22T03:00:00.000Z' },
        { key: 'ordersToPack', count: 5, oldestAt: '2026-11-15T03:00:00.000Z', parts: { over24h: 4 } },
      ],
    });
    api.get('/admin/ops/health', { problems: [], cronJobs: [] });
    api.get('/admin/analytics/retention', []);
    api.get('/admin/orders', { data: [], meta: { page: 1, limit: 20, total: 0 } });
    api.get('/admin/orders/status-counts', { all: 5, byStatus: { CONFIRMED: 5 } });
    await p.goto('/admin');
    const cards = p.locator('[data-inbox]');
    await expect(cards.first()).toHaveAttribute('data-inbox', 'ordersToPack', { timeout: 30_000 });
    await expect(cards.first()).toContainText('4 đơn quá 24 giờ');
    await expect(cards.first()).toContainText('Cũ nhất: 38 ngày');
    await cards.first().scrollIntoViewIfNeeded();
    await shot(p, 'hom-nay-390-the-dong-goi');
    await cards.first().tap();
    await expect(p).toHaveURL(/status=CONFIRMED&queue=to_pack/);
    await expect(p.getByRole('group', { name: 'Đang lọc' }).locator('[data-active-filter="queue"]')).toHaveText('Đơn cần đóng gói, cũ nhất trước');
    // Tab còn gọi cùng đường này để đếm số trên chip, nên tìm đúng lời gọi của hàng đợi thay vì lời gọi cuối.
    await expect.poll(() => api.callsTo('GET', '/admin/orders').find((c) => c.query.get('queue') === 'to_pack')?.query.get('order')).toBe('asc');
    expect(await noHorizontalOverflow(p)).toBeLessThanOrEqual(0);
    await shot(p, 'don-hang-390-hang-doi-dong-goi');
  });
});
