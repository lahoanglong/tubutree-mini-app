import { test, expect, reply, type MockApi } from './support/mock-api';
import { firstProduct, type PdpProduct } from './support/pdp-product';
import { mockBuyer, seedSession } from './support/a11y-buyer';
import { probeLayout } from './support/layout-probe';

/**
 * W208, web khách: "Hữu ích" + trả lời của shop dưới đánh giá (cờ bật phía máy chủ = danh sách trả `helpfulEnabled`, `helpfulCount`, `shopReply`).
 * Next gọi API thật cho sản phẩm; danh sách đánh giá và hai đường Hữu ích đi qua API giả. Phần API thật + DB tạm ở review-feedback-api.spec.ts.
 */
const R_OTHER = { id: 'r1', rating: 5, comment: 'Dùng rất ổn, thơm nhẹ.', images: [], videoUrl: null, createdAt: '2026-09-01T00:00:00.000Z', author: 'Lan', avatar: null, verifiedPurchase: true, helpfulCount: 3 };
const R_REPLIED = {
  ...R_OTHER, id: 'r2', comment: 'Giao hơi chậm.', author: 'Minh', helpfulCount: 0,
  shopReply: { text: 'Cảm ơn bạn, shop đã nhắc đơn vị vận chuyển.\n<b>không phải HTML</b>', at: '2026-09-02T00:00:00.000Z', author: 'Tubu Tree' },
};

function mockPdp(api: MockApi, p: PdpProduct, flagOn = true): void {
  api.get('/flash-sales/active', []);
  api.get('/config/public', { freeshipThreshold: 350000, subscribeDiscountPct: 0.12 });
  api.get(`/products/${p.slug}`, { variations: p.variations });
  api.get(`/products/${p.slug}/related`, []);
  api.get(`/products/${p.slug}/bought-together`, []);
  api.get('/products/for-you', []);
  api.get('/products', { data: [], meta: { page: 1, limit: 12, total: 0 } });
  api.get('/me/wishlist/ids', []);
  const items = flagOn ? [R_OTHER, R_REPLIED] : [{ ...R_OTHER, helpfulCount: undefined }, { ...R_REPLIED, helpfulCount: undefined, shopReply: undefined }];
  api.get(`/products/${p.slug}/reviews`, { average: 5, count: 2, videoCount: 0, distribution: { '5': 2 }, items, nextCursor: null, ...(flagOn ? { helpfulEnabled: true } : {}) });
}

function mockLoggedIn(api: MockApi, slug: string): void {
  mockBuyer(api);
  api.get(`/products/${slug}/reviews/can-review`, { canReview: false, reason: 'NOT_PURCHASED', rewardAvailable: false, purchaseCount: 0, reviewableOrders: [], myReviews: [] });
  api.get('/affiliate/me', { isAffiliate: false, canRegister: false, canOpenStorefront: false, referralCode: 'AN123', walletBalance: 0 });
}

const section = (page: import('@playwright/test').Page) => page.locator('[data-section="pdp-reviews"]');
async function openReviews(page: import('@playwright/test').Page, api: MockApi, slug: string) {
  const before = api.callsTo('GET', `/products/${slug}/reviews`).length;
  await page.goto(`/san-pham/${slug}`);
  // Khối đánh giá bị dựng lại nhiều lần ở ~300ms đầu (HTML dựng sẵn, khung chờ của chunk lười, rồi khối thật); khung chờ không gọi API, nên lời gọi danh sách MỚI sau lần tải này là dấu khối thật đã gắn (đếm từ mốc trước goto vì spec mở lại trang nhiều lần).
  await expect.poll(() => api.callsTo('GET', `/products/${slug}/reviews`).length, { timeout: 30_000 }).toBeGreaterThan(before);
  await section(page).scrollIntoViewIfNeeded();
  await expect(section(page).getByText(R_OTHER.comment)).toBeVisible({ timeout: 30_000 });
}

test.describe('Web khách: Hữu ích + trả lời của shop (W208)', () => {
  test('cờ tắt: không có nút Hữu ích, không có khối phản hồi', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockPdp(api, p!, false);
    await openReviews(page, api, p!.slug);
    await expect(section(page).getByTestId('review-helpful')).toHaveCount(0);
    await expect(section(page).getByTestId('review-shop-reply')).toHaveCount(0);
  });

  test('đã đăng nhập: bấm Hữu ích tăng số, bấm lại thì bỏ; nút cao ≥ 44px, không tràn ngang ở 320–393px', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockLoggedIn(api, p!.slug);
    mockPdp(api, p!);
    api.get(`/products/${p!.slug}/reviews/helpful-mine`, { ids: [] });
    const calls: string[] = [];
    api.post('/reviews/r1/helpful', () => (calls.push('POST'), { helpful: true, count: 4 }));
    api.delete('/reviews/r1/helpful', () => (calls.push('DELETE'), { helpful: false, count: 3 }));
    await seedSession(page);
    for (const w of [320, 360, 375, 393]) {
      await page.setViewportSize({ width: w, height: 800 });
      await openReviews(page, api, p!.slug);
      const btn = section(page).getByTestId('review-helpful').first();
      await expect(btn).toHaveText('Hữu ích · 3');
      expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
      expect((await probeLayout(page, { scope: '[data-section="pdp-reviews"]' })).overflow).toEqual([]);
    }
    const btn = section(page).getByTestId('review-helpful').first();
    await btn.click();
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    await expect(btn).toHaveText('Hữu ích · 4');
    await btn.click();
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    await expect(btn).toHaveText('Hữu ích · 3');
    expect(calls).toEqual(['POST', 'DELETE']);
  });

  test('máy chủ báo đã bấm từ trước (helpful-mine): nút hiện đã bật', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockLoggedIn(api, p!.slug);
    mockPdp(api, p!);
    api.get(`/products/${p!.slug}/reviews/helpful-mine`, { ids: ['r1'] });
    await seedSession(page);
    await openReviews(page, api, p!.slug);
    await expect(section(page).getByTestId('review-helpful').first()).toHaveAttribute('aria-pressed', 'true');
  });

  test('lỗi 429 hoàn lại số cũ và báo "bấm nhanh quá"', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockLoggedIn(api, p!.slug);
    mockPdp(api, p!);
    api.get(`/products/${p!.slug}/reviews/helpful-mine`, { ids: [] });
    api.post('/reviews/r1/helpful', reply(429, { message: 'Too many' }));
    await seedSession(page);
    await openReviews(page, api, p!.slug);
    const btn = section(page).getByTestId('review-helpful').first();
    await btn.click();
    await expect(section(page).getByText('Bạn bấm nhanh quá, đợi một chút nhé.')).toBeVisible();
    await expect(btn).toHaveText('Hữu ích · 3');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
  });

  test('khách chưa đăng nhập bấm Hữu ích: sang trang đăng nhập, không gọi API bấm', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockPdp(api, p!);
    let posted = false;
    api.post('/reviews/r1/helpful', () => ((posted = true), { helpful: true, count: 4 }));
    await openReviews(page, api, p!.slug);
    await section(page).getByTestId('review-helpful').first().click();
    await expect(page).toHaveURL(/dang-nhap|login/, { timeout: 15_000 });
    expect(posted).toBe(false);
  });

  test('trả lời của shop: hiện tên "Tubu Tree", chữ thuần (không dựng HTML)', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockPdp(api, p!);
    await openReviews(page, api, p!.slug);
    const block = section(page).getByTestId('review-shop-reply');
    await expect(block).toHaveCount(1);
    await expect(block).toContainText('Tubu Tree');
    await expect(block).toContainText('<b>không phải HTML</b>');
    await expect(block.locator('b')).toHaveCount(0);
  });
});
