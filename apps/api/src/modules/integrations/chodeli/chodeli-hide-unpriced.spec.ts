import { readErpPrices } from './chodeli-hide-unpriced';

const id = (n: number) => `cmitan149${String(n).padStart(8, '0')}`;
const LE = 'cmitan149abcdefgh';
const catalog = (n = 540, extra: unknown[] = [], branch = 'HCM') => ({ branch, items: [...Array.from({ length: n }, (_, i) => ({ sku: id(i), price: 10_000 + i })), ...extra] });
const menu = (n = 600, extra: unknown[] = [], over: object = {}) => ({
  branch: { code: 'HCM' }, source: 'DAILY', items: [...Array.from({ length: n }, (_, i) => ({ id: id(i), price: 9_000 + i })), ...extra], ...over,
});

describe('đọc giá ERP trước khi ẩn món', () => {
  it('món có giá ngày mà chưa bật bán lẻ vẫn tính là có giá', () => {
    const erp = readErpPrices(catalog(), menu(600, [{ id: LE, price: 45_000 }]));
    expect(erp.priced.get('ABCDEFGH')).toBe(45_000);
    expect(erp.retail.has('ABCDEFGH')).toBe(false);
  });

  it('món chỉ có ở bảng bán lẻ (hàng Mua hộ) cũng tính là có giá; có ở cả hai thì lấy giá bán lẻ', () => {
    const erp = readErpPrices(catalog(540, [{ sku: LE, price: 47_000 }]), menu());
    expect([erp.priced.get('ABCDEFGH'), erp.priced.get('00000003')]).toEqual([47_000, 10_003]);
  });

  it.each([0, '45000', 45_000.5, null])('dòng có mã mà giá hỏng (%p): báo không đọc được, không coi là không có giá', (price) => {
    for (const erp of [readErpPrices(catalog(540, [{ sku: LE, price }]), menu()), readErpPrices(catalog(), menu(600, [{ id: LE, price }]))]) {
      expect([erp.unreadable.has('ABCDEFGH'), erp.priced.has('ABCDEFGH')]).toEqual([true, false]);
    }
  });

  it.each<[string, unknown, unknown]>([
    ['bảng bán lẻ trống', catalog(0), menu()],
    ['bảng bán lẻ cụt', catalog(300), menu()],
    ['bảng bán lẻ có dòng thiếu mã', catalog(600, [{ price: 5_000 }]), menu()],
    ['bảng bán lẻ của chi nhánh khác', catalog(540, [], 'HN'), menu()],
    ['bảng bán lẻ là câu báo lỗi', { error: 'x' }, menu()],
    ['bảng giá ngày cụt', catalog(), menu(300)],
    ['bảng giá ngày có dòng thiếu mã', catalog(), menu(700, [{ price: 5_000 }])],
    ['bảng giá ngày của chi nhánh khác', catalog(), menu(600, [], { branch: { code: 'HN' } })],
    ['bảng giá ngày là câu báo lỗi', catalog(), { error: 'x' }],
  ])('%s: ném, không coi là không có giá', (_name, c, m) => {
    expect(() => readErpPrices(c, m)).toThrow();
  });
});
