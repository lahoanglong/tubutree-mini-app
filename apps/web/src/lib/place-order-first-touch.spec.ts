// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('./client-api', async (orig) => ({ ...(await orig<typeof import('./client-api')>()), apiFetch: m.apiFetch }));

import { FIRST_TOUCH_COOKIE } from './entry-source';
import { guestPlaceOrder, type GuestPlaceBody } from './guest-checkout/api';
import { captureSellerLink } from './seller-link';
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
    localStorage.clear();
  });
  const sent = () => m.apiFetch.mock.calls.find((c) => c[0] === path)![1] as { body: Record<string, unknown>; headers: Record<string, string> };

  it('có cookie: gửi firstTouch, phần còn lại của đơn và khoá chống đặt trùng giữ nguyên', async () => {
    setCookie(JSON.stringify(FT));
    await send();
    expect(sent().body).toEqual({ ...body, firstTouch: FT });
    expect(sent().headers['Idempotency-Key']).toBe('idem-1');
    expect('firstTouch' in body).toBe(false);
  });

  const rejected = (message: string, status = 400) => Object.assign(new Error(message), { status });

  it('API cũ từ chối trường lạ: gửi lại đúng một lần không kèm nguồn, cùng khoá chống đặt trùng', async () => {
    setCookie(JSON.stringify(FT));
    m.apiFetch.mockRejectedValueOnce(rejected('Không nhận trường «firstTouch».'));
    await send();
    const calls = m.apiFetch.mock.calls.filter((c) => c[0] === path);
    expect(calls.map((c) => c[1].body)).toEqual([{ ...body, firstTouch: FT }, body]);
    expect(calls.map((c) => c[1].headers['Idempotency-Key'])).toEqual(['idem-1', 'idem-1']);
  });

  it.each([
    ['400 vì lý do khác', rejected('Chưa chọn sản phẩm để thanh toán.')],
    ['lỗi máy chủ', rejected('firstTouch', 500)],
  ])('%s: báo lỗi ngay, không gửi lại', async (_c, err) => {
    setCookie(JSON.stringify(FT));
    m.apiFetch.mockRejectedValueOnce(err);
    await expect(send()).rejects.toBe(err);
    expect(m.apiFetch.mock.calls.filter((c) => c[0] === path)).toHaveLength(1);
  });

  it.each([
    ['còn chạm đầu', JSON.stringify(FT), { ...FT, link: 'ban-zalo-a' }],
    ['chạm đầu đã hết hạn', null, { link: 'ban-zalo-a' }],
  ])('đang nhớ link gửi tay, %s: gửi kèm link, không đổi nguồn chạm đầu', async (_c, cookie, want) => {
    if (cookie) setCookie(cookie);
    captureSellerLink('?src=zalo&utm_campaign=ban-zalo-a');
    await send();
    expect(sent().body).toEqual({ ...body, firstTouch: want });
  });

  it('chỉ có link gửi tay mà API cũ từ chối: vẫn đặt được đơn', async () => {
    captureSellerLink('?utm_campaign=ban-zalo-a');
    m.apiFetch.mockRejectedValueOnce(rejected('Không nhận trường «firstTouch».'));
    await send();
    expect(m.apiFetch.mock.calls.filter((c) => c[0] === path).map((c) => c[1].body)).toEqual([{ ...body, firstTouch: { link: 'ban-zalo-a' } }, body]);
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
