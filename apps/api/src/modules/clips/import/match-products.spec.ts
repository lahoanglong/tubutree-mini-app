import { suggestProducts } from './match-products';

const P = (id: string, name: string, brand: string | null) => ({ id, name, brand });

describe('suggestProducts', () => {
  it('khớp thương hiệu và ít nhất một từ có nghĩa của tên sản phẩm', () => {
    expect(
      suggestProducts('Pineboo tắm bé mùa lạnh', [P('p1', 'Sữa tắm bé Pineboo', 'Pineboo'), P('p2', 'Nước rửa chén', 'Fuwa3e')]),
    ).toEqual(['p1']);
  });

  it('chỉ có thương hiệu, không trùng từ nào của tên → không gợi ý', () => {
    expect(suggestProducts('Pineboo giảm giá sốc', [P('p1', 'Sữa tắm bé Pineboo', 'Pineboo')])).toEqual([]);
  });

  it('chỉ trùng từ của tên nhưng sai thương hiệu → không gợi ý', () => {
    expect(suggestProducts('Cách chọn nước rửa chén', [P('p2', 'Nước rửa chén', 'Fuwa3e')])).toEqual([]);
  });

  it('bỏ dấu và không phân biệt hoa thường ở cả hai phía', () => {
    expect(suggestProducts('PINEBOO TAM BE', [P('p1', 'Sữa Tắm Bé Pineboo', 'PINEBOO')])).toEqual(['p1']);
    expect(suggestProducts('Fuwa3e rửa chén mùa Tết', [P('p2', 'Nước rửa chén Fuwa3e', 'Fuwa3e')])).toEqual(['p2']);
  });

  it('chữ đ được coi là d', () => {
    expect(suggestProducts('Đồ chơi Pineboo cho bé', [P('p1', 'Do choi go Pineboo', 'Pineboo')])).toEqual(['p1']);
  });

  it('thương hiệu phải là nguyên từ, không khớp một đoạn của từ khác', () => {
    expect(suggestProducts('Pineboo tắm bé', [P('p1', 'Sữa tắm bé Pine', 'Pine')])).toEqual([]);
  });

  it('thương hiệu null hoặc rỗng → không gợi ý', () => {
    expect(suggestProducts('Sữa tắm bé', [P('p1', 'Sữa tắm bé', null), P('p2', 'Sữa tắm bé', '  ')])).toEqual([]);
  });

  it('từ chung (số, đơn vị, từ nối) không đủ để khớp', () => {
    expect(suggestProducts('Pineboo và 500ml cho gia đình', [P('p1', 'Pineboo 500ml cho và', 'Pineboo')])).toEqual([]);
  });

  it('tối đa 3, xếp theo số từ trùng giảm dần, hoà thì giữ thứ tự danh sách', () => {
    const products = [
      P('a', 'Sữa tắm bé', 'Pineboo'),
      P('b', 'Dầu gội bé', 'Pineboo'),
      P('c', 'Sữa tắm gội mùa lạnh', 'Pineboo'),
      P('d', 'Kem dưỡng bé mùa lạnh', 'Pineboo'),
      P('e', 'Phấn rôm', 'Pineboo'),
    ];
    // tiêu đề trùng: a = tam + be (2), b = goi + be (2), c = tam + goi + mua + lanh (4), d = be + mua + lanh (3), e = 0
    expect(suggestProducts('Pineboo tắm gội bé mùa lạnh', products)).toEqual(['c', 'd', 'a']);
  });

  it('không lặp id và danh sách rỗng cho kết quả rỗng', () => {
    expect(suggestProducts('Pineboo tắm bé', [])).toEqual([]);
    expect(suggestProducts('', [P('p1', 'Sữa tắm bé Pineboo', 'Pineboo')])).toEqual([]);
    expect(suggestProducts('Pineboo tắm bé', [P('p1', 'Sữa tắm bé Pineboo', 'Pineboo'), P('p1', 'Sữa tắm bé Pineboo', 'Pineboo')])).toEqual(['p1']);
  });
});
