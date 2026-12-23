import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { b2bInquiriesOf, readB2bGiftingConfig, setB2bGiftingFlag } from './support/b2b-gifting-db';

/**
 * Quà tặng doanh nghiệp trên API thật + Postgres tạm. Spec bật cờ `b2b.gifting_enabled` giữa lượt (đường đi của chủ khi bật ở Quản trị), nên chỉ chạy riêng:
 *   E2E_B2B_ON=1 apps/e2e/scripts/web-gate.sh tests/corporate-gifts-real-api.web.spec.ts --project="Web Customer"
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const PATH = '/qua-tang-doanh-nghiep';
const SHOTS = process.env.B2B_SHOT_DIR;
// Hai lớp nhớ nối nhau: cấu hình ở API 60 giây, trang ISR 60 giây rồi mới dựng lại ở lượt kế.
const FLAG_LAG_MS = 200_000;

const inquiry = (over: Record<string, unknown> = {}) => ({ companyName: 'Công ty Lá Xanh', phone: '0901234567', quantity: 100, source: 'web', clientKey: randomUUID(), website: '', fillMs: 9000, ...over });

test.describe.configure({ mode: 'serial', retries: 0 });

test('cờ tắt (mặc định sau migrate + seed): không có trang, sitemap, cấu hình công khai hay API', async ({ request, page }) => {
  expect(await readB2bGiftingConfig()).toMatchObject({ 'b2b.gifting_enabled': false });
  const res = await page.goto(PATH);
  expect(res?.status()).toBe(404);
  expect(await page.content()).not.toMatch(/quà tặng doanh nghiệp|chiết khấu/i);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/web-1280-co-tat.png` });
  expect(await (await request.get('/sitemap.xml')).text()).not.toContain(PATH);
  expect(await (await request.get(`${API}/config/public`)).json()).not.toHaveProperty('b2bGifting');
  for (const data of [{}, inquiry()]) expect((await request.post(`${API}/b2b-gifting/inquiries`, { data })).status()).toBe(404);
  expect((await request.get(`${API}/admin/b2b-inquiries`)).status()).toBe(401);
  expect(await b2bInquiriesOf('0901234567')).toEqual([]);
});

test('bật cờ: trang tự mở, bảng 5/8/12/15%, gửi thật ghi đúng một dòng', async ({ request, page }) => {
  test.setTimeout(FLAG_LAG_MS + 120_000);
  await setB2bGiftingFlag(true);
  await expect.poll(async () => (await request.get(PATH)).status(), { timeout: FLAG_LAG_MS, intervals: [5_000] }).toBe(200);

  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
    await page.goto(PATH);
    await expect(page.getByTestId('b2b-tiers')).toContainText('Từ 300 phần');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `tràn ngang ở ${width}px`).toBeLessThanOrEqual(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/web-${width}.png`, fullPage: true });
  }

  await page.setViewportSize({ width: 375, height: 812 });
  const qty = page.getByLabel('Số phần quà');
  for (const [n, pct] of [[20, 5], [49, 5], [50, 8], [99, 8], [100, 12], [299, 12], [300, 15]] as const) {
    await qty.fill(String(n));
    await expect(page.getByText(`${n} phần được giảm ${pct}%`)).toBeVisible();
    await expect(page.locator('[data-ds="b2b-tier-active"]')).toContainText(`Giảm ${pct}%`);
  }
  await qty.fill('19');
  await expect(page.locator('[data-ds="b2b-tier-active"]')).toHaveCount(0);
  await page.getByTestId('b2b-submit').click();
  await expect(page.getByText('Nhập tên công ty')).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/web-375-loi-o.png`, fullPage: true });

  await qty.fill('99');
  await page.getByLabel('Tên công ty').fill('Công ty Lá Xanh');
  await page.getByLabel('Số điện thoại').fill('0912 345 678');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/web-375-dien-du.png`, fullPage: true });
  await page.getByTestId('b2b-submit').dblclick();
  await expect(page.getByTestId('b2b-done')).toContainText('giảm 8%');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/web-375-da-gui.png` });
  expect(await b2bInquiriesOf('0912345678')).toEqual([{ companyName: 'Công ty Lá Xanh', quantity: 99, discountPct: 8, source: 'web', status: 'NEW' }]);
});

test('gửi lại cùng khoá trả đúng yêu cầu cũ; gửi song song cùng SĐT không vượt 3 yêu cầu một ngày', async ({ request }) => {
  const post = (data: unknown) => request.post(`${API}/b2b-gifting/inquiries`, { data });
  const phone = '0934567890';
  const body = inquiry({ phone });
  const first = await (await post(body)).json();
  expect(await (await post(body)).json()).toEqual(first);
  // Trần 5 lần/phút theo IP: hai lần trên cộng ba lần dưới là vừa đủ.
  const rest = await Promise.all([0, 1, 2].map(() => post(inquiry({ phone }))));
  expect(rest.map((r) => r.status()).sort()).toEqual([200, 200, 429]);
  expect(await b2bInquiriesOf(phone)).toHaveLength(3);
});
