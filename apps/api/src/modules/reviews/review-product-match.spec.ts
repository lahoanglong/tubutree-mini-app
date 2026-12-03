import { assessReviewProductMatch, reviewListingOptions } from './review-product-match';

const P = (productName: string, variantLabel: string | null, variationNames: string[] = []) => assessReviewProductMatch({ productName, variationNames, variantLabel });

describe('reviewListingOptions', () => {
  it('tách theo | và dấu phẩy, bỏ ô trống', () => {
    expect(reviewListingOptions('Cam,500ml|Bạc Hà,100ml| ')).toEqual(['Cam', '500ml', 'Bạc Hà', '100ml']);
    expect(reviewListingOptions(null)).toEqual([]);
    expect(reviewListingOptions('')).toEqual([]);
  });
});

describe('assessReviewProductMatch (W104: ảnh review gắn nhầm sản phẩm)', () => {
  it('không có phân loại hoặc phân loại chỉ là dung tích/quà/số lượng → ok', () => {
    expect(P('Nước rửa chén Fuwa3e 500ml', null).level).toBe('ok');
    expect(P('Nước giặt hương Cam Fuwa3e 500ml', '3 chai 500ml|Can 2L|500ml MỚI|100ml (3 chai)').level).toBe('ok');
    expect(P('Nước rửa chén Fuwa3e 100ml', '100ml (không bán)').level).toBe('ok');
    expect(P('Bánh mầm hạt yến mạch BH.NONG', 'Hộp 300g|Hộp 150g (10 gói)|5 gói lẻ (dùng thử)').level).toBe('ok');
  });

  it('tin gộp nhiều loại hàng (nước lau sàn nhưng có Vệ sinh bồn cầu, Ngâm rửa thực phẩm...) → multi, nêu các lựa chọn lạ', () => {
    const r = P('Nước lau sàn Sả chanh Fuwa3e 100ml', 'Ngâm Rửa Thực Phẩm|Vệ Sinh Bồn Cầu|Gel Rửa Chén Cho Máy|Giặt Cam|Giặt Bạc Hà|Nước Rửa Chén');
    expect(r.level).toBe('multi');
    expect(r.foreignOptions).toEqual(expect.arrayContaining(['Vệ Sinh Bồn Cầu', 'Giặt Cam']));
  });

  it('giặt Bạc hà 100ml nhưng tin có lau sàn, ngâm rửa → multi', () => {
    expect(P('Nước giặt hương Bạc hà Fuwa3e 100ml', 'Lau sàn sả chanh|Nước rửa chén|Gel rửa chén cho máy|Ngâm rửa thực phẩm').level).toBe('multi');
  });

  it('cùng dòng nhưng khác hương/loại (đồ lót nhưng tin bán giặt Cam/Bạc Hà; Bạc hà nhưng tin có Hương cam) → sibling', () => {
    expect(P('Nước giặt đồ lót Fuwa3e 500ml', 'Cam,500ml|Bạc Hà,500ml|Cam,100ml|Bạc Hà,100ml').level).toBe('sibling');
    expect(P('Nước giặt hương Bạc hà Fuwa3e 3,5L', 'Hương cam,Can 3.5L|Hương bạc hà,Can 3.5L').level).toBe('sibling');
    expect(P('Dầu ủ tóc PƠ LANG 50ml', 'Bơ bạc hà 300ml|Bơ Gừng mini 50ml|Bơ gừng 300ml').level).toBe('sibling');
  });

  it('phân loại trùng chính tên hoặc phân loại của sản phẩm → ok', () => {
    expect(P('Nước giặt hương Cam Fuwa3e 500ml', 'Cam,500ml').level).toBe('ok');
    expect(P('Dầu bơ tươi PƠ LANG 30ml/10ml', '30ml|10ml').level).toBe('ok');
    expect(P('Mặt nạ bơ tươi PƠ LANG', '1 mặt nạ|Combo 5 mặt nạ').level).toBe('ok');
    expect(P('Xịt thơm hương Xuân Fuwa3e 300ml', 'Hương Xuân|Hương Hạ', ['Hương Hạ']).level).toBe('ok');
  });

  it('chữ hoa/thường và dấu không ảnh hưởng', () => {
    expect(P('NƯỚC LAU SÀN SẢ CHANH FUWA3E 100ML', 'vệ sinh bồn cầu|ve sinh bon cau').level).toBe('multi');
  });
});
