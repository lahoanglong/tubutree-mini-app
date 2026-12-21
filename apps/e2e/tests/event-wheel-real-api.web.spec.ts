import { test, expect, type APIRequestContext } from '@playwright/test';
import { readDb, seedWheelWorld, setPrizeWeights, WHEEL_HELLO_MISSION, WHEEL_HELLO_URL, WHEEL_PRICE, WHEEL_SLUG, WHEEL_USERS, wheelToken } from './support/wheel-db';

/**
 * Vòng quay Giáng Sinh + Quà 0đ + Freeship 199k, API thật + Postgres tạm (web-gate.sh với E2E_WHEEL_ON=1).
 * Một khách đi hết đường: vào trang nhận 3 lượt chào mừng, làm nhiệm vụ follow qua link hello.tubutree.com (+1 lượt), quay 3 lượt,
 * chỉ trúng quà vật lý MỘT lần (lượt sau rơi sang Điểm Xanh), bỏ quà vào giỏ, rồi đặt đơn: phí giao 19.000đ khi hàng trả tiền dưới 199.000đ,
 * 0đ khi từ 199.000đ. Khách chưa xác minh SĐT không bao giờ trúng quà vật lý.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const EVENT = `/event-wheel/events/${WHEEL_SLUG}`;
const FLAT_FEE = 19_000;
const ready = process.env.E2E_WHEEL_ON === '1' && !!process.env.JWT_ACCESS_SECRET;

type Reply = { status: number; body: any };
const asUser = (request: APIRequestContext, userId: string) => {
  const headers = { Authorization: `Bearer ${wheelToken(userId)}` };
  return async (method: 'GET' | 'POST' | 'DELETE', p: string, data?: unknown): Promise<Reply> => {
    const res = await request.fetch(`${API}${p}`, { method, headers, data });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* phản hồi không phải JSON */
    }
    return { status: res.status(), body };
  };
};
const ok = (r: Reply) => r.status >= 200 && r.status < 300;
const mission = (state: any, code: string) => state.me.groups.flatMap((g: any) => g.items).find((m: any) => m.code === code);
let keySeq = 0;
const spinKey = (tag: string) => `e2e-${tag}-${Date.now()}-${keySeq++}`;

test.describe.configure({ mode: 'serial', retries: 0 });
test.describe('API E2E - Vòng quay Giáng Sinh, quà 0đ, freeship 199k', () => {
  test.beforeAll(async () => {
    test.skip(!ready, 'Cần E2E_WHEEL_ON=1 (web-gate.sh bật cờ event_wheel.enabled trong DB tạm)');
    expect(await seedWheelWorld(), 'seedWheelWorld chỉ ghi được vào DB tạm').toBe(true);
  });

  test('cờ bật: lối vào /active trỏ đúng sự kiện đang mở', async ({ request }) => {
    const res = await request.get(`${API}/event-wheel/active`);
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ slug: WHEEL_SLUG });
  });

  test('đăng nhập có SĐT: nhận 3 lượt chào mừng một lần, vào lại không cộng thêm', async ({ request }) => {
    const me = asUser(request, WHEEL_USERS.verified);
    const first = await me('POST', `${EVENT}/enter`);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.welcome).toBe(3);
    expect(first.body.me.tickets).toBe(3);
    const again = await me('POST', `${EVENT}/enter`);
    expect(again.body.welcome).toBe(0);
    expect(again.body.me.tickets).toBe(3);
  });

  test('nhiệm vụ hello.tubutree.com: nhận sớm bị chặn, mở link rồi chờ đủ mới cộng 1 lượt', async ({ request }) => {
    const me = asUser(request, WHEEL_USERS.verified);
    const code = encodeURIComponent(WHEEL_HELLO_MISSION);
    const state = await me('GET', EVENT);
    const m = mission(state.body, WHEEL_HELLO_MISSION);
    expect(m.url).toBe(WHEEL_HELLO_URL);
    expect(new URL(m.url).hostname).toBe('hello.tubutree.com');
    expect(m.waitMs).toBeNull();

    expect((await me('POST', `/event-wheel/missions/${code}/claim`, { slug: WHEEL_SLUG })).status, 'chưa mở link mà nhận').toBe(400);

    const started = await me('POST', `/event-wheel/missions/${code}/start`, { slug: WHEEL_SLUG });
    expect(started.status).toBe(200);
    const waitMs = mission(started.body, WHEEL_HELLO_MISSION).waitMs as number;
    expect(waitMs).toBeGreaterThan(0);
    expect((await me('POST', `/event-wheel/missions/${code}/claim`, { slug: WHEEL_SLUG })).status, 'nhận trước khi chờ đủ').toBe(400);

    await new Promise((r) => setTimeout(r, waitMs + 400));
    const claimed = await me('POST', `/event-wheel/missions/${code}/claim`, { slug: WHEEL_SLUG });
    expect(claimed.status, JSON.stringify(claimed.body)).toBe(200);
    expect(claimed.body.me.tickets).toBe(4);
    const twice = await me('POST', `/event-wheel/missions/${code}/claim`, { slug: WHEEL_SLUG });
    expect(twice.body.me.tickets, 'nhận lần hai không cộng').toBe(4);
  });

  test('3 lượt quay: chỉ lượt đầu trúng quà vật lý, hai lượt sau rơi sang Điểm Xanh (1 quà mỗi SĐT)', async ({ request }) => {
    const me = asUser(request, WHEEL_USERS.verified);
    await setPrizeWeights({ gift: 1, points: 0 });
    const key = spinKey('gift');
    const first = await me('POST', `${EVENT}/spin`, { key });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.result.type).toBe('PHYSICAL_GIFT');
    expect(first.body.state.me.tickets).toBe(3);
    const gift = first.body.state.me.gifts.find((g: any) => g.status === 'IN_CART');
    expect(gift, 'quà trúng tự vào giỏ').toBeTruthy();

    const retried = await me('POST', `${EVENT}/spin`, { key });
    expect(retried.body.result.id, 'cùng key trả kết quả cũ').toBe(first.body.result.id);
    expect(retried.body.state.me.tickets, 'cùng key không trừ lượt thêm').toBe(3);

    await setPrizeWeights({ gift: 1, points: 1 });
    for (const n of [2, 3]) {
      const next = await me('POST', `${EVENT}/spin`, { key: spinKey(`farm${n}`) });
      expect(next.status, JSON.stringify(next.body)).toBe(200);
      expect(next.body.result.type, `lượt ${n} không được trúng quà vật lý lần hai`).toBe('POINTS');
    }
    const claims = await readDb((db) => db.seasonalEventGiftClaim.count({ where: { eventId: 'wheel-ev', userId: WHEEL_USERS.verified } }));
    expect(claims, 'đúng 1 quà vật lý cho SĐT này').toBe(1);
    const left = await me('GET', EVENT);
    expect(left.body.me.tickets).toBe(1);
    expect(left.body.me.spins).toBe(3);
  });

  test('khách chưa xác minh SĐT: có lượt nhưng không bao giờ trúng quà vật lý', async ({ request }) => {
    const me = asUser(request, WHEEL_USERS.unverified);
    await setPrizeWeights({ gift: 1, points: 1 });
    expect((await me('POST', `${EVENT}/enter`)).body.me.tickets).toBe(3);
    for (let i = 0; i < 3; i += 1) {
      const spin = await me('POST', `${EVENT}/spin`, { key: spinKey(`unverified${i}`) });
      expect(spin.status, JSON.stringify(spin.body)).toBe(200);
      expect(spin.body.result.type).toBe('POINTS');
    }
    const claims = await readDb((db) => db.seasonalEventGiftClaim.count({ where: { eventId: 'wheel-ev', userId: WHEEL_USERS.unverified } }));
    expect(claims).toBe(0);
  });

  test('quà 0đ + hàng dưới 199k: báo giá thu phí giao 19.000đ; thêm hàng tới 199k: 0đ; đặt đơn dòng quà 0đ', async ({ request }) => {
    const me = asUser(request, WHEEL_USERS.verified);
    const addressId = `addr-${WHEEL_USERS.verified}`;
    const state = await me('GET', EVENT);
    const gift = state.body.me.gifts.find((g: any) => g.status === 'IN_CART');
    const claimId = gift.id as string;
    const quote = () => me('POST', '/checkout/quote', { addressId });

    expect((await me('POST', '/cart/items', { variationId: 'wheel-v-cheap', quantity: 1 })).status).toBeLessThan(300);
    const inCart = await me('POST', `/event-wheel/gifts/${claimId}/cart`, { on: true });
    expect(ok(inCart), JSON.stringify(inCart.body)).toBe(true);
    const pending = await me('GET', '/event-wheel/cart-gift');
    expect(pending.body.gift).toMatchObject({ claimId, freeshipThresholdVnd: 199_000, flatFee: FLAT_FEE });

    const low = await quote();
    expect(ok(low), JSON.stringify(low.body)).toBe(true);
    expect(low.body.eventGift?.claimId).toBe(claimId);
    expect(low.body.subtotal, 'quà 0đ không cộng vào tiền hàng').toBe(WHEEL_PRICE.cheap);
    expect(low.body.shippingFee, '150.000đ < 199.000đ').toBe(FLAT_FEE);

    expect((await me('POST', '/cart/items', { variationId: 'wheel-v-extra', quantity: 1 })).status).toBeLessThan(300);
    const high = await quote();
    expect(high.body.subtotal).toBe(WHEEL_PRICE.cheap + WHEEL_PRICE.extra);
    expect(high.body.shippingFee, '250.000đ >= 199.000đ').toBe(0);

    const placed = await me('POST', '/checkout/place-order', { addressId, paymentMethod: 'COD', eventGiftClaimId: claimId });
    expect(ok(placed), JSON.stringify(placed.body)).toBe(true);
    const order = await readDb((db) => db.order.findFirst({ where: { userId: WHEEL_USERS.verified }, orderBy: { createdAt: 'desc' }, include: { items: true } }));
    expect(order?.shippingFee).toBe(0);
    expect(order?.total).toBe(WHEEL_PRICE.cheap + WHEEL_PRICE.extra);
    const giftLines = order?.items.filter((i: any) => i.isGift) ?? [];
    expect(giftLines).toHaveLength(1);
    expect(giftLines[0]).toMatchObject({ unitPrice: 0, quantity: 1, variationId: 'wheel-v-gift' });
    const claim = await readDb((db) => db.seasonalEventGiftClaim.findUnique({ where: { id: claimId } }));
    expect(claim?.status).toBe('REDEEMED');
    const stock = await readDb((db) => db.variation.findUnique({ where: { id: 'wheel-v-gift' } }));
    expect(stock?.stock).toBe(19);
  });

  test('quà đã dùng không bỏ lại vào giỏ được; đơn sau không còn quà', async ({ request }) => {
    const me = asUser(request, WHEEL_USERS.verified);
    const state = await me('GET', EVENT);
    const used = state.body.me.gifts.find((g: any) => g.status === 'REDEEMED');
    expect(used).toBeTruthy();
    expect(ok(await me('POST', `/event-wheel/gifts/${used.id}/cart`, { on: true }))).toBe(false);
    await me('POST', '/cart/items', { variationId: 'wheel-v-cheap', quantity: 1 });
    const quote = await me('POST', '/checkout/quote', { addressId: `addr-${WHEEL_USERS.verified}` });
    expect(ok(quote)).toBe(true);
    expect(quote.body.eventGift ?? null).toBeNull();
    expect(quote.body.shippingFee).toBe(FLAT_FEE);
  });
});
