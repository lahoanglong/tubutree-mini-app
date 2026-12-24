import { test, expect } from './support/mock-api';

/**
 * Tab "Google" ở /admin/cam-nang, API giả hoàn toàn: chạy bằng E2E_SCOPE=web-admin.
 * SEARCH_STATS_SHOTS=<thư mục> thì lưu thêm ảnh 375px và 1280px.
 */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const PERIOD = { from: '2026-11-23', to: '2026-12-20' };
const BEFORE = { from: '2026-10-26', to: '2026-11-22' };
const line = (label: string, i: number) => ({
  label,
  impressions: 12_400 - i * 530,
  clicks: 96 - i * 4,
  ctr: (96 - i * 4) / (12_400 - i * 530),
  position: 4.2 + i,
  previous: i % 3 === 2 ? null : { impressions: 11_000 - i * 200, clicks: 80 + i, ctr: 0.0073, position: 5.1 + i },
});
const table = (labels: string[]) => ({
  importedAt: '2026-12-23T03:00:00.000Z',
  truncated: false,
  totals: { impressions: 98_200, clicks: 1_204, ctr: 0.0123 },
  previous: { ...BEFORE, totals: { impressions: 90_100, clicks: 1_250, ctr: 0.0139 } },
  items: labels.map(line),
});
const EMPTY = { periods: [], period: null, lowCtrPct: 1, pages: null, queries: null };
const FULL = {
  periods: [PERIOD, BEFORE],
  period: PERIOD,
  lowCtrPct: 1,
  pages: table(['/', '/cam-nang/rua-tay-dung-cach-5-buoc-it-nhat-20-giay', 'blog.tubutree.com/2021/10/16/nuoc-rua-chen-organic', ...Array.from({ length: 17 }, (_, i) => `/san-pham/mon-${i}`)]),
  queries: table(['nước rửa chén hữu cơ loại nào tốt', 'cách rửa tay đúng cách', 'tubu tree']),
};

for (const width of [375, 1280])
  test(`${width}px: nhập hai tệp rồi thấy trang và truy vấn, không tràn ngang`, async ({ page, api }) => {
    let imported = false;
    api.post('/auth/refresh', ADMIN_LOGIN);
    api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
    api.get('/admin/search-stats', () => (imported ? FULL : EMPTY));
    api.post('/admin/search-stats/import', () => {
      imported = true;
      return { imported: [{ kind: 'PAGE', rows: 214, truncated: false }, { kind: 'QUERY', rows: 640, truncated: false }] };
    });
    await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await page.setViewportSize({ width, height: 812 });
    await page.goto('/admin/cam-nang');
    await page.getByRole('button', { name: 'Google', exact: true }).click({ timeout: 15_000 });

    const submit = page.getByRole('button', { name: 'Nhập', exact: true });
    await expect(submit).toBeDisabled();
    await page.getByLabel('Tệp Trang và tệp Truy vấn (CSV)').setInputFiles([
      { name: 'Trang.csv', mimeType: 'text/csv', buffer: Buffer.from('Trang hàng đầu,Lượt nhấp') },
      { name: 'Truy vấn.csv', mimeType: 'text/csv', buffer: Buffer.from('Truy vấn hàng đầu,Lượt nhấp') },
    ]);
    if (width === 375) expect((await submit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await submit.click();
    await expect(page.getByTestId('search-page').locator('li')).toHaveCount(20);
    await expect(page.getByTestId('search-query').locator('li')).toHaveCount(3);
    const sent = api.callsTo('POST', '/admin/search-stats/import')[0]!.body as { files: { name: string; text: string }[] };
    expect(sent.files.map((f) => f.text)).toEqual(['Trang hàng đầu,Lượt nhấp', 'Truy vấn hàng đầu,Lượt nhấp']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    if (process.env.SEARCH_STATS_SHOTS) await page.screenshot({ path: `${process.env.SEARCH_STATS_SHOTS}/google-${width}.png`, fullPage: true });
  });
