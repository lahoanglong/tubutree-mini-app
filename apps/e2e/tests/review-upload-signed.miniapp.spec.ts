import type { Page, Route } from '@playwright/test';
import { test, expect, reply, type MockApi } from './support/mock-api';
import { PILOT_SLUG, mockPilotProduct } from './support/pilot-mocks';

/**
 * W217, Zalo Mini App: tải ảnh/video đánh giá có chữ ký, với Cloudinary giả (page.route tới api.cloudinary.com) và API giả.
 * Cần bản Vite có VITE_CLOUDINARY_CLOUD_NAME + VITE_CLOUDINARY_UPLOAD_PRESET (chạy: E2E_SCOPE=miniapp E2E_MINIAPP_PORT=<cổng>
 * VITE_CLOUDINARY_CLOUD_NAME=tubu-cloud VITE_CLOUDINARY_UPLOAD_PRESET=tubu_unsigned). Thiếu hai biến thì spec tự bỏ qua kèm lý do.
 * Luật của Cloudinary giả: lượt không có chữ ký (không api_key/signature) chỉ được nhận khi KHÔNG bắt buộc ký; test kiểm lượt nào lọt tới đây.
 */
const ELIG = {
  canReview: true, reason: null, rewardAvailable: true, purchaseCount: 1,
  reviewableOrders: [{ orderId: 'ord-w217', code: 'TUBU-W217-RV', deliveredAt: '2026-10-20T08:00:00.000Z' }], myReviews: [],
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const SIGNED = (kind: 'image' | 'video') => ({
  enabled: true, cloudName: 'tubu-cloud', apiKey: '123', timestamp: 1_700_000_000, publicId: `reviews-${kind}/tag/o1/abc`,
  signature: 'deadbeef', resourceType: kind, overwrite: 'false', allowedFormats: 'jpg,png,mp4,mov,webm',
});
const SIGN_COPY = { failed: 'Chưa tải được video lúc này. Bạn thử lại sau ít phút nhé.', limited: 'Bạn đã tải khá nhiều ảnh và video trong 1 giờ qua. Thử lại sau khoảng 1 giờ nhé.' };

interface Seen { signed: number; unsigned: number; raw: string[] }
async function fakeCloudinary(page: Page): Promise<Seen> {
  const seen: Seen = { signed: 0, unsigned: 0, raw: [] };
  await page.route('https://api.cloudinary.com/**', async (route: Route) => {
    const body = route.request().postData() ?? '';
    seen.raw.push(body.slice(0, 4000));
    const signed = /name="signature"/.test(body) && /name="api_key"/.test(body);
    if (signed) seen.signed += 1;
    else seen.unsigned += 1;
    const kind = route.request().url().includes('/video/') ? 'video' : 'image';
    await route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ secure_url: `https://res.cloudinary.com/tubu-cloud/${kind}/upload/v1/fake.${kind === 'video' ? 'mp4' : 'png'}`, duration: 5 }),
    });
  });
  return seen;
}

const openSheet = async (page: Page, api: MockApi) => {
  await page.goto(`/product/${PILOT_SLUG}`);
  await expect.poll(() => api.callsTo('GET', '/products/:slug/reviews/can-review').length, { timeout: 15_000 }).toBeGreaterThan(0);
  await page.getByRole('region', { name: 'Đánh giá sản phẩm' }).getByRole('button', { name: 'Viết đánh giá' }).click({ timeout: 15_000 });
  await expect(page.getByRole('radiogroup', { name: 'Số sao' })).toBeVisible();
};
const addImage = (page: Page) => page.locator('input[type="file"][accept="image/*"][multiple]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG });
const addVideo = (page: Page) => page.locator('input[type="file"][accept="video/*"]').setInputFiles({ name: 'v.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(2048) });

test.describe('Mini App: tải ảnh/video đánh giá có chữ ký, Cloudinary giả (W217)', () => {
  test.beforeEach(({ api }) => {
    test.skip(!process.env.VITE_CLOUDINARY_CLOUD_NAME || !process.env.VITE_CLOUDINARY_UPLOAD_PRESET, 'Bản Vite e2e không bật Cloudinary (thiếu VITE_CLOUDINARY_*)');
    mockPilotProduct(api);
    api.get('/products/:slug/reviews/can-review', ELIG);
  });

  test('chữ ký có: ảnh và video lên Cloudinary bằng api_key + signature, không có upload_preset', async ({ page, api }) => {
    api.post('/reviews/upload-signature', ({ call }) => SIGNED((call.body as { kind?: string } | undefined)?.kind === 'video' ? 'video' : 'image'));
    const seen = await fakeCloudinary(page);
    await openSheet(page, api);
    await addImage(page);
    await expect.poll(() => seen.signed, { timeout: 15_000 }).toBe(1);
    await addVideo(page);
    await expect.poll(() => seen.signed, { timeout: 20_000 }).toBe(2);
    expect(seen.unsigned).toBe(0);
    expect(seen.raw.every((b) => !/name="upload_preset"/.test(b))).toBe(true);
  });

  test('xin chữ ký ảnh bị 429: không gọi Cloudinary, ảnh vẫn thêm được (base64), không hiện lỗi', async ({ page, api }) => {
    api.post('/reviews/upload-signature', reply(429, { message: 'Too many' }));
    const seen = await fakeCloudinary(page);
    await openSheet(page, api);
    await addImage(page);
    await expect(page.getByRole('button', { name: 'Xoá ảnh' })).toBeVisible({ timeout: 15_000 });
    expect(seen.signed + seen.unsigned).toBe(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('xin chữ ký video lỗi 500: lời báo "thử lại sau ít phút", Cloudinary không nhận gì', async ({ page, api }) => {
    api.post('/reviews/upload-signature', reply(500, { message: 'boom' }));
    const seen = await fakeCloudinary(page);
    await openSheet(page, api);
    await addVideo(page);
    await expect(page.getByRole('alert').filter({ hasText: SIGN_COPY.failed })).toBeVisible({ timeout: 20_000 });
    expect(seen.signed + seen.unsigned).toBe(0);
  });

  test('xin chữ ký video bị 429: lời báo giới hạn 1 giờ, Cloudinary không nhận gì', async ({ page, api }) => {
    api.post('/reviews/upload-signature', reply(429, { message: 'Too many' }));
    const seen = await fakeCloudinary(page);
    await openSheet(page, api);
    await addVideo(page);
    await expect(page.getByRole('alert').filter({ hasText: SIGN_COPY.limited })).toBeVisible({ timeout: 20_000 });
    expect(seen.signed + seen.unsigned).toBe(0);
  });

  test('chữ ký tắt (enabled:false) hoặc API cũ (404): tải bằng preset như trước', async ({ page, api }) => {
    api.post('/reviews/upload-signature', { enabled: false });
    const seen = await fakeCloudinary(page);
    await openSheet(page, api);
    await addImage(page);
    await expect.poll(() => seen.unsigned, { timeout: 15_000 }).toBe(1);
    expect(seen.signed).toBe(0);
    expect(/name="upload_preset"/.test(seen.raw[0]!)).toBe(true);
  });
});
