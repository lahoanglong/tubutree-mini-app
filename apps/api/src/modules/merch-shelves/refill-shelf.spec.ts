import { orderRefillShelf } from './refill-shelf';

const card = (id: string, name: string, inStock = true, sold = 0) => ({ id, name, inStock, sold });
const ids = (l: { id: string }[]) => l.map((x) => x.id);

describe('orderRefillShelf', () => {
  it('can 10L đứng trước, trong cùng nhóm thì bán nhiều trước', () => {
    const rows = [card('a', 'Refill Nước rửa chén Fuwa3e 3,8L', true, 99), card('b', 'Refill Nước giặt Fuwa3e 10L', true, 1), card('c', 'Refill Lau sàn Fuwa3e 10L', true, 5)];
    expect(ids(orderRefillShelf(rows, []))).toEqual(['c', 'b', 'a']);
  });

  it('món ghim đứng đầu theo thứ tự ghim; hết hàng xuống cuối kể cả khi được ghim', () => {
    const rows = [card('a', 'Refill A 10L', true, 9), card('b', 'Refill B 500ml'), card('c', 'Refill C 10L', false, 50), card('d', 'Refill D 1L')];
    expect(ids(orderRefillShelf(rows, ['c', 'd', 'b']))).toEqual(['d', 'b', 'a', 'c']);
  });

  it('không đổi mảng vào', () => {
    const rows = [card('a', 'Refill A 1L'), card('b', 'Refill B 10L')];
    orderRefillShelf(rows, []);
    expect(ids(rows)).toEqual(['a', 'b']);
  });
});
