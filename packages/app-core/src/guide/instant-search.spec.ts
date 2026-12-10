import { describe, expect, it } from 'vitest';
import { foldGuideText, instantGuideMatches } from './instant-search';

const a = [
  { title: 'Cách rửa rau củ sạch thuốc', description: 'Ngâm nước muối loãng', topic: { name: 'Bếp sạch' } },
  { title: 'Nước giặt hữu cơ', description: 'Chọn nước giặt cho da nhạy cảm', topic: { name: 'Giặt giũ' } },
  { title: 'Đồ dùng không rác', description: null, topic: null },
];

describe('tìm tức thì Cẩm nang', () => {
  it('bỏ dấu, kể cả đ/Đ, và không phân biệt hoa thường', () => {
    expect(foldGuideText('Đồ DÙNG Rửa Rau')).toBe('do dung rua rau');
  });
  it('gõ không dấu vẫn ra bài có dấu', () => {
    expect(instantGuideMatches(a, 'rua rau').map((x) => x.title)).toEqual(['Cách rửa rau củ sạch thuốc']);
    expect(instantGuideMatches(a, 'do dung')).toHaveLength(1);
  });
  it('gõ có dấu cũng ra', () => {
    expect(instantGuideMatches(a, 'nước giặt')).toHaveLength(1);
  });
  it('khớp mô tả và tên chủ đề', () => {
    expect(instantGuideMatches(a, 'nhay cam')).toHaveLength(1);
    expect(instantGuideMatches(a, 'bep sach')).toHaveLength(1);
  });
  it('mọi từ phải khớp (và, không phải hoặc)', () => {
    expect(instantGuideMatches(a, 'rua giat')).toEqual([]);
  });
  it('ô trống hoặc chỉ khoảng trắng: nguyên danh sách, giữ thứ tự', () => {
    expect(instantGuideMatches(a, '')).toEqual(a);
    expect(instantGuideMatches(a, '   ')).toEqual(a);
  });
  it('không khớp gì: rỗng, bài thiếu mô tả/chủ đề không ném', () => {
    expect(instantGuideMatches(a, 'zzz')).toEqual([]);
  });
});
