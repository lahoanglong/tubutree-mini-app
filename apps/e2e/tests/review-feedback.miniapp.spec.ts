import { test, expect, reply } from './support/mock-api';
import { PILOT_SLUG, mockPilotProduct } from './support/pilot-mocks';
import { probeLayout } from './support/layout-probe';

/**
 * W208, Zalo Mini App: "Hữu ích" + trả lời của shop dưới đánh giá. Toàn bộ API được mock. Cờ bật = danh sách trả `helpfulEnabled`, `helpfulCount`, `shopReply`.
 * Mini luôn có phiên (khách ẩn danh hoặc Zalo): bấm gửi lượt; 429 hoàn lại số cũ.
 */
const R_OTHER = { id: 'r1', rating: 5, comment: 'Dùng rất ổn, thơm nhẹ.', images: [], videoUrl: null, createdAt: '2026-09-01T00:00:00.000Z', author: 'Lan', verifiedPurchase: true, helpfulCount: 3 };
const R_REPLIED = {
  ...R_OTHER, id: 'r2', comment: 'Giao hơi chậm.', author: 'Minh', helpfulCount: 0,
  shopReply: { text: 'Cảm ơn bạn, shop đã nhắc đơn vị vận chuyển.\n<b>không phải HTML</b>', at: '2026-09-02T00:00:00.000Z', author: 'Tubu Tree' },
};
const list = (items: unknown[], on = true) => ({ average: 5, count: 2, videoCount: 0, distribution: { '5': 2 }, items, nextCursor: null, ...(on ? { helpfulEnabled: true } : {}) });

async function open(page: import('@playwright/test').Page) {
  await page.goto(`/product/${PILOT_SLUG}`);
  const reviews = page.getByRole('region', { name: 'Đánh giá sản phẩm' });
  await reviews.scrollIntoViewIfNeeded();
  await expect(reviews.getByText(R_OTHER.comment)).toBeVisible({ timeout: 15_000 });
  return reviews;
}

test.describe('Zalo Mini App: Hữu ích + trả lời của shop (W208)', () => {
  test.beforeEach(({ api }) => {
    mockPilotProduct(api);
  });

  test('cờ tắt: không có nút Hữu ích, không có khối phản hồi', async ({ page, api }) => {
    api.get('/products/:slug/reviews', list([{ ...R_OTHER, helpfulCount: undefined }, { ...R_REPLIED, helpfulCount: undefined, shopReply: undefined }], false));
    const reviews = await open(page);
    await expect(reviews.getByTestId('review-helpful')).toHaveCount(0);
    await expect(reviews.getByTestId('review-shop-reply')).toHaveCount(0);
  });

  test('bấm Hữu ích tăng số, bấm lại bỏ; không tràn ngang ở 320–393px', async ({ page, api }) => {
    api.get('/products/:slug/reviews', list([R_OTHER, R_REPLIED]));
    api.get('/products/:slug/reviews/helpful-mine', { ids: [] });
    const calls: string[] = [];
    api.post('/reviews/r1/helpful', () => (calls.push('POST'), { helpful: true, count: 4 }));
    api.delete('/reviews/r1/helpful', () => (calls.push('DELETE'), { helpful: false, count: 3 }));
    for (const w of [320, 360, 375, 393]) {
      await page.setViewportSize({ width: w, height: 800 });
      const reviews = await open(page);
      const btn = reviews.getByTestId('review-helpful').first();
      await expect(btn).toContainText('Hữu ích');
      expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
      expect((await probeLayout(page)).overflow).toEqual([]);
    }
    const btn = page.getByRole('region', { name: 'Đánh giá sản phẩm' }).getByTestId('review-helpful').first();
    await btn.click();
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    await expect(btn).toContainText('4');
    await btn.click();
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    await expect(btn).toContainText('3');
    expect(calls).toEqual(['POST', 'DELETE']);
  });

  test('lỗi 429 hoàn lại số cũ và báo "bấm nhanh quá"', async ({ page, api }) => {
    api.get('/products/:slug/reviews', list([R_OTHER, R_REPLIED]));
    api.get('/products/:slug/reviews/helpful-mine', { ids: [] });
    api.post('/reviews/r1/helpful', reply(429, { message: 'Too many' }));
    const reviews = await open(page);
    const btn = reviews.getByTestId('review-helpful').first();
    await btn.click();
    await expect(page.getByText('Bạn bấm nhanh quá, đợi một chút nhé.')).toBeVisible();
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    await expect(btn).toContainText('3');
  });

  test('trả lời của shop: tên "Tubu Tree", chữ thuần (không dựng HTML)', async ({ page, api }) => {
    api.get('/products/:slug/reviews', list([R_OTHER, R_REPLIED]));
    api.get('/products/:slug/reviews/helpful-mine', { ids: [] });
    const reviews = await open(page);
    const block = reviews.getByTestId('review-shop-reply');
    await expect(block).toHaveCount(1);
    await expect(block).toContainText('Tubu Tree');
    await expect(block).toContainText('<b>không phải HTML</b>');
    await expect(block.locator('b')).toHaveCount(0);
  });
});
