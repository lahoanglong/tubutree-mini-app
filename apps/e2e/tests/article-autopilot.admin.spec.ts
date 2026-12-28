import { test, expect, type MockApi } from './support/mock-api';

/**
 * Bài máy soạn chờ duyệt ở /admin/cam-nang (tab Lịch đăng) và nút Gợi ý tiêu đề (tab Sức khoẻ). API giả hoàn toàn: chạy bằng E2E_SCOPE=web-admin.
 * AUTOPILOT_SHOTS=<thư mục> thì chụp ảnh lúc cờ tắt và cờ bật ở 390px và 1440px.
 */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};
const SLOTS = ['2030-01-01T01:00:00.000Z', '2030-01-04T01:00:00.000Z'];
const item = (id: string, title: string, description: string, products: string[], slot: string, over: Record<string, unknown> = {}) => ({
  id,
  title,
  description,
  coverImage: null,
  updatedAt: '2026-12-29T00:00:00.000Z',
  products,
  blocks: [],
  warnings: [],
  warnAck: [],
  slot,
  ...over,
});
const VIEW = {
  enabled: true,
  budgetUsd: 5,
  spentUsd: 0.12,
  perWeek: 2,
  notice: null,
  items: [
    item('b1', 'Làm sạch bếp nhiều dầu mỡ: bắt đầu từ đâu', 'Cách làm sạch bếp nhiều dầu mỡ theo từng bước dễ làm: thấm dầu, lau khăn ẩm, lau lại cho khô và giữ mặt bếp gọn sau mỗi bữa nấu.', ['Nước lau đa năng Fuwa3e 500ml'], SLOTS[0]!, {
      warnings: ['Có chữ "an toàn".'],
      warnAck: ['an toàn'],
    }),
    item('b2', 'Rửa rau củ trước khi nấu: làm theo thứ tự nào', 'Rửa rau củ theo thứ tự dễ nhớ: nhặt bỏ phần hỏng, rửa dưới vòi, ngâm rồi rửa lại, để ráo trước khi cất tủ lạnh hoặc nấu.', ['Nước rửa rau củ Fuwa3e 500ml'], SLOTS[1]!),
  ],
};
const HEALTH = {
  google: true,
  titleHelp: true,
  thresholds: { minImpressions: 100, lowCtrPct: 1, minViews: 50, nearZeroImpressions: 10 },
  items: [
    {
      id: 'a2', slug: 'nam-moc', title: 'Nấm mốc trong nhà', ageDays: 40, unchangedDays: 40, milestone: 28, windowDays: 28, views: 7, productTaps: 0, addToCarts: 0, orders: 0, revenue: 0,
      google: { impressions: 40, clicks: 1 }, verdict: 'REFRESH', reasons: [{ code: 'LOW_VIEWS', text: '28 ngày qua chỉ có 7 lượt xem. Nên đổi tiêu đề.' }], mergeInto: null,
    },
  ],
};

async function open(page: import('@playwright/test').Page, api: MockApi, tab: string) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/articles', []);
  await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
  await page.goto('/admin/cam-nang');
  await page.getByRole('button', { name: tab, exact: true }).click({ timeout: 15_000 });
}
const overflow = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('390px: đọc giờ lên và điều cần xem rồi Duyệt, bài vào lịch đúng giờ gợi ý', async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let sent: unknown = null;
  api.get('/admin/article-autopilot', VIEW);
  await page.route('**/admin/articles/b1/publish', async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ json: { id: 'b1' } });
  });
  await open(page, api, 'Lịch đăng');
  const block = page.getByRole('region', { name: 'Bài máy soạn chờ duyệt' });
  await expect(block.getByRole('listitem')).toHaveCount(2);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  const approve = block.getByRole('button', { name: /^Duyệt bài Làm sạch bếp/ });
  expect((await approve.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await approve.click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('08:00 T3 01/01');
  await expect(dialog).toContainText('Có chữ "an toàn".');
  expect(sent).toBeNull();
  await dialog.getByRole('button', { name: 'Duyệt', exact: true }).click();
  await expect.poll(() => sent).toMatchObject({ warnAck: ['an toàn'], expectedUpdatedAt: '2026-12-29T00:00:00.000Z', scheduledAt: SLOTS[0] });
});

const SHOTS = process.env.AUTOPILOT_SHOTS;
for (const width of SHOTS ? [390, 1440] : [])
  for (const on of [false, true])
    test(`chụp ${on ? 'sau' : 'truoc'} ${width}px`, async ({ page, api }) => {
      await page.setViewportSize({ width, height: 900 });
      if (on) api.get('/admin/article-autopilot', VIEW);
      api.get('/admin/article-health', on ? HEALTH : { ...HEALTH, titleHelp: false, items: HEALTH.items.map((r) => ({ ...r, verdict: 'NOT_ENOUGH_DATA', reasons: [{ code: 'LOW_TRAFFIC', text: 'Mới có 7 lượt xem, Google hiện 40 lần. Chưa đủ để kết luận.' }] })) });
      api.post('/admin/article-autopilot/a2/titles', { titles: ['Nhà hay bị mốc: lau và giữ khô thế nào', 'Tường bị mốc, xử lý từ đâu trước?', 'Lau nấm mốc trong nhà theo từng bước'], updatedAt: 'x' });
      const name = `${on ? 'sau' : 'truoc'}-${width}`;
      await open(page, api, 'Lịch đăng');
      await expect(page.locator('[data-day]').first()).toBeVisible();
      if (on) await expect(page.getByRole('region', { name: 'Bài máy soạn chờ duyệt' })).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/${name}-lich-dang.png` });
      if (on) {
        await page.getByRole('button', { name: /^Duyệt bài Làm sạch bếp/ }).click();
        await expect(page.getByRole('alertdialog')).toBeVisible();
        await page.screenshot({ path: `${SHOTS}/${name}-hoi-duyet.png` });
        await page.keyboard.press('Escape');
      }
      await page.getByRole('button', { name: 'Sức khoẻ', exact: true }).click();
      await expect(page.getByTestId('article-health-list')).toBeVisible();
      if (on) {
        await page.getByRole('button', { name: /^Gợi ý tiêu đề cho/ }).click();
        await expect(page.getByRole('button', { name: /^Dùng tiêu đề/ })).toHaveCount(3);
      }
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `${SHOTS}/${name}-suc-khoe.png` });
    });
