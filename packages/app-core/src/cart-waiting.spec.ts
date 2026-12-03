import { describe, expect, it } from 'vitest';
import type { CartWaitingCard } from '@tubutree/shared-types';
import { fakeHttp } from './api/fake-http';
import { CART_WAITING_COPY, CART_WAITING_KEY, cartWaitingQuery, fetchCartWaiting } from './cart-waiting';

const CARD: CartWaitingCard = { itemCount: 3, names: ['Dầu gội', 'Nước rửa chén'], since: '2026-12-03T03:00:00.000Z' };

describe('cart-waiting (thẻ giỏ đang chờ trong hộp thông báo)', () => {
  it('đọc GET /cart/waiting và trả thẻ', async () => {
    const { http, calls } = fakeHttp(() => ({ card: CARD }));
    expect(await fetchCartWaiting(http)).toEqual(CARD);
    expect(calls.map((c) => [c.method, c.path])).toEqual([['get', '/cart/waiting']]);
  });

  it('cờ tắt (card null), thân rỗng hoặc lạ, số món không hợp lệ: không có thẻ', async () => {
    expect(await fetchCartWaiting(fakeHttp(() => ({ card: null })).http)).toBeNull();
    expect(await fetchCartWaiting(fakeHttp(() => null).http)).toBeNull();
    expect(await fetchCartWaiting(fakeHttp(() => ({})).http)).toBeNull();
    expect(await fetchCartWaiting(fakeHttp(() => ({ card: { ...CARD, itemCount: 0 } })).http)).toBeNull();
    expect(await fetchCartWaiting(fakeHttp(() => ({ card: { ...CARD, itemCount: 'x' } })).http)).toBeNull();
    expect(await fetchCartWaiting(fakeHttp(() => ({ card: { ...CARD, names: 'x' } })).http)).toBeNull();
  });

  it('API cũ (404) hay lỗi mạng: không có thẻ, không ném lỗi ra trang thông báo', async () => {
    const boom = fakeHttp(() => {
      throw new Error('404');
    }).http;
    expect(await fetchCartWaiting(boom)).toBeNull();
  });

  it('khoá query riêng (không đụng ["cart"] nên thêm/sửa giỏ không làm nháy thẻ); chữ dòng phụ nêu số món và tên', () => {
    expect(CART_WAITING_KEY).toEqual(['cart-waiting']);
    expect(cartWaitingQuery(fakeHttp().http).queryKey).toEqual(['cart-waiting']);
    expect(CART_WAITING_COPY.sub(CARD)).toBe('Giỏ còn 3 món: Dầu gội, Nước rửa chén và 1 món khác.');
    expect(CART_WAITING_COPY.sub({ itemCount: 2, names: ['Dầu gội', 'Nước rửa chén'] })).toBe('Giỏ còn 2 món: Dầu gội, Nước rửa chén.');
    expect(CART_WAITING_COPY.sub({ itemCount: 1, names: [] })).toBe('Giỏ còn 1 món.');
  });
});
