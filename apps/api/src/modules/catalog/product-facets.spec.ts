import { facetLabel, foldFacetText, parseFacetList, productFacetKeys, PRODUCT_FACETS } from '@tubutree/shared-types';

const keys = (name: string, variations: string[] = []) => productFacetKeys([name, ...variations].join(' '));

describe('foldFacetText', () => {
  it('bỏ dấu, hạ chữ, thay ký tự lạ bằng khoảng trắng', () => {
    expect(foldFacetText('Hương Sả-Chanh!  Đậm')).toBe('huong sa chanh dam');
    expect(foldFacetText('')).toBe('');
  });
});

describe('productFacetKeys: công dụng từ tên sản phẩm thật của catalog', () => {
  it.each([
    ['Nước giặt hương Cam Fuwa3e 500ml', ['giat']],
    ['Refill nước giặt Bạc hà Fuwa3e 10L', ['giat']],
    ['Nước rửa chén Fuwa3e 500ml', ['rua-chen']],
    ['Nước ngâm rửa thực phẩm Fuwa3e 3,8L', ['rua-chen']],
    ['Nước lau sàn Sả chanh Fuwa3e 1L', ['lau-don']],
    ['Vệ sinh nhà tắm và toilet Fuwa3e 500ml', ['lau-don']],
    ['Nước rửa tay dạng Bọt Fuwa3e 300ml', ['rua-tay']],
    ['Bọt rửa tay cho bé Pineboo 300ml', ['rua-tay', 'be']],
    ['Dầu gội thảo dược PƠ LANG 300g', ['toc']],
    ['Sữa rửa mặt tạo bọt Pơ Lang 30ml', ['da']],
    ['Gel tắm khổ qua + nha đam FUSE Lab 50g', ['da']],
    ['Granola mix trái cây sấy BH.NONG - Lon 450g', ['an-uong']],
    ['Cà Phê Muối C&Sea Đậm Đà Thơm Béo', ['an-uong']],
    ['Nước Đông Trùng Hạ Thảo HECTOR Lite', ['suc-khoe']],
  ])('%s', (name, use) => {
    expect(keys(name).use).toEqual(expect.arrayContaining(use));
    expect(keys(name).use).toHaveLength(use.length);
  });

  it('khớp nguyên từ: "cam kết" không phải mùi cam, "quê" không phải quế', () => {
    expect(keys('Nước giặt Cam kết chất lượng').scent).not.toContain('cam');
    expect(keys('Nước lau sàn hương quê nhà').scent).not.toContain('que');
  });
});

describe('productFacetKeys: mùi hương', () => {
  it('lấy từ tên và từ tên phân loại', () => {
    expect(keys('Nước giặt hương Cam Fuwa3e 500ml').scent).toEqual(['cam']);
    expect(keys('Nước lau sàn Sả chanh Fuwa3e 1L').scent).toEqual(['sa-chanh']);
    expect(keys('Dầu gội Fuselab 500g', ['Hương thảo', 'Hoa cam']).scent.sort()).toEqual(['cam', 'huong-thao']);
    expect(keys('Dầu gội thảo dược PƠ LANG 300g', ['GỪNG BƯỞI', 'BẠC HÀ']).scent.sort()).toEqual(['bac-ha', 'buoi', 'gung']);
  });
  it('thực phẩm và thực phẩm chức năng không có mùi hương (gừng, nghệ là nguyên liệu)', () => {
    expect(keys('Viên ngậm gừng núi tươi Bh.nong 70g').scent).toEqual([]);
    expect(keys('Đường hoa dừa Organic Sokfarm 160g').scent).toEqual([]);
  });
});

describe('parseFacetList', () => {
  it('chỉ nhận khoá có thật của đúng nhóm, bỏ trùng và khoảng trắng, giữ thứ tự khai báo', () => {
    expect(parseFacetList('use', ' rua-tay, giat ,giat,xyz,')).toEqual(['giat', 'rua-tay']);
    expect(parseFacetList('scent', 'giat,cam')).toEqual(['cam']);
    expect(parseFacetList('use', '')).toEqual([]);
    expect(parseFacetList('use', undefined)).toEqual([]);
    expect(parseFacetList('use', 'GIAT')).toEqual(['giat']);
  });
});

describe('PRODUCT_FACETS', () => {
  it('khoá không trùng trong cùng nhóm, đều ASCII viết thường, từ khoá đã bỏ dấu', () => {
    for (const kind of ['use', 'scent'] as const) {
      const ks = PRODUCT_FACETS.filter((f) => f.kind === kind).map((f) => f.key);
      expect(new Set(ks).size).toBe(ks.length);
    }
    for (const f of PRODUCT_FACETS) {
      expect(f.key).toMatch(/^[a-z-]+$/);
      for (const k of f.keywords) expect(foldFacetText(k)).toBe(k);
      expect(facetLabel(f.kind, f.key)).toBe(f.label);
    }
  });
});
