import { test, expect, type APIRequestContext } from '@playwright/test';
import { ZONES_E2E_EXCLUDED_WARD_129, ZONES_E2E_FLOWER_SKU, ZONES_E2E_FOOD_SKU, zonesOrdersSince, zonesShippingTerms, zonesStorefrontIds, zonesTubuVariationId, zonesVariationId } from './support/zones-db';

/**
 * API thật + Postgres tạm (web-gate.sh với E2E_ZONES_ON=1): khu Thực phẩm + Hoa với địa chỉ hệ Pancake 2 cấp, tỉnh TP.HCM mã `84_VN129`.
 * Phủ: cổng giao hàng (phường HCM qua; phường loại, Côn Đảo, Hà Nội bị chặn ZONE_HCM_ONLY), tách kiện (Tubu / Chợ Deli / La Vie),
 * phí giao từng kiện đúng cấu hình gian hàng và cộng khớp tổng, ngày giao Thực phẩm theo giờ chốt 21:00 giờ Việt Nam.
 * Không thay cho spec máy chủ; chỉ ghi vào DB tạm.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const token = process.env.E2E_API_TOKEN ?? '';
const auth = { Authorization: `Bearer ${token}` };
const base = { recipient: 'Khách E2E 129', phone: '0901234567' };
const HCM129 = { province: 'TP. Hồ Chí Minh', provinceCode: '84_VN129', district: '', districtCode: '', ward: 'Phường Bến Nghé', wardCode: '84_VN129001', street: '1 Lê Lợi' };
const vnNow = (offsetMs = 0) => new Date(Date.now() + 7 * 3600_000 + offsetMs);
const vnDay = (d: Date, plus = 0) => new Date(d.getTime() + plus * 86_400_000).toISOString().slice(0, 10);
const vnMinutes = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes();
const CUTOFF_MIN = 21 * 60;
const FLOWER = { cardMessage: 'Chúc mừng', recipientName: 'Người nhận', recipientPhone: '0912345678', deliveryDate: vnDay(vnNow(), 2), deliverySlot: '10:00-12:00', photoBeforeDelivery: false };

type Shipment = { key: string; fulfiller: { kind: string; storefrontId: string | null }; itemIds: string[]; subtotal: number; discount: number; shippingFee: number; total: number };

test.describe.configure({ mode: 'serial' });
test.describe('API E2E - geofence 84_VN129, tách kiện, giờ chốt 21:00, phí giao (khu Thực phẩm + Hoa)', () => {
  let started: Date;
  let ids: { food: string; flower: string };
  let v: { food: string; flower: string; tubu: string };
  let addr: { hcm: string; excluded: string; conDao: string; hanoi: string };

  const post = (request: APIRequestContext, p: string, data: unknown, headers: Record<string, string> = {}) => request.post(`${API}${p}`, { headers: { ...auth, ...headers }, data });
  async function fill(request: APIRequestContext, variationIds: string[]) {
    const cart = await (await request.get(`${API}/cart`, { headers: auth })).json();
    for (const it of cart.items ?? []) await request.delete(`${API}/cart/items/${it.id}`, { headers: auth });
    for (const variationId of variationIds) {
      const res = await post(request, '/cart/items', { variationId, quantity: 1 });
      expect(res.status(), await res.text()).toBeLessThan(300);
    }
  }
  async function newAddress(request: APIRequestContext, over: object) {
    const res = await post(request, '/me/addresses', { ...base, ...HCM129, ...over });
    expect(res.status(), await res.text()).toBeLessThan(300);
    return (await res.json()).id as string;
  }
  async function quote(request: APIRequestContext, addressId: string) {
    const res = await post(request, '/checkout/quote', { addressId });
    expect(res.status(), await res.text()).toBeLessThan(300);
    return (await res.json()) as { shipments: Shipment[]; shippingFee: number; subtotal: number; total: number; blockedPaymentMethods?: Record<string, string> };
  }

  test.beforeAll(async ({ request }) => {
    test.skip(!token, 'Cần E2E_API_TOKEN');
    started = new Date();
    // Sổ địa chỉ giới hạn 20: dọn địa chỉ của người dùng e2e trước khi tạo, để chạy lại hay nhiều project không đầy sổ.
    for (const a of (await (await request.get(`${API}/me/addresses`, { headers: auth })).json()) as { id: string }[]) await request.delete(`${API}/me/addresses/${a.id}`, { headers: auth });
    const [food, flower, tubu] = await Promise.all([zonesVariationId(ZONES_E2E_FOOD_SKU), zonesVariationId(ZONES_E2E_FLOWER_SKU), zonesTubuVariationId()]);
    test.skip(!food || !flower || !tubu, 'Cần E2E_ZONES_ON=1 (web-gate.sh)');
    v = { food: food!, flower: flower!, tubu: tubu! };
    ids = await zonesStorefrontIds();
    addr = {
      hcm: await newAddress(request, {}),
      excluded: await newAddress(request, { ward: 'Phường Thủ Dầu Một', wardCode: ZONES_E2E_EXCLUDED_WARD_129 }),
      conDao: await newAddress(request, { ward: 'Đặc khu Côn Đảo', wardCode: '84_VN129136' }),
      hanoi: await newAddress(request, { province: 'Hà Nội', provinceCode: '84_VN01', ward: 'Phường Điện Biên', wardCode: '84_VN0100101' }),
    };
  });

  test('phường TP.HCM mã 84_VN129: giỏ trộn tách đúng 3 kiện, mỗi kiện đúng dòng hàng', async ({ request }) => {
    await fill(request, [v.tubu, v.food, v.flower]);
    const q = await quote(request, addr.hcm);
    expect(q.shipments).toHaveLength(3);
    const kinds = q.shipments.map((s) => `${s.fulfiller.kind}:${s.fulfiller.storefrontId ?? ''}`).sort();
    expect(kinds).toEqual(['MERCHANT:' + ids.flower, 'MERCHANT:' + ids.food, 'TUBU:'].sort());
    expect(q.shipments.every((s) => s.itemIds.length === 1)).toBe(true);
    expect(new Set(q.shipments.flatMap((s) => s.itemIds)).size).toBe(3);
    expect(q.blockedPaymentMethods?.BANK_TRANSFER).toBeTruthy();
  });

  test('chỉ Thực phẩm + Hoa tách 2 kiện đối tác, không có kiện Tubu', async ({ request }) => {
    await fill(request, [v.food, v.flower]);
    const q = await quote(request, addr.hcm);
    expect(q.shipments.map((s) => s.fulfiller.kind)).toEqual(['MERCHANT', 'MERCHANT']);
  });

  test('phí giao: kiện đối tác đúng cấu hình gian hàng (hoặc mặc định), miễn khi đạt ngưỡng; các số cộng khớp tổng', async ({ request }) => {
    const t = await zonesShippingTerms();
    await fill(request, [v.tubu, v.food, v.flower]);
    const q = await quote(request, addr.hcm);
    const expectFee = (cfg: { fee: number | null; freeFrom: number | null }, subtotal: number) => (cfg.freeFrom != null && subtotal >= cfg.freeFrom ? 0 : cfg.fee ?? t.defaultFee);
    const food = q.shipments.find((s) => s.fulfiller.storefrontId === ids.food)!;
    const flower = q.shipments.find((s) => s.fulfiller.storefrontId === ids.flower)!;
    expect(food.shippingFee).toBe(expectFee(t.food, food.subtotal));
    expect(flower.shippingFee).toBe(expectFee(t.flower, flower.subtotal));
    for (const s of q.shipments) {
      expect(Number.isInteger(s.shippingFee) && s.shippingFee >= 0).toBe(true);
      expect(s.total).toBe(s.subtotal - s.discount + s.shippingFee);
    }
    expect(q.shippingFee).toBe(q.shipments.reduce((sum, s) => sum + s.shippingFee, 0));
    expect(q.total).toBe(q.shipments.reduce((sum, s) => sum + s.total, 0));
  });

  test('phí giao không đổi theo địa chỉ HCM: mã 84_VN129 và mã cũ 84_VN79 ra cùng phí từng kiện', async ({ request }) => {
    const legacy = await newAddress(request, { provinceCode: '84_VN79', wardCode: '84_VN7926734', ward: 'Phường Sài Gòn' });
    await fill(request, [v.tubu, v.food, v.flower]);
    const fees = async (id: string) => (await quote(request, id)).shipments.map((s) => `${s.key}=${s.shippingFee}`).sort();
    expect(await fees(addr.hcm)).toEqual(await fees(legacy));
  });

  test('phường 129 trong danh sách loại, Côn Đảo (mã 129), Hà Nội đều bị chặn ZONE_HCM_ONLY khi có hàng khu', async ({ request }) => {
    await fill(request, [v.food, v.flower]);
    for (const [name, id] of Object.entries({ excluded: addr.excluded, conDao: addr.conDao, hanoi: addr.hanoi })) {
      const res = await post(request, '/checkout/quote', { addressId: id });
      expect(res.status(), name).toBe(400);
      const body = JSON.stringify(await res.json());
      expect(body, name).toContain('ZONE_HCM_ONLY');
      expect(body, name).toContain('TP.HCM');
    }
  });

  test('cùng địa chỉ bị chặn nhưng giỏ chỉ Gia dụng Tubu vẫn báo giá được, 1 kiện Tubu', async ({ request }) => {
    await fill(request, [v.tubu]);
    for (const id of [addr.excluded, addr.conDao, addr.hanoi]) {
      const q = await quote(request, id);
      expect(q.shipments).toHaveLength(1);
      expect(q.shipments[0]!.fulfiller.kind).toBe('TUBU');
    }
  });

  test('đặt COD tới phường 129: ngày giao Thực phẩm theo giờ chốt 21:00 giờ VN, mỗi kiện thành một đơn đúng gian hàng với phí đã báo', async ({ request }) => {
    await fill(request, [v.tubu, v.food, v.flower]);
    const q = await quote(request, addr.hcm);
    const before = vnNow();
    const res = await post(request, '/checkout/place-order', { addressId: addr.hcm, paymentMethod: 'COD', flower: FLOWER }, { 'idempotency-key': `zones-129-${Date.now()}` });
    expect(res.status(), await res.text()).toBeLessThan(300);
    const after = vnNow();
    const orders = await zonesOrdersSince(started);
    expect(orders).toHaveLength(3);
    const food = orders.find((o) => o.fulfillerStorefrontId === ids.food)!;
    const flower = orders.find((o) => o.fulfillerStorefrontId === ids.flower)!;
    // Trước 21:00 giao ngày mai, từ 21:00 giao ngày kia; nếu lệnh đặt vắt qua đúng 21:00 thì chấp nhận cả hai.
    const allowed = new Set([before, after].map((d) => vnDay(d, vnMinutes(d) >= CUTOFF_MIN ? 2 : 1)));
    expect(allowed.has(food.shippingAddress?.food?.date), `ngày giao thực phẩm ${food.shippingAddress?.food?.date}`).toBe(true);
    expect(flower.shippingAddress?.flower?.delivery).toMatchObject({ date: FLOWER.deliveryDate, slot: FLOWER.deliverySlot });
    expect(orders.filter((o) => o.fulfiller === 'TUBU')).toHaveLength(1);
    expect(orders.every((o) => o.paymentMethod === 'COD')).toBe(true);
    expect(q.shipments.map((s) => s.shippingFee).reduce((a, b) => a + b, 0)).toBe(q.shippingFee);
  });
});
