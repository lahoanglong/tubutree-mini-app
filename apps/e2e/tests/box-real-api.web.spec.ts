import { test, expect, type APIRequestContext } from '@playwright/test';
import { boxVariationIds } from './support/box-db';

/**
 * Q-T14, API thật + Postgres tạm (web-gate.sh với E2E_BOX_ON=1): hộp định kỳ nhiều món. Cờ `subscriptions.box_enabled` bật trong DB tạm.
 * Tạo hộp 2 món (giao kỳ đầu sau 3 ngày, COD nên không đụng Ví), xem danh sách có số tiền kỳ tới, tạm dừng, tiếp tục, bỏ kỳ, huỷ; một món bị từ chối.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;
const token = process.env.E2E_API_TOKEN ?? '';
const auth = { Authorization: `Bearer ${token}` };
const day = (offset: number) => new Date(Date.now() + 7 * 3600_000 + offset * 86_400_000).toISOString().slice(0, 10);

test.describe.configure({ mode: 'serial' });
test.describe('API E2E - Hộp định kỳ (Q-T14)', () => {
  let ids: string[] = [];
  let addressId = '';
  let boxId = '';
  const post = (request: APIRequestContext, p: string, data?: unknown) => request.post(`${API}${p}`, { headers: auth, data });

  test.beforeAll(async ({ request }) => {
    test.skip(!token, 'Cần E2E_API_TOKEN');
    test.skip(process.env.E2E_BOX_ON !== '1', 'Cờ hộp chỉ bật trong DB tạm khi chạy với E2E_BOX_ON=1');
    ids = await boxVariationIds();
    test.skip(ids.length < 2, 'Cần E2E_BOX_ON=1 và 2 biến thể còn hàng');
    const res = await post(request, '/me/addresses', {
      recipient: 'Khách E2E', phone: '0901234567', province: 'TP. Hồ Chí Minh', provinceCode: '84_VN79', district: 'Quận 1', districtCode: '84_VN79760', ward: 'Phường Bến Nghé', wardCode: '84_VN7926743', street: '1 Lê Lợi',
    });
    expect(res.status(), await res.text()).toBeLessThan(300);
    addressId = (await res.json()).id;
  });

  test('cấu hình công khai báo cờ hộp bật', async ({ request }) => {
    const res = await request.get(`${API}/config/public`);
    expect((await res.json()).subscriptionBoxEnabled).toBe(true);
  });

  test('một món bị từ chối (hộp cần từ 2 món)', async ({ request }) => {
    const res = await post(request, '/me/subscriptions/boxes', { items: [{ variationId: ids[0], quantity: 1 }], intervalWeeks: 4, addressId, paymentMethod: 'COD', startDate: day(3) });
    expect(res.status()).toBe(400);
  });

  test('tạo hộp 2 món, danh sách có tiền kỳ tới và phí giao ước tính', async ({ request }) => {
    const res = await post(request, '/me/subscriptions/boxes', { items: ids.map((variationId) => ({ variationId, quantity: 1 })), intervalWeeks: 4, addressId, paymentMethod: 'COD', startDate: day(3) });
    expect(res.status(), await res.text()).toBeLessThan(300);
    const list = await (await request.get(`${API}/me/subscriptions/boxes`, { headers: auth })).json();
    expect(list).toHaveLength(1);
    const box = list[0];
    boxId = box.id;
    expect(box).toMatchObject({ status: 'ACTIVE', intervalWeeks: 4, paymentMethod: 'COD', addressId });
    expect(box.items).toHaveLength(2);
    expect(box.cycleSubtotal).toBeGreaterThan(0);
    expect(box.cycleGoods).toBe(box.cycleSubtotal - box.cycleDiscount);
    expect(typeof box.estimatedShippingFee).toBe('number');
  });

  test('tạm dừng rồi tiếp tục', async ({ request }) => {
    expect((await post(request, `/me/subscriptions/boxes/${boxId}/status`, { status: 'PAUSED' })).status()).toBeLessThan(300);
    let box = (await (await request.get(`${API}/me/subscriptions/boxes`, { headers: auth })).json())[0];
    expect(box.status).toBe('PAUSED');
    expect((await post(request, `/me/subscriptions/boxes/${boxId}/status`, { status: 'ACTIVE' })).status()).toBeLessThan(300);
    box = (await (await request.get(`${API}/me/subscriptions/boxes`, { headers: auth })).json())[0];
    expect(box.status).toBe('ACTIVE');
  });

  test('bỏ kỳ này dời ngày giao; nextRunAt lệch bị 409', async ({ request }) => {
    const before = (await (await request.get(`${API}/me/subscriptions/boxes`, { headers: auth })).json())[0];
    expect((await post(request, `/me/subscriptions/boxes/${boxId}/skip`, { expectedNextRunAt: '2020-01-01T00:00:00.000Z' })).status()).toBe(409);
    expect((await post(request, `/me/subscriptions/boxes/${boxId}/skip`, { expectedNextRunAt: before.nextRunAt })).status()).toBeLessThan(300);
    const after = (await (await request.get(`${API}/me/subscriptions/boxes`, { headers: auth })).json())[0];
    expect(new Date(after.nextRunAt).getTime()).toBeGreaterThan(new Date(before.nextRunAt).getTime());
  });

  test('huỷ hộp: không còn trong danh sách', async ({ request }) => {
    expect((await post(request, `/me/subscriptions/boxes/${boxId}/status`, { status: 'CANCELLED' })).status()).toBeLessThan(300);
    expect(await (await request.get(`${API}/me/subscriptions/boxes`, { headers: auth })).json()).toEqual([]);
  });
});
