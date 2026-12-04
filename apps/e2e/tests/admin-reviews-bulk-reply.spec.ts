import type { Page } from '@playwright/test';
import { test, expect, reply, type MockApi } from './support/mock-api';

/**
 * W293 (việc 2 của W284 mục C): admin trả lời đánh giá HÀNG LOẠT qua giao diện thật (W225). Khác spec API của W220 (không đi qua UI): ở đây tab Đánh giá,
 * lọc "Chưa trả lời", chọn dòng, viết một câu, hộp xác nhận, kiểm thân POST `/reviews/shop-reply/bulk` và câu báo kết quả (đã trả lời + bỏ qua theo lý do).
 * Máy chủ giả: cờ hàng loạt báo qua `bulkReplyEnabled` (chỉ khi lọc `reply=none`), đánh giá đã trả lời rời danh sách. Mọi lệnh gọi /api/ đều giả.
 *
 * "Gỡ cả lượt" (W284 mục C nhắc): CHƯA có trong mã (W225 chỉ ghi `batchId` vào nhật ký, nút gỡ cả lượt là việc wave sau). Ca đó để `test.fixme`
 * kèm kỳ vọng; bỏ fixme khi nút có.
 */
const ADMIN_LOGIN = {
  accessToken: 'mock-admin-access-token',
  refreshToken: 'mock-admin-refresh-token',
  user: { id: 'admin-1', role: 'ADMIN', fullName: 'Test Admin', avatarUrl: null, pointsBalance: 0, walletBalance: 0, referralCode: 'ADMIN1' },
};

type Row = { id: string; who: string; reply: string | null };
const seed = (): Row[] => [
  { id: 'r1', who: 'Lan', reply: null },
  { id: 'r2', who: 'Minh', reply: null },
  { id: 'r3', who: 'Hoa', reply: null },
  { id: 'r4', who: 'Bình', reply: null },
];

function body(r: Row, order: number) {
  return {
    id: r.id, rating: 5, comment: `Nhận xét ${r.id}`, images: [], videoUrl: null, isVisible: true, isVerified: true, source: 'APP',
    createdAt: new Date(Date.UTC(2026, 11, 1) - order * 60_000).toISOString(),
    shopReplyText: r.reply, shopReplyAt: r.reply ? '2026-12-02T03:00:00.000Z' : null, removedImages: [],
    user: { id: `u-${r.id}`, fullName: r.who, phone: null },
    product: { id: 'p1', name: 'Nước rửa chén', slug: 'nuoc-rua-chen' },
  };
}

interface Opts {
  bulkFlag?: boolean;
  /** Dòng nào máy chủ bỏ qua và vì sao (đã có câu trả lời từ người khác giữa lúc admin chọn và bấm đăng). */
  skip?: Record<string, 'already' | 'unavailable' | 'error'>;
  /** Mã lỗi trả cho lệnh đăng hàng loạt (404 = cờ vừa bị tắt). */
  failStatus?: number;
}

function mockAdmin(api: MockApi, rows: Row[], opts: Opts = {}) {
  api.post('/auth/refresh', ADMIN_LOGIN);
  api.get('/cart', { items: [], couponCode: null, subtotal: 0, discount: 0, freeship: false, freeshipThreshold: 0, itemCount: 0 });
  api.get('/admin/customer-refunds', { data: [], meta: { page: 1, limit: 1, total: 0 } });
  api.get('/admin/config', []);
  api.get('/admin/ops/inbox', { generatedAt: '2026-12-02T03:00:00.000Z', items: [] });
  api.get('/admin/ops/health', { generatedAt: '2026-12-02T03:00:00.000Z', problems: [], cronJobs: [] });
  api.get('/admin/dashboard/today', { orders: { today: 5, yesterday: 3, week: 20 }, revenue: { today: 1500000, yesterday: 2000000, week: 9000000 }, newUsers: { today: 2, yesterday: 2, week: 11 } });
  api.get('/admin/analytics/retention-daily', []);
  api.get('/admin/reviews', ({ call }) => {
    const none = call.query.get('reply') === 'none';
    const list = rows.filter((r) => (none ? r.reply === null : true));
    return {
      data: list.map((r) => body(r, rows.indexOf(r))),
      meta: { page: 1, limit: 20, total: list.length },
      ...(none ? { bulkReplyEnabled: opts.bulkFlag !== false } : {}),
    };
  });
  api.post('/reviews/shop-reply/bulk', ({ call }) => {
    if (opts.failStatus) return reply(opts.failStatus, { message: 'Not Found' });
    const { ids, text } = call.body as { ids: string[]; text: string };
    const replied: string[] = [];
    const skipped: { id: string; reason: 'already' | 'unavailable' | 'error' }[] = [];
    for (const id of ids) {
      const row = rows.find((r) => r.id === id);
      const why = opts.skip?.[id];
      if (why) skipped.push({ id, reason: why });
      else if (!row) skipped.push({ id, reason: 'unavailable' });
      else {
        row.reply = text;
        replied.push(id);
      }
    }
    return { replied, skipped };
  });
}

const pick = (page: Page, who: string) => page.getByLabel(`Chọn đánh giá của ${who} để trả lời hàng loạt`);

async function openQueue(page: Page) {
  await page.goto('/admin?tab=reviews');
  await page.getByRole('button', { name: 'Chưa trả lời' }).click();
  await expect(page.getByText('Nhận xét r1', { exact: true })).toBeVisible();
}

/** Mở ô viết, gõ câu, bấm Đăng và xác nhận ở hộp hỏi lại. */
async function writeAndConfirm(page: Page, n: number, text: string) {
  const bar = page.getByTestId('review-bulk-reply');
  await bar.getByRole('button', { name: 'Trả lời đã chọn' }).click();
  await bar.getByLabel(`Câu trả lời chung cho ${n} đánh giá`).fill(text);
  await bar.getByRole('button', { name: 'Đăng', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: `Đăng cho ${n} đánh giá` }).click();
}

test.describe('Admin: trả lời đánh giá hàng loạt qua giao diện (W293)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('tubu_web_session', '1'));
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test('cờ tắt: lọc "Chưa trả lời" không có ô chọn và không có thanh hàng loạt', async ({ page, api }) => {
    mockAdmin(api, seed(), { bulkFlag: false });
    await openQueue(page);
    await expect(page.getByTestId('review-bulk-reply')).toHaveCount(0);
    await expect(pick(page, 'Lan')).toHaveCount(0);
  });

  test('cờ bật: chọn 2 dòng, viết một câu, "Xem lại" chưa gửi, xác nhận → POST đúng ids + chữ, báo "Đã trả lời 2", 2 dòng rời hàng chờ', async ({ page, api }) => {
    mockAdmin(api, seed());
    await openQueue(page);
    const bar = page.getByTestId('review-bulk-reply');
    await expect(bar).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Trả lời đã chọn' })).toBeDisabled();

    await pick(page, 'Lan').check();
    await pick(page, 'Hoa').check();
    await expect(bar.getByText('Đã chọn 2')).toBeVisible();
    await bar.getByRole('button', { name: 'Trả lời đã chọn' }).click();
    await bar.getByLabel('Câu trả lời chung cho 2 đánh giá').fill('Cảm ơn bạn đã ủng hộ Tubu Tree!');
    await bar.getByRole('button', { name: 'Đăng', exact: true }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('2 đánh giá');
    await dialog.getByRole('button', { name: 'Xem lại' }).click();
    expect(api.callsTo('POST', '/reviews/shop-reply/bulk')).toHaveLength(0);

    await bar.getByRole('button', { name: 'Đăng', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Đăng cho 2 đánh giá' }).click();

    await expect(page.getByText('Đã trả lời 2 đánh giá.')).toBeVisible();
    const calls = api.callsTo('POST', '/reviews/shop-reply/bulk');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ ids: ['r1', 'r3'], text: 'Cảm ơn bạn đã ủng hộ Tubu Tree!' });
    await expect(page.getByText('Nhận xét r1', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Nhận xét r3', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Nhận xét r2', { exact: true })).toBeVisible();
    await expect(page.getByText('Nhận xét r4', { exact: true })).toBeVisible();
  });

  test('"Chọn cả trang" chọn đủ dòng; máy chủ bỏ qua 1 dòng đã có câu trả lời: câu báo nêu số bỏ qua, không nói đã trả lời cả lượt', async ({ page, api }) => {
    mockAdmin(api, seed(), { skip: { r2: 'already' } });
    await openQueue(page);
    const bar = page.getByTestId('review-bulk-reply');
    await bar.getByLabel('Chọn cả trang (4)').check();
    await expect(bar.getByText('Đã chọn 4')).toBeVisible();
    await writeAndConfirm(page, 4, 'Tubu cảm ơn bạn.');
    await expect(page.getByText(/Đã trả lời 3 đánh giá\./)).toBeVisible();
    await expect(page.getByText(/Bỏ qua: 1 đã có câu trả lời/)).toBeVisible();
    expect((api.callsTo('POST', '/reviews/shop-reply/bulk')[0]!.body as { ids: string[] }).ids).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  test('cờ vừa bị tắt giữa chừng (máy chủ 404): báo cách bật cờ, không báo đã trả lời, dòng vẫn còn trong hàng chờ', async ({ page, api }) => {
    mockAdmin(api, seed(), { failStatus: 404 });
    await openQueue(page);
    await pick(page, 'Lan').check();
    await writeAndConfirm(page, 1, 'Cảm ơn bạn.');
    await expect(page.getByTestId('review-bulk-reply').getByRole('alert')).toContainText('Trả lời hàng loạt đang tắt');
    await expect(page.getByText('Đã trả lời 1 đánh giá.')).toHaveCount(0);
    await expect(page.getByText('Nhận xét r1', { exact: true })).toBeVisible();
  });

  test.fixme('"Gỡ cả lượt": sau một lượt hàng loạt, nút gỡ cả lượt xoá đủ câu của lượt đó và các dòng quay lại hàng chờ (chưa có nút, xem ghi chú đầu tệp)', async ({ page, api }) => {
    mockAdmin(api, seed());
    await openQueue(page);
    await pick(page, 'Lan').check();
    await writeAndConfirm(page, 1, 'Cảm ơn bạn.');
    await page.getByRole('button', { name: 'Gỡ cả lượt' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Gỡ cả lượt' }).click();
    await expect(page.getByText('Nhận xét r1', { exact: true })).toBeVisible();
  });
});
