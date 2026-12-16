import type { Page, Route } from '@playwright/test';
import { expect, makeUser, mockSession, reply, test, type MockApi } from './support/mock-api';
import { firstProduct, type PdpProduct } from './support/pdp-product';
import { seedSession } from './support/a11y-buyer';

/**
 * W293 (việc 1 của W284 mục C): đánh giá CÓ VIDEO gửi đi trọn vòng ở web khách. W220 mới kiểm bước tải lên Cloudinary; ở đây video đã ký tải xong
 * rồi bấm "Gửi đánh giá" và kiểm thân POST: có `videoUrl` đúng địa chỉ Cloudinary giả trả về, đúng đơn, đúng số sao. Cloudinary giả bằng page.route,
 * API giả bằng mock-api. Cần bản build web có NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME + NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET (như spec W217), thiếu thì tự bỏ qua.
 */
const ORDER_ID = 'ord-w293';
const VIDEO_URL = 'https://res.cloudinary.com/tubu-cloud/video/upload/v1/w293-fake.mp4';
const ELIG = {
  canReview: true, reason: null, rewardAvailable: true, purchaseCount: 1,
  reviewableOrders: [{ orderId: ORDER_ID, code: 'TUBU-W293-RV', deliveredAt: '2026-10-20T08:00:00.000Z' }], myReviews: [],
};
const SIGNED = {
  enabled: true, cloudName: 'tubu-cloud', apiKey: '123', timestamp: 1_700_000_000, publicId: 'reviews-video/tag/o1/w293',
  signature: 'deadbeef', resourceType: 'video', overwrite: 'false', allowedFormats: 'mp4,mov,webm',
};
const SAVED = { id: 'rv-w293', updated: false, pointsEarned: 0 };

function mockPdp(api: MockApi, p: PdpProduct) {
  mockSession(api, makeUser({ id: 'u1', fullName: 'Nguyễn Văn An' }));
  api.get('/flash-sales/active', []);
  api.get('/config/public', { freeshipThreshold: 350000, subscribeDiscountPct: 0.12 });
  api.get(`/products/${p.slug}`, { variations: p.variations });
  api.get(`/products/${p.slug}/related`, []);
  api.get(`/products/${p.slug}/bought-together`, []);
  api.get('/products/for-you', []);
  api.get('/products', { data: [], meta: { page: 1, limit: 12, total: 0 } });
  api.get('/me/wishlist/ids', []);
  api.get(`/products/${p.slug}/reviews`, { average: 0, count: 0, videoCount: 0, distribution: {}, items: [], nextCursor: null });
  api.get(`/products/${p.slug}/reviews/can-review`, ELIG);
  api.allowUnmocked('GET /me/coupons', 'GET /affiliate/me', 'GET /cart', 'POST /events', 'POST /affiliate/touch');
}

async function fakeCloudinary(page: Page) {
  let uploads = 0;
  await page.route('https://api.cloudinary.com/**', async (route: Route) => {
    uploads += 1;
    await route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ secure_url: VIDEO_URL, duration: 5 }),
    });
  });
  return () => uploads;
}

async function openForm(page: Page, api: MockApi, slug: string) {
  await seedSession(page);
  await page.goto(`/san-pham/${slug}`);
  const section = page.locator('[data-section="pdp-reviews"]');
  // Khung chờ cùng data-section bị thay bằng khối thật khi chunk về; khung chờ không gọi API, nên lời gọi can-review là dấu khối thật đã gắn. Cuộn sau đó.
  await expect.poll(() => api.callsTo('GET', `/products/${slug}/reviews/can-review`).length, { timeout: 30_000 }).toBeGreaterThan(0);
  await section.scrollIntoViewIfNeeded();
  await section.getByRole('button', { name: 'Viết đánh giá' }).first().click();
  const form = page.getByRole('form', { name: 'Viết đánh giá' });
  await expect(form).toBeVisible();
  return form;
}

test.describe('Web khách: gửi đánh giá kèm video đã ký (W293)', () => {
  test('video tải xong rồi gửi: POST đánh giá mang đúng videoUrl, đơn và số sao; gửi đúng một lần', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockPdp(api, p!);
    api.post('/reviews/upload-signature', SIGNED);
    api.post(`/products/${p!.slug}/reviews`, SAVED);
    const uploads = await fakeCloudinary(page);
    const form = await openForm(page, api, p!.slug);
    const input = form.getByLabel('Chọn video đánh giá');
    test.skip((await input.count()) === 0, 'Bản build web không bật Cloudinary (thiếu NEXT_PUBLIC_CLOUDINARY_*)');

    await form.getByRole('radio', { name: '5 sao' }).click();
    await form.locator('textarea').fill('Dùng thấy êm, có quay video đây.');
    await input.setInputFiles({ name: 'v.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(2048) });
    await expect.poll(uploads, { timeout: 20_000 }).toBe(1);

    // Đang tải thì nút bị khoá; bấm thẳng và để Playwright chờ nút mở lại khi video xong.
    const posted = api.waitForCall('POST', `/products/${p!.slug}/reviews`);
    await form.getByRole('button', { name: 'Gửi đánh giá' }).click();
    const call = await posted;
    expect(call.body).toMatchObject({ rating: 5, videoUrl: VIDEO_URL, orderId: ORDER_ID });
    expect((call.body as { comment?: string }).comment).toContain('quay video');
    expect(api.callsTo('POST', `/products/${p!.slug}/reviews`)).toHaveLength(1);
    expect(uploads()).toBe(1);
  });

  test('gửi đánh giá lỗi 400 sau khi video đã lên: lời báo của máy chủ hiện, form giữ video để bấm gửi lại (không tải video lần hai)', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockPdp(api, p!);
    api.post('/reviews/upload-signature', SIGNED);
    const MSG = 'Đơn này chưa giao tới bạn hoặc không có sản phẩm này nên chưa đánh giá được.';
    let first = true;
    api.post(`/products/${p!.slug}/reviews`, () => {
      if (first) {
        first = false;
        return reply(400, { message: MSG });
      }
      return SAVED;
    });
    const uploads = await fakeCloudinary(page);
    const form = await openForm(page, api, p!.slug);
    const input = form.getByLabel('Chọn video đánh giá');
    test.skip((await input.count()) === 0, 'Bản build web không bật Cloudinary (thiếu NEXT_PUBLIC_CLOUDINARY_*)');

    await form.getByRole('radio', { name: '4 sao' }).click();
    await input.setInputFiles({ name: 'v.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(2048) });
    await expect.poll(uploads, { timeout: 20_000 }).toBe(1);
    await form.getByRole('button', { name: 'Gửi đánh giá' }).click();
    await expect(form.getByRole('alert').filter({ hasText: MSG })).toBeVisible({ timeout: 20_000 });

    await form.getByRole('button', { name: 'Gửi đánh giá' }).click();
    await expect.poll(() => api.callsTo('POST', `/products/${p!.slug}/reviews`).length, { timeout: 20_000 }).toBe(2);
    const bodies = api.callsTo('POST', `/products/${p!.slug}/reviews`).map((c) => c.body as { videoUrl?: string });
    expect(bodies.every((b) => b.videoUrl === VIDEO_URL)).toBe(true);
    expect(uploads()).toBe(1);
  });
});
