import { comboFits, GIFT_BUDGET_RANGE, type GiftCandidate } from './gift-ai-combo';
import { buildTetGiftSets, isTetGiftProduct, tetGiftKind } from './tet-gift-sets';

const ROWS: [name: string, brand: string, price: number, categoryIds: string[]][] = [
  ['[CHO BÉ] Mật cô đặc Sokfarm 250g', 'Sokfarm', 132_000, ['cat-baby', 'cat-food']],
  ['Nước uống mật hoa dừa tươi Sokfarm 330ml', 'Sokfarm', 40_000, ['cat-coffee']],
  ['Cà Phê Sầu Riêng Thơm Béo DURICA Le Plateau Hộp g x 10 Gói', 'Le Plateau Coffee', 60_000, ['cat-coffee']],
  ['Socola Hòa Tan Uống liền CHOCO-OKE', 'Tubu Tree', 60_000, ['cat-coffee']],
  ['CÀ PHÊ TRỨNG AHANO – Chuẩn vị Hà Nội, thơm ngậy khó cưỡng', 'Tubu Tree', 75_000, ['cat-coffee']],
  ['Cà phê sầu riêng túi 20x20g', 'Tubu Tree', 110_000, ['cat-coffee']],
  ['Trà gạo lứt rẫy đậu đen BH.NONG 500g', 'BH.Nong', 150_000, ['cat-coffee']],
  ['Nước Uống Đông Trùng Hạ Thảo Hector Thảo Mộc 25ml x 10 gói', 'Hector', 220_000, ['cat-coffee']],
  ['Cà phê muối túi 50x16g', 'Tubu Tree', 290_000, ['cat-coffee']],
  ['Nước tương mật hoa dừa SOKFARM (chấm)', 'Sokfarm', 30_000, ['cat-food']],
  ['Xoài sấy dẻo BH.NONG', 'BH.Nong', 40_000, ['cat-food']],
  ['Granola mix nuts túi tiện lợi BH.NONG', 'BH.Nong', 70_000, ['cat-food']],
  ['[MIXED NUTS] Granola túi tiện lợi - Hạt dinh dưỡng nướng mộc', 'Tubu Tree', 70_000, ['cat-food']],
  ['Bánh mầm hạt yến mạch BH.NONG', 'BH.Nong', 90_000, ['cat-food']],
  ['Giấm mật hoa dừa Sokfarm 265ml', 'Sokfarm', 96_000, ['cat-food']],
  ['Đường hoa dừa Sokfarm - Hủ thủy tinh 150g', 'Sokfarm', 110_000, ['cat-food']],
  ['Thanh gạo lứt chà bông BH.NONG 240g', 'BH.Nong', 130_000, ['cat-food']],
  ['Mật cô đặc Sokfarm - Hộp 12 gói', 'Sokfarm', 135_000, ['cat-food']],
  ['[HỘP THIẾC] Bánh mầm hạt rong biển 225g', 'Tubu Tree', 150_000, ['cat-food']],
  ['Túi tím Granola BH.NONG 250g', 'BH.Nong', 150_000, ['cat-food']],
  ['Bánh gạo lứt hạnh nhân BH.NONG 300g', 'BH.Nong', 170_000, ['cat-food']],
  ['Granola mix trái cây sấy BH.NONG - Lon 450g', 'BH.Nong', 220_000, ['cat-food']],
  ['Bột hạt củ quả BH.NONG - Lon 400g', 'BH.Nong', 250_000, ['cat-food']],
  ['Sữa hạt gạo lứt nảy mầm BH.NONG - Lon 400g', 'BH.Nong', 335_000, ['cat-food']],
  ['Sữa tắm VISANTE chiết xuất sâm 400ml', 'Visante', 202_000, ['cat-personal']],
  ['Combo 3 chai Nước rửa chén Fuwa3e 500ml', 'Fuwa3e', 189_000, ['cat-cleaning']],
];

const candidate = ([name, brand, price, categoryIds]: (typeof ROWS)[number], i: number): GiftCandidate => ({
  productId: `p${i}`,
  variationId: `v${i}`,
  name,
  brand,
  price,
  stock: 99,
  categoryIds,
  categoryNames: [],
  shortDesc: null,
});
const POOL = ROWS.map(candidate);

describe('tetGiftKind', () => {
  it.each([
    ['Trà gạo lứt rẫy đậu đen BH.NONG 500g', 'tea'],
    ['CÀ PHÊ TRỨNG AHANO', 'coffee'],
    ['Granola mix trái cây sấy BH.NONG - Lon 450g', 'granola'],
    ['Xoài sấy dẻo BH.NONG', 'dried'],
    ['[HỘP THIẾC] Bánh mầm hạt rong biển 225g', 'biscuit'],
    ['Sữa Hạt Gạo Lứt Nảy Mầm BH.NONG', 'nutmilk'],
    ['Mật cô đặc Sokfarm - Hộp 12 gói', 'coconut'],
    ['Hộp quà Tết An Khang', 'giftbox'],
    ['Nước tương mật hoa dừa SOKFARM (chấm)', null],
    ['Giấm mật hoa dừa Sokfarm 265ml', null],
    ['Mít sấy giòn 100g', 'dried'],
    ['Hành lá sấy khô', null],
    ['Tỏi sấy khô gia vị', null],
    ['Bột hạt nêm chay', null],
    ['Trà giảm cân lá sen', null],
    ['Trà thải độc', null],
    ['[CHO BÉ] Mật cô đặc Sokfarm 250g', null],
  ])('%s là %s', (name, kind) => expect(tetGiftKind(name)).toBe(kind));

  it('tên gõ dạng dấu rời vẫn nhận ra', () => expect(tetGiftKind('Cà phê muối'.normalize('NFD'))).toBe('coffee'));
});

describe('isTetGiftProduct', () => {
  it('bỏ hàng cho bé, gia vị, đồ tẩy rửa, mỹ phẩm và thương hiệu thực phẩm bảo vệ sức khoẻ', () => {
    const names = POOL.filter(isTetGiftProduct).map((c) => c.name);
    expect(names).toHaveLength(19);
    expect(names.join('|')).not.toMatch(/CHO BÉ|Nước|Giấm|Hector|VISANTE|Fuwa3e/);
    expect(isTetGiftProduct({ ...POOL[6]!, brand: 'HECTOR' })).toBe(false);
  });
});

describe('buildTetGiftSets', () => {
  const sets = buildTetGiftSets(POOL);
  const byVariation = new Map(POOL.map((c) => [c.variationId, c]));

  it('đủ 3 mức tiền x 3 người nhận, tổng nằm đúng mức và mỗi loại hàng một món', () => {
    expect(sets.map((s) => `${s.budget}:${s.recipient}`)).toHaveLength(9);
    for (const s of sets) {
      expect(comboFits(s.lines, byVariation, s.budget)).toBe(true);
      const kinds = s.lines.map((l) => tetGiftKind(byVariation.get(l.variationId)!.name));
      expect(new Set(kinds).size).toBe(kinds.length);
      expect(s.lines.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('trong một mức tiền không có hai bộ giống hệt nhau', () => {
    for (const budget of Object.keys(GIFT_BUDGET_RANGE)) {
      const keys = sets.filter((s) => s.budget === budget).map((s) => s.lines.map((l) => l.variationId).sort().join());
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('món hết hàng rời kho thì bộ lắp lại bằng món khác, không giữ món cũ', () => {
    const gone = sets[0]!.lines[0]!.variationId;
    const next = buildTetGiftSets(POOL.filter((c) => c.variationId !== gone));
    expect(next.length).toBeGreaterThan(0);
    expect(next.flatMap((s) => s.lines).some((l) => l.variationId === gone)).toBe(false);
  });

  it('tăng số lượng để đủ mức tiền không vượt tồn', () => {
    for (const s of buildTetGiftSets(POOL.map((c) => ({ ...c, stock: 1 })))) for (const l of s.lines) expect(l.quantity).toBe(1);
  });

  it.each([350_000, 490_000, 2_450_000])('hộp quà %d đồng chiếm hết ngân sách: lắp bộ không có hộp đó, không mất bộ nào', (price) => {
    const box = candidate(['Hộp quà Tết An Khang', 'Tubu Tree', price, ['cat-food']], 99);
    expect(buildTetGiftSets([box, ...POOL])).toHaveLength(9);
  });

  it('kho trống hay chỉ một loại hàng: không dựng bộ nào', () => {
    expect(buildTetGiftSets([])).toEqual([]);
    expect(buildTetGiftSets(POOL.filter((c) => tetGiftKind(c.name) === 'coffee'))).toEqual([]);
  });
});
