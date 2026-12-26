import { test, expect, type MockApi } from './support/mock-api';

/**
 * Admin, Mẫu thông báo, tab "Xem trước" (link cũ `/admin/xem-truoc-tin-nhac` chuyển về đây; chỉ đọc): từng loại tin nhắc với cờ, chữ mẫu, số khách.
 * Kiểm ở 375px và 1440px: không tràn ngang; nhân viên không thấy phần đếm khách. Mock mọi lệnh gọi /api/ nên KHÔNG cần API/DB. Có VISUAL_DIR thì chụp cả trang.
 */
const login = (role: 'ADMIN' | 'STAFF') => ({
  accessToken: 'mock-access-token',
  refreshToken: 'mock-refresh-token',
  user: { id: 'u-1', role, fullName: 'Test', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
});
const BASE = '/admin/notifications/reminder-previews';

const item = (key: string, name: string, flag: string, over: Record<string, unknown> = {}) => ({
  key,
  name,
  flags: [{ key: flag, on: false }],
  on: false,
  channel: 'Trong app',
  conditions: ['Mỗi khách một tin trong 7 ngày', 'Chưa mua lại, chưa trả hàng'],
  sampleText: '🛒 Bạn còn 1 món trong giỏ (có Nước rửa chén hương quế 500ml)! Hoàn tất đơn để nhận hàng sớm nhé.',
  sampleNote: null,
  ...over,
});
const ITEMS = [
  item('cart', 'Nhắc giỏ bỏ quên', 'remarketing.cart_recovery_safe_enabled'),
  item('reorder_cycle', 'Nhắc mua lại theo chu kỳ', 'retention.reorder_cycle_enabled', { on: true, channel: 'Trong app + ZNS' }),
  item('refill_zalo', 'Nhắc Refill qua Zalo', 'mss.refill_zalo_enabled', { sampleText: null, sampleNote: 'MSS soạn chữ theo mẫu Zalo đã duyệt, Tubu không giữ bản chữ này.', channel: 'Zalo (MSS)' }),
];
const counts = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  countedAt: '2026-12-23T03:05:00.000Z',
  today: { eligible: 1240, excluded: [{ reason: 'ALREADY_REMINDED', count: 320 }, { reason: 'OPTED_OUT', count: 45 }, { reason: 'QUIET_HOURS', count: 12 }] },
  last7Days: { eligible: 5310, excluded: [{ reason: 'ALREADY_REMINDED', count: 910 }] },
  zns: null,
  truncated: false,
  last7Truncated: false,
  problem: null,
  ...over,
});

function mock(api: MockApi, role: 'ADMIN' | 'STAFF') {
  api.post('/auth/refresh', login(role));
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/ops/access', { role, staffPermissions: role === 'STAFF' ? ['MARKETING'] : [] });
  api.get('/admin/ops/inbox', { generatedAt: '2026-12-23T03:00:00.000Z', items: [] });
  api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
  api.get('/admin/config', []);
  api.get('/admin/notification-templates', [
    { id: 't-1', code: 'CART_ABANDONED', channel: 'INAPP', bodyTemplate: 'Bạn còn {{count}} món trong giỏ.', zaloTemplateId: null, delivery: 'INAPP', sent30d: { INAPP: 12, ZNS: 0 }, znsFailed30d: 0, znsLastError: null, znsConfigKey: null, staffEditable: true, variables: [{ key: 'count', label: 'số món' }] },
  ]);
  api.get('/admin/notification-templates/preview', {
    items: [{ kind: 'template', code: 'CART_ABANDONED', channel: 'INAPP', subject: null, text: 'Bạn còn 1  món trong giỏ.', textWithoutNotes: null, problems: ['Có hai dấu cách liền nhau'] }],
    summary: { total: 1, withProblems: 1 },
  });
  api.allowUnmocked('GET /admin/:a', 'GET /admin/:a/:b', 'GET /admin/:a/:b/:c', 'GET /me/:a', 'GET /config/public', 'GET /me/:a/:b');
  api.get(BASE, ITEMS);
  api.get(`${BASE}/cart/counts`, counts('cart'));
  api.get(`${BASE}/reorder_cycle/counts`, counts('reorder_cycle', { zns: { eligible: 210, excluded: [{ reason: 'NO_PHONE', count: 30 }, { reason: 'NO_CONSENT', count: 18 }], delayed: true } }));
  api.get(`${BASE}/refill_zalo/counts`, counts('refill_zalo', { problem: 'MSS chưa nối nên bật cờ cũng không gửi.' }));
}

for (const vp of [
  { width: 375, height: 812 },
  { width: 1440, height: 900 },
]) {
  test(`xem-truoc-tin-nhac ${vp.width}px: đủ thẻ, số khách, mở điều kiện, không tràn ngang, không lệnh ghi`, async ({ page, api }) => {
    await page.setViewportSize(vp);
    mock(api, 'ADMIN');
    const writes: string[] = [];
    page.on('request', (r) => {
      // Khung quản trị tự đếm lượt mở màn ở mọi trang; đó không phải lệnh ghi của màn này.
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/admin/screen-views') return;
      if (r.method() !== 'GET' && r.url().includes('/admin/')) writes.push(`${r.method()} ${r.url()}`);
    });
    await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await page.goto('/admin/xem-truoc-tin-nhac');
    const view = page.getByRole('group', { name: 'Mục mẫu thông báo' });
    await expect(view.getByRole('button', { name: 'Xem trước' })).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
    await expect(page).toHaveURL(/\/admin\?tab=notificationTemplates#xem-truoc$/);
    for (const i of ITEMS) await expect(page.getByRole('region', { name: i.name })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Nhắc Refill qua Zalo' })).toContainText('MSS chưa nối', { timeout: 15_000 });
    await expect(page.getByRole('region', { name: 'Nhắc mua lại theo chu kỳ' })).toContainText('Qua ZNS hôm nay: 210 khách, chờ hết giờ nghỉ');
    const dir = process.env.VISUAL_DIR;
    if (dir) await page.screenshot({ path: `${dir}/xem-truoc-tin-nhac-${vp.width}.png`, fullPage: true });

    const cart = page.getByRole('region', { name: 'Nhắc giỏ bỏ quên' });
    await expect(cart).toContainText('1.240');
    await cart.getByText('Điều kiện và cờ').click();
    await expect(cart.getByText('remarketing.cart_recovery_safe_enabled')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await view.getByRole('button', { name: 'Mẫu tin' }).click();
    await expect(page).toHaveURL(/\/admin\?tab=notificationTemplates$/);
    const row = page.locator('[data-template="CART_ABANDONED"]');
    await expect(row).toContainText('Giỏ hàng bỏ quên');
    await expect(row).not.toContainText('CART_ABANDONED');
    await row.getByRole('button', { name: 'Sửa mẫu Giỏ hàng bỏ quên' }).click();
    await expect(row).toContainText('CART_ABANDONED');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    expect(writes).toEqual([]);
  });
}

test('xem-truoc-tin-nhac: nhân viên Marketing chỉ thấy phần kiểm tra tin, không gọi API đếm khách', async ({ page, api }) => {
  mock(api, 'STAFF');
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes(BASE)) asked.push(r.url());
  });
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/xem-truoc-tin-nhac');
  const check = page.getByRole('region', { name: 'Xem trước tin gửi khách' });
  await expect(check).toContainText('Giỏ hàng bỏ quên', { timeout: 15_000 });
  await expect(page.getByRole('region', { name: 'Nhắc giỏ bỏ quên' })).toHaveCount(0);
  expect(asked).toEqual([]);
});
