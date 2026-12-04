import { createHmac } from 'crypto';
import { test, expect } from '@playwright/test';
import { W208_ADMIN_ID, W208_REVIEW_ID, w208ProductSlug } from './support/w208-flags-db';

/**
 * W208, API thật + Postgres tạm (web-gate.sh với E2E_W208_FLAGS_ON=1, migration W208 đã `migrate deploy`): "Hữu ích" và trả lời của shop.
 * Khách e2e (CUSTOMER) bấm đánh giá của khách khác; khách ẩn danh (`guest_`) bị 403; quản trị trả lời; danh sách công khai thấy cả hai.
 * Chạy ở project web (project API không có trong E2E_SCOPE=web) nên gọi API bằng địa chỉ tuyệt đối.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api/`;
const b64 = (v: Buffer | string) => Buffer.from(v).toString('base64url');
function jwt(sub: string, role: string): string {
  const secret = process.env.JWT_ACCESS_SECRET ?? '';
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ sub, role, iat: now, exp: now + 3600 }));
  return `${head}.${body}.${b64(createHmac('sha256', secret).update(`${head}.${body}`).digest())}`;
}

test.describe.configure({ mode: 'serial' });
test.describe('API E2E - Hữu ích + trả lời của shop (W208)', () => {
  let slug: string | null = null;
  const user = process.env.E2E_API_TOKEN ?? '';
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
  const find = async (request: import('@playwright/test').APIRequestContext) => {
    const res = await request.get(`${API}products/${slug}/reviews`);
    expect(res.status()).toBe(200);
    const body = await res.json();
    return { body, item: (body.items as any[]).find((r) => r.id === W208_REVIEW_ID) };
  };

  test.beforeAll(async () => {
    slug = await w208ProductSlug();
  });
  test.beforeEach(() => {
    test.skip(!user || !slug, 'Cần E2E_API_TOKEN và đánh giá gieo bởi E2E_W208_FLAGS_ON=1 (web-gate.sh)');
  });

  test('cờ bật: danh sách có helpfulEnabled và helpfulCount = 0', async ({ request }) => {
    const { body, item } = await find(request);
    expect(body.helpfulEnabled).toBe(true);
    expect(item.helpfulCount).toBe(0);
    expect(item.shopReply).toBeUndefined();
  });

  test('chưa đăng nhập: bấm Hữu ích bị 401', async ({ request }) => {
    expect((await request.post(`${API}reviews/${W208_REVIEW_ID}/helpful`)).status()).toBe(401);
  });

  test('khách ẩn danh (guest_) bị 403, không ghi lượt', async ({ request }) => {
    const res = await request.post(`${API}reviews/${W208_REVIEW_ID}/helpful`, { headers: auth(jwt('guest_e2e-w208', 'CUSTOMER')) });
    expect([401, 403]).toContain(res.status());
    expect((await find(request)).item.helpfulCount).toBe(0);
  });

  test('khách thật bấm: +1, bấm lại không cộng đôi, helpful-mine báo đã bấm, bỏ thì về 0', async ({ request }) => {
    const on1 = await request.post(`${API}reviews/${W208_REVIEW_ID}/helpful`, { headers: auth(user) });
    expect(on1.status()).toBeLessThan(300);
    expect(await on1.json()).toMatchObject({ helpful: true, count: 1 });
    const on2 = await request.post(`${API}reviews/${W208_REVIEW_ID}/helpful`, { headers: auth(user) });
    expect(await on2.json()).toMatchObject({ helpful: true, count: 1 });
    expect((await find(request)).item.helpfulCount).toBe(1);
    const mine = await request.get(`${API}products/${slug}/reviews/helpful-mine?ids=${W208_REVIEW_ID}`, { headers: auth(user) });
    expect((await mine.json()).ids).toEqual([W208_REVIEW_ID]);
    const off = await request.delete(`${API}reviews/${W208_REVIEW_ID}/helpful`, { headers: auth(user) });
    expect(await off.json()).toMatchObject({ helpful: false, count: 0 });
    expect((await find(request)).item.helpfulCount).toBe(0);
  });

  test('xếp "Hữu ích nhất" đưa đánh giá có lượt bấm lên đầu', async ({ request }) => {
    await request.post(`${API}reviews/${W208_REVIEW_ID}/helpful`, { headers: auth(user) });
    const res = await request.get(`${API}products/${slug}/reviews?sort=helpful`);
    expect(res.status()).toBe(200);
    expect((await res.json()).items[0].id).toBe(W208_REVIEW_ID);
    await request.delete(`${API}reviews/${W208_REVIEW_ID}/helpful`, { headers: auth(user) });
  });

  test('trả lời của shop: khách thường 403; quản trị đặt, danh sách hiện "Tubu Tree"; quá dài 400; xoá thì mất', async ({ request }) => {
    const admin = jwt(W208_ADMIN_ID, 'ADMIN');
    expect((await request.put(`${API}reviews/${W208_REVIEW_ID}/shop-reply`, { headers: auth(user), data: { text: 'x' } })).status()).toBe(403);
    expect((await request.put(`${API}reviews/${W208_REVIEW_ID}/shop-reply`, { headers: auth(admin), data: { text: 'a'.repeat(1001) } })).status()).toBe(400);
    const put = await request.put(`${API}reviews/${W208_REVIEW_ID}/shop-reply`, { headers: auth(admin), data: { text: 'Cảm ơn bạn đã ủng hộ Tubu.' } });
    expect(put.status()).toBeLessThan(300);
    expect(await put.json()).toMatchObject({ text: 'Cảm ơn bạn đã ủng hộ Tubu.', author: 'Tubu Tree' });
    expect((await find(request)).item.shopReply).toMatchObject({ text: 'Cảm ơn bạn đã ủng hộ Tubu.', author: 'Tubu Tree' });
    const del = await request.delete(`${API}reviews/${W208_REVIEW_ID}/shop-reply`, { headers: auth(admin) });
    expect(await del.json()).toMatchObject({ removed: true });
    expect((await find(request)).item.shopReply).toBeUndefined();
  });
});
