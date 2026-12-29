import { describe, expect, it } from 'vitest';
import { orderCardItems } from './order-card-items';

const item = (productName: string, variationName: string | null, quantity = 1) => ({ productName, variationName, quantity });

describe('orderCardItems', () => {
  it('kê từng món kèm phân loại và số lượng', () => {
    expect(orderCardItems([item('Nước rửa chén', 'Chanh', 2), item('Xà phòng', '')])).toEqual({
      lines: [
        { name: 'Nước rửa chén', note: '· Chanh', quantity: 2 },
        { name: 'Xà phòng', note: '', quantity: 1 },
      ],
      more: null,
    });
  });

  it('tối đa 2 món rồi "+n món", n là số món chưa kê', () => {
    const items = ['A', 'B', 'C', 'D'].map((n) => item(n, '', 5));
    expect(orderCardItems(items.slice(0, 2)).more).toBeNull();
    expect(orderCardItems(items.slice(0, 3)).more).toBe('+1 món');
    expect(orderCardItems(items).more).toBe('+2 món');
    expect(orderCardItems(items).lines.map((l) => l.name)).toEqual(['A', 'B']);
  });

  it.each([
    ['Bọt tắm gội cho bé Pineboo 500ml', 'Bọt tắm gội cho bé Pineboo', '500ml'],
    ['Nước giặt cho bé Pineboo 2,1L', 'Nước giặt cho bé Pineboo', '2,1L'],
    ['Cà Phê Sữa Dừa Hòa Tan KAFEDUA 16g x 10 Gói', 'Cà Phê Sữa Dừa Hòa Tan KAFEDUA', '16g x 10 Gói'],
    ['Nước giặt Pơ Lang 3 x 500ml', 'Nước giặt Pơ Lang', '3 x 500ml'],
  ])('phân loại không tên: dung tích ở cuối "%s" tách ra để không bị cắt', (full, name, note) => {
    expect(orderCardItems([item(full, null)]).lines[0]).toEqual({ name, note, quantity: 1 });
  });

  it.each(['Gà ta 0.7-0.9kg', 'Sữa Hạt Gạo Lứt 400g gồm 18 loại hạt', '500ml', 'Son dưỡng bơ tươi A08'])('không đoán, giữ nguyên tên: "%s"', (full) => {
    expect(orderCardItems([item(full, '')]).lines[0]).toEqual({ name: full, note: '', quantity: 1 });
  });

  it('phân loại dài xuống dòng riêng: hai loại của cùng một món không hiện giống nhau', () => {
    const name = 'Sữa Rửa Mặt Tạo Bọt VISANTE';
    expect(orderCardItems([item(name, 'DA KHÔ,CHỐNG LÃO HÓA - 30ml'), item(name, 'SUÔN MƯỢT BỒNG BỀNH - 30ml')]).lines).toEqual([
      { name, note: '', detail: 'DA KHÔ,CHỐNG LÃO HÓA - 30ml', quantity: 1 },
      { name, note: '', detail: 'SUÔN MƯỢT BỒNG BỀNH - 30ml', quantity: 1 },
    ]);
  });

  it.each([
    ['Nước mùi già PƠ LANG 160ml', '1 chai', 'Nước mùi già PƠ LANG', '160ml · 1 chai'],
    ['Dầu gội thảo dược PƠ LANG 300g', 'BẠC HÀ', 'Dầu gội thảo dược PƠ LANG', '300g · BẠC HÀ'],
    ['Bột hạt củ quả BH.NONG - Lon 400g', 'Vị đường hoa dừa', 'Bột hạt củ quả BH.NONG - Lon', '400g · Vị đường hoa dừa'],
    ['Nước rửa chén 500ml', 'Chai 1L', 'Nước rửa chén 500ml', '· Chai 1L'],
  ])('dung tích ở tên "%s" vẫn hiện khi có phân loại "%s"; phân loại đã ghi dung tích thì chỉ theo phân loại', (full, label, name, note) => {
    expect(orderCardItems([item(full, label)]).lines[0]).toEqual({ name, note, quantity: 1 });
  });

  it('không nhắc dung tích hai lần, không lặp phân loại trùng tên món, không in "[object Object]"', () => {
    expect(orderCardItems([item('Nước giặt 500ml', '500ml')]).lines[0]).toEqual({ name: 'Nước giặt', note: '· 500ml', quantity: 1 });
    expect(orderCardItems([item('Khăn tre', 'Khăn tre')]).lines[0]).toEqual({ name: 'Khăn tre', note: '', quantity: 1 });
    expect(orderCardItems([item('Khăn tre', '[object Object]')]).lines[0]).toEqual({ name: 'Khăn tre', note: '', quantity: 1 });
  });

  it.each([
    ['Tinh dầu sả', 'tinh dầu SẢ'],
    ['Quà tặng sự kiện: Hoa ly trắng', 'Hoa ly trắng'],
  ])('phân loại trùng tên món "%s" khi khác chữ hoa hoặc ở dòng quà: tên hiện một lần', (full, label) => {
    expect(orderCardItems([item(full, label)]).lines[0]).toEqual({ name: full, note: '', quantity: 1 });
  });

  it('đơn không có dòng nào', () => {
    expect(orderCardItems([])).toEqual({ lines: [], more: null });
  });
});
