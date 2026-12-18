import { parseQuickSpecs } from '@tubutree/shared-types';
import {
  planQuickSpecsImport,
  readQuickSpecsFile,
  type QuickSpecsTarget,
} from './quick-specs-import.core';

const flower: QuickSpecsTarget = {
  id: 'f1',
  slug: 'lveb-bo-hong-pastel',
  brand: 'La Vie Est Belle',
  storefrontSlug: 'la-vie-est-belle',
  skus: ['LVEB-1'],
  quickSpecs: null,
  imageIllustrative: false,
};
const food: QuickSpecsTarget = {
  id: 'd1',
  slug: 'cdl-mh-cm5x',
  brand: 'Chodeli',
  storefrontSlug: 'cho-deli',
  skus: ['CDL-MH-cm5x'],
  quickSpecs: null,
  imageIllustrative: false,
};
const other: QuickSpecsTarget = {
  id: 'o1',
  slug: 'nuoc-rua-chen',
  brand: 'Fuwa3e',
  storefrontSlug: null,
  skus: ['FW-1'],
  quickSpecs: null,
  imageIllustrative: false,
};
const targets = [flower, food, other];

const FLOWER_SPECS = {
  kind: 'flower',
  mainFlowers: ['Hồng Ecuador'],
  tones: ['Hồng pastel'],
  size: 'Cao 45 cm',
  source: { channel: 'facebook', url: 'https://www.facebook.com/lavieestbelle.flower/posts/1' },
};

describe('readQuickSpecsFile', () => {
  it('vỏ sai thì ném, không đọc thành "không có gì"', () => {
    expect(() => readQuickSpecsFile({})).toThrow();
    expect(() => readQuickSpecsFile([])).toThrow();
  });
  it('lấy slug/sku đã cắt khoảng trắng, bỏ trường lạ', () => {
    expect(readQuickSpecsFile({ items: [{ slug: ' a ', sku: '', quickSpecs: 1, x: 2 }] })).toEqual([
      { slug: 'a', quickSpecs: 1 },
    ]);
  });
});

describe('planQuickSpecsImport', () => {
  it('ghi thông số Hoa cho sản phẩm Hoa, tự thêm phiên bản; chạy lại cùng tệp thì không ghi gì', () => {
    const plan = planQuickSpecsImport([{ slug: flower.slug, quickSpecs: FLOWER_SPECS }], targets);
    expect(plan.write).toHaveLength(1);
    expect(plan.write[0]!.quickSpecs).toMatchObject({
      v: 1,
      kind: 'flower',
      mainFlowers: ['Hồng Ecuador'],
    });
    const again = planQuickSpecsImport(
      [{ slug: flower.slug, quickSpecs: FLOWER_SPECS }],
      [{ ...flower, quickSpecs: plan.write[0]!.quickSpecs }, food],
    );
    expect(again).toMatchObject({ write: [], unchanged: 1 });
  });

  it('khớp theo SKU, đặt cờ Hình minh hoạ khi khác giá trị đang có', () => {
    const plan = planQuickSpecsImport(
      [
        {
          sku: 'CDL-MH-cm5x',
          quickSpecs: { kind: 'food', origin: 'Đà Lạt', storage: 'cool' },
          imageIllustrative: true,
        },
      ],
      targets,
    );
    expect(plan.write[0]).toMatchObject({
      productId: 'd1',
      imageIllustrative: true,
      quickSpecs: { kind: 'food', origin: 'Đà Lạt', storage: 'cool' },
    });
  });

  it('sai khu, không tìm thấy, mơ hồ, khuôn hỏng, thiếu khoá: bỏ dòng có lý do', () => {
    const plan = planQuickSpecsImport(
      [
        { slug: other.slug, quickSpecs: FLOWER_SPECS },
        { slug: flower.slug, quickSpecs: { kind: 'food', origin: 'Đà Lạt' } },
        { slug: 'khong-co', quickSpecs: FLOWER_SPECS },
        { slug: flower.slug, sku: 'CDL-MH-cm5x', quickSpecs: FLOWER_SPECS },
        { sku: 'CDL-MH-cm5x', quickSpecs: { kind: 'food' } },
        { quickSpecs: FLOWER_SPECS },
      ],
      targets,
    );
    expect(plan.reject.map((r) => r.reason)).toEqual([
      'KIND_MISMATCH',
      'KIND_MISMATCH',
      'NOT_FOUND',
      'AMBIGUOUS',
      'INVALID_SPECS',
      'BAD_ROW',
    ]);
    expect(plan.write).toEqual([]);
  });

  it('một sản phẩm hai dòng: dòng sau bị bỏ (DUPLICATE)', () => {
    const plan = planQuickSpecsImport(
      [
        { slug: flower.slug, quickSpecs: FLOWER_SPECS },
        { sku: 'LVEB-1', quickSpecs: FLOWER_SPECS },
      ],
      targets,
    );
    expect(plan.write).toHaveLength(1);
    expect(plan.reject[0]).toMatchObject({ row: 2, reason: 'DUPLICATE' });
  });

  it('chữ có tuyên bố y tế bị chặn cả dòng (cùng bộ chặn chữ bán hàng của Tubu)', () => {
    const plan = planQuickSpecsImport(
      [
        {
          slug: flower.slug,
          quickSpecs: { kind: 'flower', meaning: 'Hoa giúp chữa bệnh mất ngủ' },
        },
      ],
      targets,
    );
    expect(plan.reject[0]).toMatchObject({ reason: 'CLAIM' });
    expect(plan.write).toEqual([]);
  });
});

describe('parseQuickSpecs (shared-types)', () => {
  it('cắt chữ dài, bỏ trùng và rỗng trong danh sách, giới hạn 4 mục, bỏ ký tự vô hình', () => {
    const s = parseQuickSpecs({
      v: 1,
      kind: 'food',
      dishes: ['Canh chua', 'canh chua', '', 'Lẩu', 'Xào', 'Nướng', 'Hấp'],
      origin: 'Đà​Lạt',
      pack: 'x'.repeat(100),
    });
    expect(s).toMatchObject({ dishes: ['Canh chua', 'Lẩu', 'Xào', 'Nướng'], origin: 'Đà Lạt' });
    expect([...(s as { pack: string }).pack]).toHaveLength(60);
  });
  it('kho lạ bị bỏ; chỉ có nguồn mà không có dữ kiện thì null; nguồn http bị bỏ link', () => {
    expect(parseQuickSpecs({ v: 1, kind: 'food', storage: 'hot', origin: 'Úc' })).toEqual({
      v: 1,
      kind: 'food',
      origin: 'Úc',
    });
    expect(parseQuickSpecs({ v: 1, kind: 'flower', source: { channel: 'tiktok' } })).toBeNull();
    expect(
      parseQuickSpecs({
        v: 1,
        kind: 'flower',
        mainFlowers: ['Tulip'],
        source: { channel: 'facebook', url: 'http://a.b/c' },
      }),
    ).toEqual({ v: 1, kind: 'flower', mainFlowers: ['Tulip'], source: { channel: 'facebook' } });
  });
});
