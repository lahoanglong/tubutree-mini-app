import { test, expect, type MockApi } from './support/mock-api';

/**
 * Admin `/admin/goi-mua-lai`: nhân viên CSKH xem khách tới lúc mua lại, bấm mới thấy số. Mock mọi lệnh gọi /api/ nên KHÔNG cần API/DB. Có
 * VISUAL_DIR thì chụp cả trang.
 */
const BASE = '/admin/repurchase-calls';
const login = {
  accessToken: 'mock-access-token',
  refreshToken: 'mock-refresh-token',
  user: { id: 'u-1', role: 'STAFF', fullName: 'Test', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'STAFF1' },
};
const row = (n: number, over: Record<string, unknown> = {}) => ({
  orderId: `o${n}`,
  orderCode: `TB24110${n}`,
  customerName: 'Chị Nguyễn Thị Lan Phương',
  phoneMasked: '*******678',
  guest: true,
  deliveredAt: '2026-11-20T03:00:00.000Z',
  runsOutAt: '2026-12-20T03:00:00.000Z',
  items: [{ name: 'Nước rửa chén hương quế Tubu Tree', variationName: 'Chai 500ml', quantity: 2 }],
  lastView: null,
  ...over,
});

function mock(api: MockApi, staffPermissions: string[]) {
  api.post('/auth/refresh', login);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/ops/access', { role: 'STAFF', staffPermissions });
  api.get(BASE, { rows: [row(1), row(2, { customerName: 'Anh Minh', guest: false, lastView: { at: '2026-12-23T03:00:00.000Z', by: 'Hoa' } })], total: 2 });
  api.post(`${BASE}/o1/phone`, { phone: '0912345678' });
}

for (const vp of [
  { width: 375, height: 812 },
  { width: 1440, height: 900 },
]) {
  test(`goi-mua-lai ${vp.width}px: số che, bấm mới xin số, không tràn ngang`, async ({ page, api }) => {
    await page.setViewportSize(vp);
    mock(api, ['CSKH']);
    const reveals: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().includes(BASE)) reveals.push(r.url());
    });
    await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await page.goto('/admin/goi-mua-lai');
    await expect(page.getByRole('heading', { name: 'Khách tới lúc mua lại' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Màn này không gửi tin cho khách.')).toBeVisible();
    await expect(page.getByText('*******678').first()).toBeVisible();
    expect(reveals).toEqual([]);
    const reveal = page.getByRole('button', { name: /Xem số/ }).first();
    if (vp.width < 640) expect((await reveal.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await reveal.click();
    await expect(page.getByRole('link', { name: /0912345678/ })).toHaveAttribute('href', 'tel:0912345678');
    expect(reveals).toHaveLength(1);
    const dir = process.env.VISUAL_DIR;
    if (dir) await page.screenshot({ path: `${dir}/goi-mua-lai-${vp.width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test('goi-mua-lai: nhân viên kho bị chặn, không gọi API danh sách', async ({ page, api }) => {
  mock(api, ['KHO']);
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes(BASE)) asked.push(r.url());
  });
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/goi-mua-lai');
  await expect(page.locator('main')).toContainText('Chỉ quản trị viên và nhân viên CSKH', { timeout: 15_000 });
  expect(asked).toEqual([]);
});
