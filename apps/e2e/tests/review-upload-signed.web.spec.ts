import type { Page, Route } from '@playwright/test';
import { expect, makeUser, mockSession, reply, test, type MockApi } from './support/mock-api';
import { firstProduct, type PdpProduct } from './support/pdp-product';
import { seedSession } from './support/a11y-buyer';

/**
 * W217, web khách: video đánh giá có chữ ký, Cloudinary giả (page.route tới api.cloudinary.com) và API giả. Ảnh đánh giá ở web chỉ dùng base64 nên không đi qua signer.
 * Cần bản build web có NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME + NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET (web-gate.sh kế thừa biến môi trường lúc `next build`);
 * thiếu thì ô chọn video bị ẩn và spec tự bỏ qua kèm lý do.
 */
const ELIG = {
  canReview: true, reason: null, rewardAvailable: true, purchaseCount: 1,
  reviewableOrders: [{ orderId: 'ord-w217', code: 'TUBU-W217-RV', deliveredAt: '2026-10-20T08:00:00.000Z' }], myReviews: [],
};
const SIGNED = {
  enabled: true, cloudName: 'tubu-cloud', apiKey: '123', timestamp: 1_700_000_000, publicId: 'reviews-video/tag/o1/abc',
  signature: 'deadbeef', resourceType: 'video', overwrite: 'false', allowedFormats: 'mp4,mov,webm',
};
const COPY = { failed: 'Chưa tải được video lúc này. Bạn thử lại sau ít phút nhé.', limited: 'Bạn đã tải khá nhiều ảnh và video trong 1 giờ qua. Thử lại sau khoảng 1 giờ nhé.' };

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

interface Seen { signed: number; unsigned: number; raw: string[] }
async function fakeCloudinary(page: Page): Promise<Seen> {
  const seen: Seen = { signed: 0, unsigned: 0, raw: [] };
  await page.route('https://api.cloudinary.com/**', async (route: Route) => {
    const body = route.request().postData() ?? '';
    seen.raw.push(body.slice(0, 4000));
    if (/name="signature"/.test(body) && /name="api_key"/.test(body)) seen.signed += 1;
    else seen.unsigned += 1;
    await route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ secure_url: 'https://res.cloudinary.com/tubu-cloud/video/upload/v1/fake.mp4', duration: 5 }),
    });
  });
  return seen;
}

async function openAndPickVideo(page: Page, api: MockApi, slug: string) {
  await seedSession(page);
  await page.goto(`/san-pham/${slug}`);
  const section = page.locator('[data-section="pdp-reviews"]');
  // Khung chờ cùng data-section bị thay bằng khối thật khi chunk về; khung chờ không gọi API, nên lời gọi can-review là dấu khối thật đã gắn. Cuộn sau đó.
  await expect.poll(() => api.callsTo('GET', `/products/${slug}/reviews/can-review`).length, { timeout: 30_000 }).toBeGreaterThan(0);
  await section.scrollIntoViewIfNeeded();
  await section.getByRole('button', { name: 'Viết đánh giá' }).first().click();
  const form = page.getByRole('form', { name: 'Viết đánh giá' });
  await expect(form).toBeVisible();
  const input = form.getByLabel('Chọn video đánh giá');
  test.skip((await input.count()) === 0, 'Bản build web không bật Cloudinary (thiếu NEXT_PUBLIC_CLOUDINARY_*)');
  await input.setInputFiles({ name: 'v.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(2048) });
  return form;
}

test.describe('Web khách: video đánh giá có chữ ký, Cloudinary giả (W217)', () => {
  test('chữ ký có: video lên Cloudinary bằng api_key + signature, không có upload_preset', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockPdp(api, p!);
    api.post('/reviews/upload-signature', SIGNED);
    const seen = await fakeCloudinary(page);
    await openAndPickVideo(page, api, p!.slug);
    await expect.poll(() => seen.signed, { timeout: 20_000 }).toBe(1);
    expect(seen.unsigned).toBe(0);
    expect(/name="upload_preset"/.test(seen.raw[0]!)).toBe(false);
    expect(/name="public_id"/.test(seen.raw[0]!)).toBe(true);
  });

  for (const [status, copy, label] of [[500, COPY.failed, 'lỗi 500'], [429, COPY.limited, 'bị 429']] as const) {
    test(`xin chữ ký ${label}: lời báo đúng, Cloudinary không nhận gì`, async ({ page, api, request }) => {
      const p = await firstProduct(request);
      test.skip(!p, 'DB e2e chưa có sản phẩm nào');
      mockPdp(api, p!);
      api.post('/reviews/upload-signature', reply(status, { message: 'x' }));
      const seen = await fakeCloudinary(page);
      const form = await openAndPickVideo(page, api, p!.slug);
      await expect(form.getByRole('alert').filter({ hasText: copy })).toBeVisible({ timeout: 20_000 });
      expect(seen.signed + seen.unsigned).toBe(0);
    });
  }

  test('chữ ký tắt (enabled:false): tải bằng preset như trước', async ({ page, api, request }) => {
    const p = await firstProduct(request);
    test.skip(!p, 'DB e2e chưa có sản phẩm nào');
    mockPdp(api, p!);
    api.post('/reviews/upload-signature', { enabled: false });
    const seen = await fakeCloudinary(page);
    await openAndPickVideo(page, api, p!.slug);
    await expect.poll(() => seen.unsigned, { timeout: 20_000 }).toBe(1);
    expect(seen.signed).toBe(0);
    expect(/name="upload_preset"/.test(seen.raw[0]!)).toBe(true);
  });
});
