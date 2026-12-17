import { test, expect, type APIRequestContext } from '@playwright/test';
import { ZONES_E2E_EXCLUDED_WARD, ZONES_E2E_EXCLUDED_WARD_129, ZONES_E2E_FLOWER_SKU, ZONES_E2E_FOOD_SKU, ZONES_E2E_OWNER_IDS, zonesFlagsOf, zonesOrdersSince, zonesSetOwner, zonesStorefrontIds, zonesTubuVariationId, zonesVariationId } from './support/zones-db';

/**
 * Q-T8, API thật + Postgres tạm (web-gate.sh với E2E_ZONES_ON=1): hai khu Thực phẩm và Hoa với MỌI cờ khu bật.
 * Luồng: món xem được, giỏ trộn, báo giá tách kiện, chặn địa chỉ ngoài TP.HCM và phường loại trừ, chuyển khoản bị khoá, đặt COD,
 * đơn tới đúng gian hàng giao (fulfiller MERCHANT + fulfillerStorefrontId), ngày giao thực phẩm và khung giờ hoa ghi vào đơn.
 * Không thay cho spec máy chủ; chỉ ghi vào DB tạm.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const token = process.env.E2E_API_TOKEN ?? '';
const auth = { Authorization: `Bearer ${token}` };
const HCM = { province: 'TP. Hồ Chí Minh', provinceCode: '84_VN79', district: 'Quận 1', districtCode: '84_VN79760', ward: 'Phường Bến Nghé', wardCode: '84_VN7926740_OK', street: '1 Lê Lợi' };
const base = { recipient: 'Khách E2E', phone: '0901234567' };
const day = (offset: number) => new Date(Date.now() + 7 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const FLOWER = { cardMessage: 'Chúc mừng', recipientName: 'Người nhận', recipientPhone: '0912345678', deliveryDate: day(2), deliverySlot: '10:00-12:00', photoBeforeDelivery: false };

test.describe.configure({ mode: 'serial' });
test.describe('API E2E - mở khu Thực phẩm + Hoa (Q-T8)', () => {
  let started: Date;
  let ids: { food: string; flower: string };
  let v: { food: string; flower: string; tubu: string };
  let addr: { hcm: string; excluded: string; hanoi: string };

  // Ca này không thử trần request: các spec khác dùng chung người dùng e2e và `/checkout/place-order` chỉ cho 10 lượt/phút, nên gửi token bypass của gate (web-gate.sh) để lượt đặt đơn không dính 429 do tranh suất.
  const bypass: Record<string, string> = process.env.THROTTLE_BYPASS_TOKEN ? { 'x-throttle-bypass': process.env.THROTTLE_BYPASS_TOKEN } : {};
  const post = (request: APIRequestContext, p: string, data: unknown, headers: Record<string, string> = {}) => request.post(`${API}${p}`, { headers: { ...auth, ...bypass, ...headers }, data });
  async function clearCart(request: APIRequestContext) {
    const cart = await (await request.get(`${API}/cart`, { headers: auth })).json();
    for (const it of cart.items ?? []) await request.delete(`${API}/cart/items/${it.id}`, { headers: auth });
  }
  async function fill(request: APIRequestContext, variationIds: string[]) {
    await clearCart(request);
    for (const variationId of variationIds) {
      const res = await post(request, '/cart/items', { variationId, quantity: 1 });
      expect(res.status(), await res.text()).toBeLessThan(300);
    }
  }
  async function newAddress(request: APIRequestContext, over: object) {
    const res = await post(request, '/me/addresses', { ...base, ...HCM, ...over });
    expect(res.status(), await res.text()).toBeLessThan(300);
    return (await res.json()).id as string;
  }

  test.beforeAll(async ({ request }) => {
    test.skip(!token, 'Cần E2E_API_TOKEN');
    started = new Date();
    const [food, flower, tubu] = await Promise.all([zonesVariationId(ZONES_E2E_FOOD_SKU), zonesVariationId(ZONES_E2E_FLOWER_SKU), zonesTubuVariationId()]);
    test.skip(!food || !flower || !tubu, 'Cần E2E_ZONES_ON=1 (web-gate.sh)');
    v = { food: food!, flower: flower!, tubu: tubu! };
    ids = await zonesStorefrontIds();
    addr = {
      hcm: await newAddress(request, {}),
      excluded: await newAddress(request, { wardCode: ZONES_E2E_EXCLUDED_WARD, ward: 'Phường Loại Trừ' }),
      hanoi: await newAddress(request, { province: 'Hà Nội', provinceCode: '84_VN01', district: 'Ba Đình', districtCode: '84_VN01001', ward: 'Phường Điện Biên', wardCode: '84_VN0100101' }),
    };
  });

  test('KHÔNG có chủ: giỏ từ chối món của khu, nói gian hàng đã ngừng bán; có lại chủ thì thêm được', async ({ request }) => {
    await clearCart(request);
    try {
      await zonesSetOwner('cho-deli', null);
      const denied = await post(request, '/cart/items', { variationId: v.food, quantity: 1 });
      expect(denied.status()).toBe(400);
      expect(await denied.text()).toContain('đã ngừng bán');
    } finally {
      await zonesSetOwner('cho-deli', ZONES_E2E_OWNER_IDS['cho-deli']);
      await clearCart(request);
    }
    const back = await post(request, '/cart/items', { variationId: v.food, quantity: 1 });
    expect(back.status(), await back.text()).toBeLessThan(300);
  });

  test('cờ khu đều bật và giờ chốt 21:00', async () => {
    const f = await zonesFlagsOf();
    expect(f).toMatchObject({ 'zones.enabled': true, 'zones.food_enabled': true, 'zones.flower_enabled': true, 'zones.cutoff_time': '21:00', 'zones.hcm_only_enabled': true });
    expect(f['zones.hcm_excluded_wards']).toEqual([ZONES_E2E_EXCLUDED_WARD, ZONES_E2E_EXCLUDED_WARD_129]);
  });

  test('món của hai khu xem được qua trang chi tiết công khai', async ({ request }) => {
    for (const slug of ['cdl-rau-cai-e2e', 'lveb-bo-hong-e2e']) {
      const res = await request.get(`${API}/products/${slug}`);
      expect(res.status(), slug).toBe(200);
    }
  });

  test('giỏ trộn tới TP.HCM: báo giá tách 3 kiện đúng nơi giao và khoá chuyển khoản', async ({ request }) => {
    await fill(request, [v.tubu, v.food, v.flower]);
    const res = await post(request, '/checkout/quote', { addressId: addr.hcm });
    expect(res.status(), await res.text()).toBeLessThan(300);
    const q = await res.json();
    const kinds = (q.shipments as { fulfiller: { kind: string; storefrontId: string | null } }[]).map((s) => `${s.fulfiller.kind}:${s.fulfiller.storefrontId ?? ''}`).sort();
    expect(kinds).toEqual(['MERCHANT:' + ids.flower, 'MERCHANT:' + ids.food, 'TUBU:'].sort());
    expect(q.blockedPaymentMethods?.BANK_TRANSFER).toBeTruthy();
  });

  test('địa chỉ Hà Nội bị chặn bằng lời rõ khi có Thực phẩm hoặc Hoa; đặt riêng hàng Gia dụng vẫn qua', async ({ request }) => {
    await fill(request, [v.food, v.flower]);
    const res = await post(request, '/checkout/quote', { addressId: addr.hanoi });
    expect(res.status()).toBe(400);
    expect(JSON.stringify(await res.json())).toContain('TP.HCM');
    await fill(request, [v.tubu]);
    expect((await post(request, '/checkout/quote', { addressId: addr.hanoi })).status()).toBeLessThan(300);
  });

  test('phường trong danh sách loại trừ (Bình Dương/Bà Rịa-Vũng Tàu cũ mang mã tỉnh 79) bị chặn', async ({ request }) => {
    await fill(request, [v.food]);
    const res = await post(request, '/checkout/quote', { addressId: addr.excluded });
    expect(res.status()).toBe(400);
    expect(JSON.stringify(await res.json())).toContain('TP.HCM');
  });

  test('đặt chuyển khoản giỏ trộn bị từ chối, COD thiếu thông tin hoa bị từ chối', async ({ request }) => {
    await fill(request, [v.food, v.flower]);
    const bank = await post(request, '/checkout/place-order', { addressId: addr.hcm, paymentMethod: 'BANK_TRANSFER', flower: FLOWER }, { 'idempotency-key': 'zones-bank-1' });
    expect(bank.status()).toBe(400);
    const noFlower = await post(request, '/checkout/place-order', { addressId: addr.hcm, paymentMethod: 'COD' }, { 'idempotency-key': 'zones-noflower-1' });
    expect(noFlower.status()).toBe(400);
    expect(await zonesOrdersSince(started)).toHaveLength(0);
  });

  test('đặt COD giỏ trộn: đơn thực phẩm và hoa tới đúng gian hàng, kèm ngày giao và khung giờ', async ({ request }) => {
    await fill(request, [v.tubu, v.food, v.flower]);
    const res = await post(request, '/checkout/place-order', { addressId: addr.hcm, paymentMethod: 'COD', flower: FLOWER }, { 'idempotency-key': `zones-cod-${Date.now()}` });
    expect(res.status(), await res.text()).toBeLessThan(300);
    const orders = await zonesOrdersSince(started);
    expect(orders).toHaveLength(3);
    const byStore = (id: string) => orders.find((o) => o.fulfillerStorefrontId === id);
    const foodOrder = byStore(ids.food);
    const flowerOrder = byStore(ids.flower);
    expect(foodOrder?.fulfiller).toBe('MERCHANT');
    expect(flowerOrder?.fulfiller).toBe('MERCHANT');
    expect(foodOrder?.shippingAddress?.food?.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(foodOrder?.shippingAddress?.food?.date >= day(1)).toBe(true);
    expect(flowerOrder?.shippingAddress?.flower?.delivery).toMatchObject({ date: FLOWER.deliveryDate, slot: FLOWER.deliverySlot });
    expect(orders.filter((o) => o.fulfiller === 'TUBU')).toHaveLength(1);
    expect(orders.every((o) => o.paymentMethod === 'COD')).toBe(true);
  });
});
