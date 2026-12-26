import { test, expect, type MockApi } from './support/mock-api';

/**
 * Admin `/admin/link-ban-hang`: tạo link gắn nguồn, mẫu tin nháp, kết quả theo link. Kiểm ở 375px và 1440px: không tràn ngang. Mock mọi lệnh
 * gọi /api/ nên KHÔNG cần API/DB. Có VISUAL_DIR thì chụp cả trang.
 */
const LOGIN = (role: 'ADMIN' | 'STAFF') => ({
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role, fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
});
const row = (key: string, sessions: number, cart: number, placed: number, paid: number) => ({
  key,
  sessions,
  steps: { product_viewed: sessions, add_or_buy: cart, checkout_started: placed, place_order_click: placed, order_placed: placed },
  paid,
});
const FUNNEL = {
  generatedAt: '2026-12-24T03:00:00.000Z',
  window: 'd7',
  dimension: 'link',
  rows: [row('ban-nhom-refill', 1_204, 212, 31, 18), row('ban-zalo-khach-san', 86, 20, 6, 4), row('ban-the-dot-1-thang-12-hop-lon-2026', 41, 5, 2, 0), row('ban-fb-qua-tet', 12, 1, 0, 0)],
  other: null,
};

function mockAdmin(api: MockApi, role: 'ADMIN' | 'STAFF' = 'ADMIN') {
  api.post('/auth/refresh', LOGIN(role));
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/analytics/funnel-by-source', FUNNEL);
}

for (const vp of [
  { width: 375, height: 812 },
  { width: 1440, height: 900 },
]) {
  test(`link-ban-hang ${vp.width}px: tạo và chép link, mẫu tin còn khoá, bảng kết quả, không tràn ngang`, async ({ page, api, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize(vp);
    mockAdmin(api);
    await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await page.goto('/admin/link-ban-hang');
    const main = page.locator('main');
    await expect(main.locator('[data-seller-results] tfoot')).toContainText('1.343', { timeout: 15_000 });
    await expect(main.locator('[data-seller-message]')).toContainText('Bản nháp, chờ chủ duyệt');
    await expect(page.getByRole('button', { name: 'Chép tin' })).toBeDisabled();

    await page.getByLabel('Gửi cho ai').selectOption('refill');
    const url = 'https://tubutree.com/tiet-kiem-refill?src=zalo-nhom&utm_campaign=ban-nhom-refill';
    await expect(main.locator('[data-seller-url]')).toHaveText(url);
    const dir = process.env.VISUAL_DIR;
    if (dir) await page.screenshot({ path: `${dir}/link-ban-hang-${vp.width}.png`, fullPage: true });

    const copy = page.getByRole('button', { name: 'Sao chép link' });
    // Nút admin chỉ cao 44px ở khổ điện thoại, máy tính giữ hàng gọn.
    if (vp.width < 640) expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await copy.click();
    await expect(page.getByRole('button', { name: 'Đã sao chép' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Tải mã QR' }).click();
    expect((await download).suggestedFilename()).toBe('qr-ban-nhom-refill.png');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test('link-ngan: link cũ mở đúng tab Link rút gọn, đổi tab qua lại, không tràn ngang', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  mockAdmin(api);
  api.get('/admin/short-links', []);
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/link-ngan');
  const tab = (name: string) => page.getByRole('group', { name: 'Loại link' }).getByRole('button', { name });
  await expect(tab('Link rút gọn')).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
  await expect(page).toHaveURL(/\/admin\/link-ban-hang\?tab=rut-gon$/);
  await expect(page.getByRole('form', { name: 'Tạo link rút gọn' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await tab('Link bán hàng').click();
  await expect(page).toHaveURL(/\/admin\/link-ban-hang$/);
  await expect(page.getByLabel('Gửi cho ai')).toBeVisible();
});

test('link-ban-hang: nhân viên không xem được và trang không gọi số liệu', async ({ page, api }) => {
  mockAdmin(api, 'STAFF');
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/link-ban-hang');
  await expect(page.locator('main')).toContainText('Chỉ quản trị viên dùng được màn này.', { timeout: 15_000 });
  expect(api.calls.some((c) => c.path === '/admin/analytics/funnel-by-source')).toBe(false);
});
