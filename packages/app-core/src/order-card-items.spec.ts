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

  it('phân loại dài: phần chữ nhập vào tên, dung tích ở cuối vẫn tách riêng', () => {
    expect(orderCardItems([item('Dầu Xả Visante', 'SUÔN MƯỢT BỒNG BỀNH - 100ml')]).lines[0]).toEqual({
      name: 'Dầu Xả Visante · SUÔN MƯỢT BỒNG BỀNH',
      note: '100ml',
      quantity: 1,
    });
    expect(orderCardItems([item('Hộp quà', 'Gói giấy hoa văn màu xanh lá')]).lines[0]).toEqual({
      name: 'Hộp quà · Gói giấy hoa văn màu xanh lá',
      note: '',
      quantity: 1,
    });
  });

  it('không nhắc dung tích hai lần, không lặp phân loại trùng tên món, không in "[object Object]"', () => {
    expect(orderCardItems([item('Nước giặt 500ml', '500ml')]).lines[0]).toEqual({ name: 'Nước giặt', note: '· 500ml', quantity: 1 });
    expect(orderCardItems([item('Khăn tre', 'Khăn tre')]).lines[0]).toEqual({ name: 'Khăn tre', note: '', quantity: 1 });
    expect(orderCardItems([item('Khăn tre', '[object Object]')]).lines[0]).toEqual({ name: 'Khăn tre', note: '', quantity: 1 });
  });

  it('đơn không có dòng nào', () => {
    expect(orderCardItems([])).toEqual({ lines: [], more: null });
  });
});
