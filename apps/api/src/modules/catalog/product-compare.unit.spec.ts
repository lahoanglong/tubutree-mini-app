import { roundUnitPrice as appRound } from '../../../../../packages/app-core/src/commerce/unit-price';
import { formatSize, measureOf, nameGroup, parseMeasure, roundUnitPrice, unitPriceOf } from './product-compare.unit';

describe('parseMeasure: tách dung tích/khối lượng từ tên', () => {
  it.each([
    ['3.8L', { unit: 'ml', qty: 3800 }],
    ['3,8 lít', { unit: 'ml', qty: 3800 }],
    ['500ml', { unit: 'ml', qty: 500 }],
    ['500 ML', { unit: 'ml', qty: 500 }],
    ['1kg', { unit: 'g', qty: 1000 }],
    ['250gr', { unit: 'g', qty: 250 }],
    ['250 gr', { unit: 'g', qty: 250 }],
    ['100 gram', { unit: 'g', qty: 100 }],
    ['5 lit', { unit: 'ml', qty: 5000 }],
    ['Nước rửa chén Fuwa3e 3.8L', { unit: 'ml', qty: 3800 }],
    ['Can 3.8L (3800ml)', { unit: 'ml', qty: 3800 }],
    ['1.000ml', { unit: 'ml', qty: 1000 }],
    ['0,5kg', { unit: 'g', qty: 500 }],
    ['Hộp 250g', { unit: 'g', qty: 250 }],
    ['Túi 1kg', { unit: 'g', qty: 1000 }],
    ['1 chai 500ml', { unit: 'ml', qty: 500 }],
    ['Bột giặt hộp 2.5kg', { unit: 'g', qty: 2500 }],
  ])('"%s"', (text, expected) => {
    expect(parseMeasure(text)).toEqual(expected);
  });

  it.each([
    ['2 x 500ml'],
    ['2x500ml'],
    ['500ml x 2'],
    ['Combo 3 chai 500ml'],
    ['combo 3'],
    ['Lốc 6 hộp 180ml'],
    ['Thùng 12 hộp 180ml'],
    ['Bộ 2 chai 500ml'],
    ['Hộp 10 gói 20g'],
    ['Cặp 2 chai'],
    ['Cặp dầu gội 500ml'],
    ['2 chai 500ml'],
    ['Set 3 hũ 250g'],
    ['Mùi sả'],
    [''],
    ['Fuwa3e'],
    ['Khăn 2 lớp'],
    ['10 gói'],
    ['500ml + 1L'],
    ['250g và 500ml'],
    ['0ml'],
  ])('"%s" → null', (text) => {
    expect(parseMeasure(text)).toBeNull();
  });
});

describe('measureOf: tên phân loại trước, tên sản phẩm sau', () => {
  it('phân loại ghi lượng thì dùng phân loại', () => {
    expect(measureOf('1L', 'Nước giặt 3.8L')).toEqual({ unit: 'ml', qty: 1000 });
  });

  it('phân loại không ghi lượng thì lấy từ tên sản phẩm', () => {
    expect(measureOf('Mùi sả', 'Nước giặt 3.8L')).toEqual({ unit: 'ml', qty: 3800 });
    expect(measureOf('', 'Bột giặt 1kg')).toEqual({ unit: 'g', qty: 1000 });
  });

  it('phân loại là gói nhiều món thì không lùi về tên sản phẩm', () => {
    expect(measureOf('Combo 2 chai', 'Nước rửa chén 500ml')).toBeNull();
    expect(measureOf('2 x 500ml', 'Nước rửa chén 500ml')).toBeNull();
    expect(measureOf('Cặp 2 chai', 'Nước giặt 3.8L')).toBeNull();
    expect(measureOf('Thùng 12 hộp', 'Sữa hạt 180ml')).toBeNull();
  });

  it('cả hai không ghi lượng thì null', () => {
    expect(measureOf('Mùi sả', 'Xà phòng thảo mộc')).toBeNull();
  });
});

describe('formatSize', () => {
  it.each([
    [{ unit: 'ml', qty: 3800 }, '3,8L'],
    [{ unit: 'ml', qty: 1000 }, '1L'],
    [{ unit: 'ml', qty: 1250 }, '1,25L'],
    [{ unit: 'ml', qty: 500 }, '500ml'],
    [{ unit: 'g', qty: 1000 }, '1kg'],
    [{ unit: 'g', qty: 1500 }, '1,5kg'],
    [{ unit: 'g', qty: 250 }, '250g'],
  ] as const)('%j → %s', (m, out) => {
    expect(formatSize(m)).toBe(out);
  });
});

describe('unitPriceOf', () => {
  it('giá trên 100ml làm tròn đồng', () => {
    expect(unitPriceOf(189_000, { unit: 'ml', qty: 3800 }, { unit: 'ml', qty: 500 })).toEqual({ per: '100ml', value: 5000 });
  });

  it('giá trên 100g', () => {
    expect(unitPriceOf(45_000, { unit: 'g', qty: 250 }, { unit: 'g', qty: 1000 })).toEqual({ per: '100g', value: 18_000 });
  });

  it('khác loại đơn vị với món đang xem, hay một bên không tách được → null', () => {
    expect(unitPriceOf(45_000, { unit: 'g', qty: 250 }, { unit: 'ml', qty: 500 })).toBeNull();
    expect(unitPriceOf(45_000, null, { unit: 'ml', qty: 500 })).toBeNull();
    expect(unitPriceOf(45_000, { unit: 'ml', qty: 500 }, null)).toBeNull();
  });
});

describe('nameGroup', () => {
  it.each([
    ['Nước rửa chén Fuwa3e 3.8L', 'Fuwa3e', 'nuoc rua chen'],
    ['Nước rửa chén sinh học hương sả', 'Ecocare', 'nuoc rua chen'],
    ['Nước giặt Ecocare hương quế', 'Ecocare', 'nuoc giat'],
    ['Nước giặt PƠ LANG 2L', 'PƠ LANG', 'nuoc giat'],
    ['Xà phòng 100g', 'X', 'xa phong'],
    ['NƯỚC  RỬA-CHÉN đậm đặc', 'Y', 'nuoc rua chen'],
  ])('"%s" (nhãn %s) → "%s"', (name, brand, group) => {
    expect(nameGroup(name, brand)).toBe(group);
  });

  it('tên mở đầu bằng nhãn → nhóm rỗng', () => {
    expect(nameGroup('Fuwa3e nước rửa chén', 'Fuwa3e')).toBe('');
    expect(nameGroup('Ecocare nước giặt', 'Ecocare')).toBe('');
  });

  // UX-14 (đợt 12/12): "Refill Nước rửa chén" và "Refill Nước rửa tay" cùng thành nhóm "refill nuoc rua", nên bảng so sánh đặt giá/100ml của nước rửa tay cạnh nước rửa chén.
  describe('UX-14: chữ bao bì đứng đầu (refill/combo/túi/can) không tạo nhóm', () => {
    it('"Refill Nước rửa chén" KHÁC nhóm "Refill Nước rửa tay" (gel, bọt)', () => {
      const chen = nameGroup('Refill Nước rửa chén Fuwa3e 10L', 'Fuwa3e');
      const tayGel = nameGroup('Refill Nước rửa tay Gel Fuwa3e 5L', 'Fuwa3e');
      const tayBot = nameGroup('Refill Nước rửa tay Bọt Fuwa3e 5L', 'Fuwa3e');
      expect(chen).toBe('nuoc rua chen');
      expect(tayGel).toBe('nuoc rua tay');
      expect(tayBot).toBe('nuoc rua tay');
      expect(chen).not.toBe(tayGel);
    });

    it('chai và túi refill cùng loại hàng vẫn cùng nhóm (so giá/100ml refill với chai là mục đích của bảng)', () => {
      expect(nameGroup('Nước rửa chén Fuwa3e 500ml', 'Fuwa3e')).toBe(nameGroup('Refill Nước rửa chén Fuwa3e 10L', 'Fuwa3e'));
    });

    it.each([
      ['Combo Nước rửa chén + nước rửa tay', 'nuoc rua chen'],
      ['Túi Refill Nước giặt 2L', 'nuoc giat'],
      ['Can Nước lau sàn 5L', 'nuoc lau san'],
      ['Refill Combo Túi Nước rửa tay', 'nuoc rua tay'],
      ['REFILL  nước giặt', 'nuoc giat'],
    ])('"%s" → "%s" (bỏ mọi chữ bao bì đứng đầu)', (name, group) => {
      expect(nameGroup(name, 'Fuwa3e')).toBe(group);
    });

    // Opus L12-08 LOW: foldVietnamese đưa "Cân/Cần/Căn" về "can": chỉ từ "Can" đúng (không dấu) mới là chữ bao bì.
    it.each([
      ['Cân điện tử nhà bếp', 'can dien tu'],
      ['Cần câu cá', 'can cau ca'],
      ['Căn hộ nghỉ dưỡng', 'can ho nghi'],
      ['CÂN sức khoẻ', 'can suc khoe'],
    ])('"%s" KHÔNG bị cắt chữ đầu (không phải "Can" bao bì) → "%s"', (name, group) => {
      expect(nameGroup(name, 'Fuwa3e')).toBe(group);
    });

    it('"Can"/"CAN" không dấu và "Túi"/"TÚI"/"Tui" vẫn là chữ bao bì', () => {
      expect(nameGroup('Can nhựa Nước lau sàn 5L', 'Fuwa3e')).toBe('nhua nuoc lau');
      expect(nameGroup('CAN Nước lau sàn 5L', 'Fuwa3e')).toBe('nuoc lau san');
      expect(nameGroup('TÚI Nước giặt 2L', 'Fuwa3e')).toBe('nuoc giat');
      expect(nameGroup('Tui Nước giặt 2L', 'Fuwa3e')).toBe('nuoc giat');
    });

    it('chỉ bỏ chữ bao bì ĐỨNG ĐẦU: nằm giữa tên thì giữ ("Nước giặt refill" giữ "nuoc giat refill")', () => {
      expect(nameGroup('Nước giặt refill 2L', 'Fuwa3e')).toBe('nuoc giat refill');
    });

    it('tên chỉ có chữ bao bì → nhóm rỗng (không đủ dữ kiện để so)', () => {
      expect(nameGroup('Refill 10L', 'Fuwa3e')).toBe('');
      expect(nameGroup('Combo', 'Fuwa3e')).toBe('');
    });
  });

  it('nhãn viết liền trong tên vẫn dừng nhóm', () => {
    expect(nameGroup('Nước giặt Polang 2L', 'PƠ LANG')).toBe('nuoc giat');
  });
});

describe('roundUnitPrice: bảng so sánh cỡ và dòng giá theo đơn vị cùng một số (tubu-w6-01 P2-7)', () => {
  it('13.571đ/100ml ghi 13.600đ như dòng dưới giá, không ghi hai số', () => {
    expect(unitPriceOf(95_000, { unit: 'ml', qty: 700 }, { unit: 'ml', qty: 700 })).toEqual({ per: '100ml', value: 13_600 });
    expect(roundUnitPrice(13_571.43)).toBe(13_600);
    expect(roundUnitPrice(456.4)).toBe(460);
    expect(roundUnitPrice(42.4)).toBe(42);
    expect(roundUnitPrice(0.2)).toBe(1);
  });

  it('cùng luật với app-core trên mọi mức giá', () => {
    for (let v = 0.5; v < 300_000; v = v * 1.37 + 0.73) expect(roundUnitPrice(v)).toBe(appRound(v));
  });
});
