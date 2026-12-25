import { expect, test, type MockApi } from './support/mock-api';

/**
 * Kho (/admin/doi-soat-kho?tab=nhap-hang) và CSKH (/admin, mục Hôm nay) gọi khách để lại số khi hàng về, ở 375px và 1280px: số che tới khi bấm
 * "Xem số", "Đã báo khách" có hoàn tác, không tràn ngang, nút trên điện thoại đủ 44px. Mock mọi lệnh gọi /api/: KHÔNG cần API/DB. RESTOCK_SHOTS=<thư mục> thì chụp ảnh.
 */
const SHOTS = process.env.RESTOCK_SHOTS;
const PHONE = '0912345111';

const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

const planRow = (sku: string, productName: string, over: Record<string, unknown>) => ({
  variationId: `var-${sku}`, productId: `p-${sku}`, productName, variationName: '1L', sku, supplier: 'Tubu Tree', stock: 0, sold: 12, waiting: 0,
  backordered: 0, perDay: 1, coverDays: 0, urgency: 'OUT', suggestedQty: 30, ...over,
});

const CSKH_LOGIN = { ...ADMIN_LOGIN, user: { ...ADMIN_LOGIN.user, id: 'cskh-1', role: 'STAFF', fullName: 'Test CSKH' } };

const VIEWS = [
  { who: 'kho', url: '/admin/doi-soat-kho?tab=nhap-hang', login: ADMIN_LOGIN },
  { who: 'cskh', url: '/admin', login: CSKH_LOGIN },
];

function mockAdmin(api: MockApi, login: typeof ADMIN_LOGIN) {
  api.post('/auth/refresh', login);
  api.get('/admin/ops/access', { role: 'STAFF', staffPermissions: ['CSKH'] });
  api.get('/admin/ops/inbox', { generatedAt: '2026-12-24T03:00:00.000Z', items: [{ key: 'returnsPending', count: 1 }] });
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/restock-planner', {
    generatedAt: '2026-12-24T03:00:00.000Z', windowDays: 14, targetDays: 30, q: '', supplier: null,
    counts: { scanned: 40, needReorder: 1, outOfStock: 1, waiting: 3, units: 30 },
    suppliers: [{ name: 'Tubu Tree', rows: 1, units: 30 }],
    rows: [planRow('TB-NRC-1L', 'Nước rửa chén bồ hòn', { waiting: 3, guestWaiting: 3 })],
    truncated: false,
  });
  api.get('/admin/restock-planner/guest-ready', {
    rows: [
      { variationId: 'var-ve', productName: 'Nước giặt sinh học hương sả chanh cho da nhạy cảm', variationName: 'Túi 3,8L', sku: 'TB-NG-38', count: 3 },
      { variationId: 'var-ve2', productName: 'Xà bông bồ hòn', variationName: 'Bánh 100g', sku: 'TB-XB-100', count: 1 },
    ],
  });
  // Như máy chủ thật: dòng đã báo không còn trong lần tải sau.
  const gone = new Set<string>();
  api.get('/admin/restock-planner/guest-waiters', () => {
    const items = [
      { id: 'w1', phoneMasked: '091****111', createdAt: '2026-12-20T03:00:00.000Z' },
      { id: 'w2', phoneMasked: '093****222', createdAt: '2026-12-21T03:00:00.000Z' },
      { id: 'w3', phoneMasked: '097****333', createdAt: '2026-12-22T03:00:00.000Z' },
    ].filter((i) => !gone.has(i.id));
    return { variationId: 'var-ve', total: items.length, items, nextCursor: null };
  });
  api.post('/admin/restock-planner/guest-waiters/:id/phone', { phone: PHONE });
  api.post('/admin/restock-planner/guest-waiters/:id/contacted', ({ params }) => {
    gone.add(params.id!);
    return { contactedBy: params.id === 'w3' ? 'other' : 'me' };
  });
  api.delete('/admin/restock-planner/guest-waiters/:id/contacted', ({ params }) => {
    gone.delete(params.id!);
    return { ok: true };
  });
}

const CASES = VIEWS.flatMap((v) => [{ ...v, width: 375, height: 812 }, { ...v, width: 1280, height: 900 }]);

for (const { who, url, login, width, height } of CASES) {
  test(`${who} ${width}px: xem số từng dòng, đã báo, hoàn tác`, async ({ page, api }) => {
    await page.setViewportSize({ width, height });
    mockAdmin(api, login);
    const shot = async (name: string) => {
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${who}-${width}-${name}.png`, animations: 'disabled' });
    };
    await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await page.goto(url);
    const box = page.locator('[data-guest-ready]');
    await expect(box).toBeVisible({ timeout: 60_000 });
    await box.scrollIntoViewIfNeeded();
    await shot('1-hang-da-ve');

    await box.getByRole('button', { name: '3 khách để lại số' }).click();
    const rows = box.locator('[data-guest-waiters] li');
    await expect(rows).toHaveCount(3);
    await expect(page.locator('body')).not.toContainText(PHONE);
    if (width === 375) {
      for (const b of await rows.getByRole('button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await shot('2-danh-sach-che-so');

    await rows.nth(0).getByRole('button', { name: 'Xem số' }).click();
    await expect(rows.nth(0).getByRole('link', { name: PHONE })).toHaveAttribute('href', `tel:${PHONE}`);
    await expect(rows.nth(1)).toContainText('093****222');
    await rows.nth(1).getByRole('button', { name: 'Đã báo khách' }).click();
    await expect(rows.nth(1).getByRole('button', { name: 'Hoàn tác' })).toBeFocused();
    await rows.nth(2).getByRole('button', { name: 'Đã báo khách' }).click();
    await expect(rows.nth(2)).toContainText('Đồng nghiệp đã báo');
    // Quá 600 ms chống bấm đúp, và đủ lâu để một lần tải lại (nếu có) kịp gỡ dòng.
    await page.waitForTimeout(1000);
    await shot('3-xem-so-da-bao');

    await rows.nth(1).getByRole('button', { name: 'Hoàn tác' }).click();
    await expect(rows.nth(1).getByRole('button', { name: 'Đã báo khách' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    await page.reload();
    await box.getByRole('button', { name: '3 khách để lại số' }).click();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText('093****222');
  });
}
