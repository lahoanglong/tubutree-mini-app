import { parseErpProducts, planFullCodes, type CodeRow, type ErpProduct } from './chodeli-full-code';

const ID = 'cmqcgoc9g0000qdk7svlsqwff';
const erp = (over: Partial<ErpProduct> = {}): ErpProduct => ({ id: ID, name: 'Bắp cải tím', unit: 'kg', active: true, type: 'STANDARD', ...over });
const row = (over: Partial<CodeRow> = {}): CodeRow => ({
  variationId: 'v1',
  productId: 'p1',
  sku: 'CDL-SVLSQWFF',
  productName: 'Bắp cải tím (kg)',
  variationName: 'Bắp cải tím (kg)',
  inStorefront: true,
  variations: 1,
  attributes: {},
  ...over,
});

describe('planFullCodes', () => {
  it('khớp đúng một món ERP: hàng thường về CDL-<mã ERP>, hàng Mua hộ về CDL-MH-<mã ERP>', () => {
    expect(planFullCodes([row()], [erp()]).move.map((m) => m.to)).toEqual([`CDL-${ID}`]);
    expect(planFullCodes([row()], [erp({ type: 'MUA_HO' })]).move.map((m) => m.to)).toEqual([`CDL-MH-${ID}`]);
  });

  it('món đã mang mã đầy đủ không nằm trong bảng', () => {
    expect(planFullCodes([row({ sku: `CDL-${ID}` }), row({ sku: `CDL-MH-${ID}` })], [erp()])).toEqual({ move: [], left: [] });
  });

  it.each<[string, CodeRow[], ErpProduct[], string]>([
    ['không có ở ERP', [row()], [erp({ id: 'cmqcgoca70003qdk7oeql1hdf' })], 'không có món ERP nào khớp'],
    ['trùng 8 ký tự cuối, kể cả với món ERP đã tắt', [row()], [erp(), erp({ id: 'cmzzzzzzz0000zzzzsvlsqwff', active: false })], '2 món ERP cùng 8 ký tự cuối'],
    ['món ERP đã tắt', [row()], [erp({ active: false })], 'món ERP đã tắt'],
    ['mã đầy đủ đã có món khác giữ', [row(), row({ sku: `CDL-MH-${ID}` })], [erp()], 'mã đầy đủ đã thuộc món khác trên Tubu'],
    ['nhiều phân loại', [row({ variations: 2 })], [erp()], 'món có nhiều phân loại'],
    ['không do gian Chợ Deli giao', [row({ inStorefront: false })], [erp()], 'không do gian Chợ Deli giao'],
    ['gói 500g trong khi ERP bán theo kg', [row({ productName: 'Bắp cải tím 500g', variationName: 'Bắp cải tím 500g' })], [erp()], 'khác quy cách: ERP bán "Bắp cải tím" theo kg'],
  ])('để nguyên và nêu lý do: %s', (_name, rows, products, reason) => {
    const plan = planFullCodes(rows, products);
    expect(plan.move).toEqual([]);
    expect(plan.left.map((l) => l.reason)).toEqual([reason]);
  });

  it('tên có cỡ con vật trùng nguyên văn tên ERP vẫn là cùng quy cách', () => {
    const name = 'HS, Cá lóc LS, 0.5-0.6kg/c';
    expect(planFullCodes([row({ productName: name, variationName: name })], [erp({ name })]).move).toHaveLength(1);
  });
});

describe('parseErpProducts', () => {
  const line = (p: unknown) => JSON.stringify(p);

  it('đọc đủ dòng khi số đếm khớp', () => {
    expect(parseErpProducts(`${line(erp())}\n${line({ count: 1 })}\n`)).toEqual([erp()]);
  });

  it('tệp đứt, thiếu số đếm, rỗng hoặc mã lặp thì dừng', () => {
    for (const bad of [line(erp()), `${line(erp())}\n${line({ count: 2 })}`, '', `${line(erp())}\n${line(erp())}\n${line({ count: 2 })}`])
      expect(() => parseErpProducts(bad)).toThrow('Danh sách món ERP');
  });
});
