import { test, expect, makeUser, mockSession, publicConfig } from './support/mock-api';

const TIERS = [
  { minQty: 20, discountPct: 5 },
  { minQty: 50, discountPct: 8 },
  { minQty: 100, discountPct: 12 },
  { minQty: 300, discountPct: 15 },
];
const SHOTS = process.env.B2B_SHOT_DIR;

test.use({ viewport: { width: 375, height: 812 } });

test.beforeEach(({ api }) => {
  mockSession(api, makeUser({ id: 'user-b2b' }));
});

test('cờ tắt: mở thẳng /corporate-gifts ra màn không tìm thấy trang, không lộ tên', async ({ page, api }) => {
  api.get('/config/public', publicConfig());
  await page.goto('/corporate-gifts');
  await expect(page.getByText('Trang này lạc vào vườn rồi')).toBeVisible();
  await expect(page.getByText(/doanh nghiệp/i)).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/mini-375-co-tat.png` });
});

test('cờ bật: gõ số phần quà thấy đúng mức, gửi xong thấy biên nhận', async ({ page, api }) => {
  api.get('/config/public', publicConfig({ b2bGifting: { tiers: TIERS } } as never));
  api.post('/b2b-gifting/inquiries', { id: 'inq1', discountPct: 8 });
  api.get('/bundles/gift-landing', { combos: [], freeshipThreshold: null, giftTrialMinOrder: null });
  await page.goto('/corporate-gifts');
  await expect(page.getByTestId('b2b-tiers')).toContainText('Từ 300 phần');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/mini-375.png` });
  await page.getByLabel('Số phần quà').fill('99');
  await expect(page.getByTestId('b2b-qty-hint')).toHaveText('99 phần được giảm 8%');
  await page.getByLabel('Tên công ty').fill('Công ty Lá Xanh');
  await page.getByLabel('Số điện thoại').fill('0912345678');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/mini-375-dien-du.png` });
  await page.getByTestId('b2b-submit').click();
  await expect(page.getByTestId('b2b-done')).toContainText('giảm 8%');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/mini-375-da-gui.png` });
  expect(api.callsTo('POST', '/b2b-gifting/inquiries')).toHaveLength(1);
});
