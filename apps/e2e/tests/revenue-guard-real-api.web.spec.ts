import { test, expect, type APIRequestContext } from '@playwright/test';
import { RG_API, RG_COUPON_OFF, RG_EVENT, RG_HCM, RG_PRICE, RG_SHIP, RG_VARIATIONS as V, restoreFlags, rgFlags, rgRead, rgReady, rgStock, rgToken, rgTrackingKey, seedRevenueWorld, setFlags, type RgWorld } from './support/revenue-guard-db';

/**
 * Chốt chặn đường doanh thu: API thật + Postgres tạm, chạy ở job `db` của e2e.yml (project "Web Customer Revenue DB") và trong web-gate.sh.
 * Mỗi ca đi trọn một đường ra tiền rồi so ba nguồn với nhau: báo giá, phản hồi đặt đơn, và dòng trong DB (tổng tiền, phí giao từng kiện, tồn kho, mã giảm, quà).
 * Đường: khách vãng lai (Tubu, COD), khách đăng nhập web và Mini App, giỏ ba kiện Tubu + Thực phẩm Chợ Deli + Hoa LVEB, mã giảm giá, quà vòng quay 0đ,
 * và khách tự huỷ đơn (trả tồn, trả lượt mã, trả quà; đơn Chợ Deli chưa gửi ERP thì ERP không nghe gì, hợp đồng v2.0 mục A).
 *
 * Tất định: giá, phí giao, ngưỡng miễn phí và cờ được đặt rõ ở đầu lượt (support/revenue-guard-db.ts); khách, SĐT, mã giảm, khoá idempotency riêng từng lượt;
 * tồn kho so theo chênh lệch; không chờ theo giờ (ngày giao thực phẩm tính từ giờ chốt như máy chủ, nhận cả hai phía nếu lượt đặt rơi đúng phút chốt).
 */
type Reply = { status: number; body: any };
type Caller = (method: 'GET' | 'POST' | 'DELETE', p: string, data?: unknown, headers?: Record<string, string>) => Promise<Reply>;

// THROTTLE_BYPASS_TOKEN chỉ có trong web-gate.sh; CI không có, và mỗi ca dùng khách riêng nên trần 10 lượt đặt/phút/khách không chạm tới.
const bypass: Record<string, string> = process.env.THROTTLE_BYPASS_TOKEN ? { 'x-throttle-bypass': process.env.THROTTLE_BYPASS_TOKEN } : {};

async function call(request: APIRequestContext, method: string, p: string, headers: Record<string, string>, data?: unknown): Promise<Reply> {
  const res = await request.fetch(`${RG_API}${p}`, { method, headers: { ...bypass, ...headers }, data });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* phản hồi không phải JSON */
  }
  return { status: res.status(), body };
}
const asUser = (request: APIRequestContext, userId: string, platform: 'web' | 'miniapp' = 'web'): Caller => {
  const base: Record<string, string> = { Authorization: `Bearer ${rgToken(userId)}`, ...(platform === 'web' ? { 'x-client-platform': 'web' } : {}) };
  return (method, p, data, headers = {}) => call(request, method, p, { ...base, ...headers }, data);
};
const ok = (r: Reply) => r.status >= 200 && r.status < 300;
const show = (r: Reply) => `${r.status} ${JSON.stringify(r.body).slice(0, 400)}`;
let seq = 0;
const key = (w: RgWorld, what: string) => `rg-${w.tag}-${what}-${seq++}`;

/** Ngày giao thực phẩm theo luật máy chủ (`foodDeliveryFor`): trước 21:00 giờ VN giao D+1, từ 21:00 giao D+2. */
function foodDate(at: Date): string {
  const vn = new Date(at.getTime() + 7 * 3600_000);
  const days = vn.getUTCHours() >= 21 ? 2 : 1;
  return new Date(vn.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}
const vnDay = (offset: number) => new Date(Date.now() + 7 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

const orderOf = (code: string) => rgRead((db) => db.order.findUnique({ where: { code }, include: { items: true } }));
const ordersOfUser = (userId: string) => rgRead((db) => db.order.findMany({ where: { userId }, include: { items: true }, orderBy: { code: 'asc' } }));

async function fillCart(me: Caller, lines: Array<[string, number]>) {
  for (const [variationId, quantity] of lines) {
    const r = await me('POST', '/cart/items', { variationId, quantity });
    expect(ok(r), `thêm ${variationId}: ${show(r)}`).toBe(true);
  }
}

/** Báo giá → đặt (khoá idempotency) → gửi lại cùng khoá: cùng đơn, không đơn thứ hai, DB khớp báo giá từng đồng. */
async function placeAndReplay(me: Caller, userId: string, w: RgWorld, body: Record<string, unknown>, quoteBody: Record<string, unknown>) {
  const quote = await me('POST', '/checkout/quote', quoteBody);
  expect(ok(quote), show(quote)).toBe(true);
  const k = key(w, 'place');
  const placed = await me('POST', '/checkout/place-order', { ...body, expectedTotal: quote.body.total }, { 'idempotency-key': k });
  expect(ok(placed), show(placed)).toBe(true);
  const replay = await me('POST', '/checkout/place-order', { ...body, expectedTotal: quote.body.total }, { 'idempotency-key': k });
  expect(ok(replay), show(replay)).toBe(true);
  expect(replay.body.code, 'gửi lại cùng khoá trả đúng đơn cũ').toBe(placed.body.code);
  const orders = await ordersOfUser(userId);
  expect(orders.filter((o: any) => o.idempotencyKey === k), 'một khoá một đơn').toHaveLength(1);
  return { quote: quote.body, placed: placed.body, orders };
}

/** Bất biến tiền của một đơn: tổng = tiền hàng − mọi giảm + phí giao; tiền hàng = tổng các dòng. */
function expectMoneyInvariant(o: any) {
  const lines = o.items.reduce((s: number, i: any) => s + i.unitPrice * i.quantity, 0);
  expect(o.subtotal, `${o.code}: tiền hàng = tổng dòng`).toBe(lines);
  const off = (o.discount ?? 0) + (o.comboDiscount ?? 0) + (o.tierDiscount ?? 0) + (o.pointsDiscount ?? 0);
  expect(o.total, `${o.code}: tổng = tiền hàng − giảm + phí giao`).toBe(o.subtotal - off + o.shippingFee);
}

test.describe.configure({ mode: 'serial', retries: 0 });
test.describe('Chốt chặn đường doanh thu (API thật, DB tạm)', () => {
  let w: RgWorld;

  test.beforeAll(async ({ request }) => {
    // Job `db` của CI là nơi chốt chặn này phải chạy: thiếu điều kiện thì đỏ, không bỏ qua im lặng.
    if (process.env.E2E_SPLIT === 'db' && !rgReady()) throw new Error('Job db của CI chưa có DB tạm hoặc JWT_ACCESS_SECRET (env hoặc apps/api/.env): chốt chặn doanh thu không được bỏ qua');
    test.skip(!rgReady(), 'Cần DB tạm (web-gate.sh hoặc job db của CI) và JWT_ACCESS_SECRET');
    w = await seedRevenueWorld();
    await setFlags(request, rgFlags(w));
  });
  test.afterAll(async ({ request }) => {
    if (rgReady()) await restoreFlags(request);
  });

  test('khách vãng lai, hàng Tubu, COD: báo giá = đơn = DB, gửi lại không tạo đơn thứ hai, khoá theo dõi sai không xem được', async ({ request }) => {
    const device = `rg${w.tag}guestdevice`.padEnd(24, 'x');
    const g = (method: string, p: string, data?: unknown, headers: Record<string, string> = {}) => call(request, method, p, { 'x-guest-device': device, ...headers }, data);
    const lines = [{ variationId: V.tubuA, quantity: 1 }];
    const address = { recipient: 'Khách vãng lai', phone: w.guestPhone, ...RG_HCM };
    const before = await rgStock([V.tubuA]);

    const quote = await g('POST', '/checkout/guest/quote', { lines, address });
    expect(ok(quote), show(quote)).toBe(true);
    expect(quote.body).toMatchObject({ subtotal: RG_PRICE.tubuA, shippingFee: RG_SHIP.flatFee, total: RG_PRICE.tubuA + RG_SHIP.flatFee });

    const trackingKey = rgTrackingKey();
    const k = key(w, 'guest');
    const body = { lines, address, paymentMethod: 'COD', trackingKey, fillMs: 8_000, expectedTotal: quote.body.total };
    const placed = await g('POST', '/checkout/guest/orders', body, { 'idempotency-key': k });
    expect(ok(placed), show(placed)).toBe(true);
    expect(placed.body).toMatchObject({ status: 'CONFIRMED', paymentMethod: 'COD', total: quote.body.total, keyAccepted: true });
    const replay = await g('POST', '/checkout/guest/orders', body, { 'idempotency-key': k });
    expect(replay.body.code, 'gửi lại cùng khoá trả đúng đơn cũ').toBe(placed.body.code);

    const rows = await rgRead((db) => db.order.findMany({ where: { guestPhone: w.guestPhone }, include: { items: true } }));
    expect(rows, 'đúng một đơn cho SĐT khách vãng lai').toHaveLength(1);
    expect(rows[0]).toMatchObject({ code: placed.body.code, total: quote.body.total, shippingFee: RG_SHIP.flatFee, status: 'CONFIRMED', paymentMethod: 'COD', couponCode: null });
    expectMoneyInvariant(rows[0]);
    expect((await rgStock([V.tubuA]))[V.tubuA], 'giữ đúng 1 món trong kho').toBe(before[V.tubuA] - 1);

    const track = await g('GET', `/checkout/guest/orders/${placed.body.code}`, undefined, { 'x-order-key': trackingKey });
    expect(ok(track), show(track)).toBe(true);
    expect(JSON.stringify(track.body)).toContain(placed.body.code);
    const wrong = await g('GET', `/checkout/guest/orders/${placed.body.code}`, undefined, { 'x-order-key': rgTrackingKey() });
    expect(wrong.status, 'khoá theo dõi sai').toBe(404);
  });

  test('khách đăng nhập trên web (từ 199.000đ miễn phí giao) và Mini App (dưới ngưỡng thu 19.000đ): cùng luật tiền', async ({ request }) => {
    const before = await rgStock([V.tubuA, V.tubuB]);

    const web = asUser(request, w.users.web.id, 'web');
    await fillCart(web, [[V.tubuA, 1], [V.tubuB, 1]]);
    const a = await placeAndReplay(web, w.users.web.id, w, { addressId: w.users.web.addressId, paymentMethod: 'COD' }, { addressId: w.users.web.addressId });
    expect(a.quote).toMatchObject({ subtotal: RG_PRICE.tubuA + RG_PRICE.tubuB, shippingFee: 0, total: RG_PRICE.tubuA + RG_PRICE.tubuB });
    expect(a.orders).toHaveLength(1);
    expect(a.orders[0]).toMatchObject({ code: a.placed.code, total: a.quote.total, shippingFee: 0, status: 'CONFIRMED', fulfiller: 'TUBU' });
    expectMoneyInvariant(a.orders[0]);

    const mini = asUser(request, w.users.mini.id, 'miniapp');
    await fillCart(mini, [[V.tubuA, 1]]);
    const b = await placeAndReplay(mini, w.users.mini.id, w, { addressId: w.users.mini.addressId, paymentMethod: 'COD' }, { addressId: w.users.mini.addressId });
    expect(b.quote).toMatchObject({ subtotal: RG_PRICE.tubuA, shippingFee: RG_SHIP.flatFee, total: RG_PRICE.tubuA + RG_SHIP.flatFee });
    expect(b.orders).toHaveLength(1);
    // Đơn có tiền của Mini App chờ khách xác nhận trong Checkout SDK của Zalo; đơn web cùng cách trả thì vào xử lý ngay.
    expect(b.orders[0]).toMatchObject({ total: b.quote.total, shippingFee: RG_SHIP.flatFee, status: 'PENDING_PAYMENT', paymentMethod: 'COD', paymentStatus: 'UNPAID' });
    expectMoneyInvariant(b.orders[0]);

    const after = await rgStock([V.tubuA, V.tubuB]);
    expect(after[V.tubuA]).toBe(before[V.tubuA] - 2);
    expect(after[V.tubuB]).toBe(before[V.tubuB] - 1);
    expect((await mini('GET', '/cart')).body.items ?? [], 'giỏ trống sau đặt').toHaveLength(0);
  });

  test('giỏ ba kiện Tubu + Thực phẩm Chợ Deli + Hoa LVEB: phí giao từng kiện, chặn chuyển khoản, đơn tới đúng gian, khách huỷ đơn Chợ Deli', async ({ request }) => {
    const u = w.users.zones;
    const me = asUser(request, u.id);
    const before = await rgStock([V.tubuA, V.food, V.flower]);
    await fillCart(me, [[V.tubuA, 1], [V.food, 1], [V.flower, 1]]);
    const flower = { cardMessage: 'Chúc mừng', recipientName: 'Người nhận', recipientPhone: '0912345678', deliveryDate: vnDay(3), deliverySlot: '10:00-12:00', photoBeforeDelivery: false };

    const quote = await me('POST', '/checkout/quote', { addressId: u.addressId });
    expect(ok(quote), show(quote)).toBe(true);
    const parcel = (kind: string, storefrontId: string | null) => quote.body.shipments.find((s: any) => s.fulfiller.kind === kind && (s.fulfiller.storefrontId ?? null) === storefrontId);
    expect(quote.body.shipments).toHaveLength(3);
    expect(parcel('TUBU', null)).toMatchObject({ subtotal: RG_PRICE.tubuA, shippingFee: RG_SHIP.flatFee });
    expect(parcel('MERCHANT', w.storefronts.food)).toMatchObject({ subtotal: RG_PRICE.food, shippingFee: RG_SHIP.foodFee });
    expect(parcel('MERCHANT', w.storefronts.flower)).toMatchObject({ subtotal: RG_PRICE.flower, shippingFee: RG_SHIP.flowerFee });
    const expected = RG_PRICE.tubuA + RG_PRICE.food + RG_PRICE.flower + RG_SHIP.flatFee + RG_SHIP.foodFee + RG_SHIP.flowerFee;
    expect(quote.body.total).toBe(expected);
    const bankReason: string = quote.body.blockedPaymentMethods?.BANK_TRANSFER;
    expect(bankReason, 'kiện đối tác không nhận chuyển khoản').toBeTruthy();

    const bank = await me('POST', '/checkout/place-order', { addressId: u.addressId, paymentMethod: 'BANK_TRANSFER', flower }, { 'idempotency-key': key(w, 'bank') });
    expect(bank.status, show(bank)).toBe(400);
    expect(bank.body?.message, 'đặt hàng từ chối bằng đúng câu báo giá đã báo').toBe(bankReason);
    expect(await ordersOfUser(u.id), 'bị từ chối thì không có đơn').toHaveLength(0);

    const placedAt = new Date();
    const { orders } = await placeAndReplay(me, u.id, w, { addressId: u.addressId, paymentMethod: 'COD', flower }, { addressId: u.addressId });
    const doneAt = new Date();
    expect(orders).toHaveLength(3);
    expect(new Set(orders.map((o: any) => o.checkoutGroup)).size, 'ba đơn chung một nhóm thanh toán').toBe(1);
    expect(orders[0].checkoutGroup).toBeTruthy();
    expect(orders.reduce((s: number, o: any) => s + o.total, 0), 'tổng ba đơn = báo giá').toBe(expected);
    orders.forEach(expectMoneyInvariant);
    const by = (sf: string | null) => orders.find((o: any) => (o.fulfillerStorefrontId ?? null) === sf);
    const food = by(w.storefronts.food);
    const flowerOrder = by(w.storefronts.flower);
    expect(by(null)).toMatchObject({ fulfiller: 'TUBU', shippingFee: RG_SHIP.flatFee, status: 'CONFIRMED' });
    expect(food).toMatchObject({ fulfiller: 'MERCHANT', shippingFee: RG_SHIP.foodFee, status: 'CONFIRMED', paymentMethod: 'COD' });
    expect(flowerOrder).toMatchObject({ fulfiller: 'MERCHANT', shippingFee: RG_SHIP.flowerFee, status: 'CONFIRMED' });
    expect(food.items.map((i: any) => i.variationId)).toEqual([V.food]);
    expect([foodDate(placedAt), foodDate(doneAt)]).toContain(food.shippingAddress?.food?.date);
    expect(flowerOrder.shippingAddress?.flower?.delivery).toMatchObject({ date: flower.deliveryDate, slot: flower.deliverySlot });
    const mid = await rgStock([V.tubuA, V.food, V.flower]);
    for (const v of [V.tubuA, V.food, V.flower]) expect(mid[v], v).toBe(before[v] - 1);

    const stranger = asUser(request, w.users.stranger.id);
    const steal = await stranger('POST', `/orders/${food.code}/cancel`, {});
    expect(steal.status, `khách khác không huỷ được đơn: ${show(steal)}`).toBeGreaterThanOrEqual(400);
    expect((await orderOf(food.code)).status).toBe('CONFIRMED');

    const cancel = await me('POST', `/orders/${food.code}/cancel`, { cancelReasonCode: 'CHANGED_MIND' });
    expect(ok(cancel), show(cancel)).toBe(true);
    const again = await me('POST', `/orders/${food.code}/cancel`, {});
    expect(ok(again), `huỷ lần hai trả đơn đã huỷ: ${show(again)}`).toBe(true);
    expect((await orderOf(food.code)).status).toBe('CANCELLED');
    expect((await orderOf(flowerOrder.code)).status, 'đơn khác trong nhóm giữ nguyên').toBe('CONFIRMED');
    const history = await rgRead((db) => db.orderStatusHistory.findMany({ where: { orderId: food.id, toStatus: 'CANCELLED' } }));
    expect(history, 'đúng một dòng lịch sử huỷ').toHaveLength(1);
    expect(history[0]).toMatchObject({ actorType: 'CUSTOMER', actorId: u.id });
    expect((await rgStock([V.food]))[V.food], 'trả tồn món Chợ Deli').toBe(before[V.food]);
    // Hợp đồng v2.0 mục A: đơn chưa đẩy sang ERP mà khách huỷ thì không có dòng, hoặc dòng chưa từng đẩy và không xếp lệnh huỷ sang ERP.
    // Cầu ERP chỉ chạy khi PARTNER_B2C_ORDER_WEBHOOK_ENABLED bật (CI và gate để tắt); luồng đẩy thật được phủ ở test của bộ quét.
    const pushes = await rgRead((db) => db.partnerOrderPush.findMany({ where: { orderCode: food.code }, select: { pushAttempts: true, cancelRequestedAt: true } }));
    for (const p of pushes) expect(p, 'đơn chưa đẩy: không xếp lệnh huỷ sang ERP').toMatchObject({ pushAttempts: 0, cancelRequestedAt: null });
  });

  test('mã giảm giá: giảm đúng 20.000đ, ghi một lượt dùng, dùng lại bị chặn; khách huỷ đơn thì trả lượt và trả tồn', async ({ request }) => {
    const u = w.users.coupon;
    const me = asUser(request, u.id);
    const before = await rgStock([V.tubuA]);
    await fillCart(me, [[V.tubuA, 1]]);
    const applied = await me('POST', '/cart/coupon', { code: w.couponCode });
    expect(ok(applied), show(applied)).toBe(true);

    const { quote, placed, orders } = await placeAndReplay(me, u.id, w, { addressId: u.addressId, paymentMethod: 'COD' }, { addressId: u.addressId });
    const expected = RG_PRICE.tubuA - RG_COUPON_OFF + RG_SHIP.flatFee;
    expect(quote.total).toBe(expected);
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ code: placed.code, total: expected, couponCode: w.couponCode, shippingFee: RG_SHIP.flatFee });
    expectMoneyInvariant(orders[0]);
    const coupon = () => rgRead((db) => db.coupon.findUnique({ where: { code: w.couponCode }, include: { redemptions: true } }));
    const used = await coupon();
    expect(used.usedCount).toBe(1);
    expect(used.redemptions.map((r: any) => [r.userId, r.orderId])).toEqual([[u.id, orders[0].id]]);

    await fillCart(me, [[V.tubuA, 1]]);
    const twice = await me('POST', '/cart/coupon', { code: w.couponCode });
    expect(twice.status, show(twice)).toBe(400);
    expect(JSON.stringify(twice.body)).toContain('hết lượt');

    const cancel = await me('POST', `/orders/${placed.code}/cancel`, {});
    expect(ok(cancel), show(cancel)).toBe(true);
    const released = await coupon();
    expect(released.usedCount, 'huỷ đơn trả lượt dùng mã').toBe(0);
    expect(released.redemptions).toHaveLength(0);
    expect((await rgStock([V.tubuA]))[V.tubuA], 'huỷ đơn trả tồn').toBe(before[V.tubuA]);
    const back = await me('POST', '/cart/coupon', { code: w.couponCode });
    expect(ok(back), `sau huỷ dùng lại được mã: ${show(back)}`).toBe(true);
  });

  test('quà vòng quay 0đ: quay trúng quà, quay lại cùng khoá không trừ thêm lượt, đặt đơn dòng quà 0đ; khách huỷ thì quà về túi và trả tồn', async ({ request }) => {
    const u = w.users.wheel;
    const me = asUser(request, u.id);
    const event = `/event-wheel/events/${RG_EVENT.slug}`;
    const entered = await me('POST', `${event}/enter`);
    expect(ok(entered), show(entered)).toBe(true);
    expect(entered.body.me.tickets).toBe(1);

    const spinKey = key(w, 'spin');
    const spin = await me('POST', `${event}/spin`, { key: spinKey });
    expect(ok(spin), show(spin)).toBe(true);
    expect(spin.body.result.type).toBe('PHYSICAL_GIFT');
    const replay = await me('POST', `${event}/spin`, { key: spinKey });
    expect(replay.body.result.id, 'cùng khoá trả kết quả cũ').toBe(spin.body.result.id);
    expect(replay.body.state.me.tickets, 'cùng khoá không trừ thêm lượt').toBe(0);
    // Quà hiện vật vừa trúng tự vào giỏ (autoCart), nên quà phải đang IN_CART ngay sau lượt quay.
    const won = spin.body.state.me.gifts.find((g: any) => g.status === 'IN_CART');
    expect(won, `quà vừa trúng nằm trong giỏ: ${JSON.stringify(spin.body.state.me.gifts)}`).toBeTruthy();
    const claimId = won.id as string;

    const before = await rgStock([V.tubuA, V.gift]);
    await fillCart(me, [[V.tubuA, 1]]);
    const { quote, placed, orders } = await placeAndReplay(me, u.id, w, { addressId: u.addressId, paymentMethod: 'COD', eventGiftClaimId: claimId }, { addressId: u.addressId });
    expect(quote.eventGift?.claimId).toBe(claimId);
    expect(quote).toMatchObject({ subtotal: RG_PRICE.tubuA, shippingFee: RG_SHIP.flatFee, total: RG_PRICE.tubuA + RG_SHIP.flatFee });
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ code: placed.code, total: quote.total });
    expectMoneyInvariant(orders[0]);
    const gifts = orders[0].items.filter((i: any) => i.isGift);
    expect(gifts).toHaveLength(1);
    expect(gifts[0]).toMatchObject({ variationId: V.gift, unitPrice: 0, quantity: 1 });
    const claim = () => rgRead((db) => db.seasonalEventGiftClaim.findUnique({ where: { id: claimId } }));
    expect(await claim()).toMatchObject({ status: 'REDEEMED', orderId: orders[0].id });
    const mid = await rgStock([V.tubuA, V.gift]);
    expect(mid[V.gift]).toBe(before[V.gift] - 1);

    const cancel = await me('POST', `/orders/${placed.code}/cancel`, {});
    expect(ok(cancel), show(cancel)).toBe(true);
    expect(await claim(), 'huỷ trước khi giao: quà về túi').toMatchObject({ status: 'AVAILABLE', orderId: null });
    const after = await rgStock([V.tubuA, V.gift]);
    expect(after[V.gift], 'trả tồn quà').toBe(before[V.gift]);
    expect(after[V.tubuA], 'trả tồn hàng').toBe(before[V.tubuA]);
  });
});
