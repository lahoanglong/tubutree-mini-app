import { test, expect } from '@playwright/test';
import { seedMerchantWorld, type MerchantWorld } from './support/merchant-portal-db';

/**
 * Q-T15, API thật + Postgres tạm: cổng /merchant của gian đối tác tự giao. Chủ gian A đi hết luồng nhận đơn, đóng gói, giao, đã giao; huỷ có lý do;
 * không thấy và không đụng được đơn của gian B; khách thường bị chặn khỏi cổng.
 */
const API = `http://localhost:${process.env.E2E_API_PORT}/api`;

test.describe.configure({ mode: 'serial' });
test.describe('API E2E - Cổng đối tác /merchant (Q-T15)', () => {
  let w: MerchantWorld | null = null;
  const h = (t: string) => ({ Authorization: `Bearer ${t}` });

  test.beforeAll(async () => {
    w = await seedMerchantWorld();
    test.skip(!w, 'Cần DB tạm và khoá JWT');
  });

  test('chủ A chỉ thấy 2 đơn của gian mình', async ({ request }) => {
    const res = await request.get(`${API}/merchant/fulfil-orders`, { headers: h(w!.tokenA) });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.data.map((o: { id: string }) => o.id).sort()).toEqual([...w!.orderA].sort());
    expect(body.data.some((o: { id: string }) => o.id === w!.orderB)).toBe(false);
  });

  test('chủ A không đụng được đơn của B (404), chủ B không đụng đơn của A', async ({ request }) => {
    for (const act of ['accept', 'pack', 'deliver']) {
      const res = await request.post(`${API}/merchant/fulfil-orders/${w!.orderB}/${act}`, { headers: h(w!.tokenA), data: {} });
      expect(res.status(), act).toBe(404);
    }
    const res = await request.post(`${API}/merchant/fulfil-orders/${w!.orderA[0]}/cancel`, { headers: h(w!.tokenB), data: { reason: 'thử' } });
    expect(res.status()).toBe(404);
  });

  test('khách thường bị chặn khỏi cổng', async ({ request }) => {
    const res = await request.get(`${API}/merchant/fulfil-orders`, { headers: h(w!.customerToken) });
    expect(res.status()).toBe(403);
  });

  test('luồng: nhận đơn, đóng gói, giao cần mã vận đơn, đã giao; không nhảy cóc', async ({ request }) => {
    const id = w!.orderA[0];
    const post = (act: string, data: unknown = {}) => request.post(`${API}/merchant/fulfil-orders/${id}/${act}`, { headers: h(w!.tokenA), data });
    expect((await post('deliver')).status(), 'chưa giao mà báo đã giao').toBe(400);
    expect((await post('accept')).status()).toBeLessThan(300);
    expect((await post('pack')).status()).toBeLessThan(300);
    expect((await post('ship', { carrier: '', trackingCode: '' })).status(), 'thiếu mã vận đơn').toBeGreaterThanOrEqual(400);
    const ship = await post('ship', { carrier: 'GHN', trackingCode: 'E2ET15001' });
    expect(ship.status(), await ship.text()).toBeLessThan(300);
    expect((await ship.json()).status).toBe('SHIPPING');
    expect((await post('cancel', { reason: 'muộn rồi' })).status(), 'đã gửi thì không huỷ thường').toBe(400);
    const done = await post('deliver');
    expect(done.status()).toBeLessThan(300);
    expect((await done.json()).status).toBe('DELIVERED');
  });

  test('huỷ cần lý do; huỷ có lý do thì đơn CANCELLED', async ({ request }) => {
    const id = w!.orderA[1];
    const url = `${API}/merchant/fulfil-orders/${id}/cancel`;
    expect((await request.post(url, { headers: h(w!.tokenA), data: { reason: '   ' } })).status()).toBe(400);
    const res = await request.post(url, { headers: h(w!.tokenA), data: { reason: 'Hết hàng' } });
    expect(res.status(), await res.text()).toBeLessThan(300);
    expect((await res.json()).status).toBe('CANCELLED');
    expect((await request.post(url, { headers: h(w!.tokenA), data: { reason: 'Hết hàng' } })).status(), 'huỷ lần hai').toBe(409);
  });
});
