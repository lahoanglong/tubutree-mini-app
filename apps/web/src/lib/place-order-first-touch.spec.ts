// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('./client-api', async (orig) => ({ ...(await orig<typeof import('./client-api')>()), apiFetch: m.apiFetch }));

import { FIRST_TOUCH_COOKIE } from './entry-source';
import { guestPlaceOrder, type GuestPlaceBody } from './guest-checkout/api';
import { placeOrder } from './shop-client';

const FT = { source: 'shopee', campaign: 'card-2612', at: '2026-12-20T00:00:00.000Z' };
const setCookie = (v: string) => {
  document.cookie = `${FIRST_TOUCH_COOKIE}=${encodeURIComponent(v)}; path=/`;
};
const guestBody: GuestPlaceBody = {
  lines: [{ variationId: 'v1', quantity: 1 }],
  address: { recipient: 'An', phone: '0912000000', province: 'HN', district: '', ward: 'BD', street: '1 A', provinceCode: 'p', districtCode: '', wardCode: 'w' },
  paymentMethod: 'COD',
  trackingKey: 'k',
  fillMs: 5000,
};
const userBody = { addressId: 'a1', paymentMethod: 'COD' };

const PATHS = [
  ['khách vãng lai', '/checkout/guest/orders', guestBody, () => guestPlaceOrder(guestBody, 'idem-1')],
  ['đã đăng nhập', '/checkout/place-order', userBody, () => placeOrder(userBody, 'idem-1')],
] as const;

describe.each(PATHS)('đặt đơn %s: nguồn chạm đầu đi kèm đơn', (_n, path, body, send) => {
  beforeEach(() => {
    m.apiFetch.mockReset().mockResolvedValue({});
  });
  afterEach(() => {
    document.cookie = `${FIRST_TOUCH_COOKIE}=; path=/; max-age=0`;
  });
  const sent = () => m.apiFetch.mock.calls.find((c) => c[0] === path)![1] as { body: Record<string, unknown>; headers: Record<string, string> };

  it('có cookie: gửi firstTouch, phần còn lại của đơn và khoá chống đặt trùng giữ nguyên', async () => {
    setCookie(JSON.stringify(FT));
    await send();
    expect(sent().body).toEqual({ ...body, firstTouch: FT });
    expect(sent().headers['Idempotency-Key']).toBe('idem-1');
    expect('firstTouch' in body).toBe(false);
  });

  it.each([
    ['không có cookie', null],
    ['cookie hỏng', '{hỏng'],
  ])('%s: không gửi trường này, đơn vẫn đi', async (_c, cookie) => {
    if (cookie) setCookie(cookie);
    await send();
    expect('firstTouch' in sent().body).toBe(false);
    expect(sent().body).toEqual(body);
  });
});
