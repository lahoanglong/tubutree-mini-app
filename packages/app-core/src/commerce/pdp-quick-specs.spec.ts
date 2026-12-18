import { describe, expect, it } from 'vitest';
import { claimsIn } from './copy-claims-guard';
import {
  PDP_SPECS_COPY,
  PDP_SPECS_COPY_MAX,
  pdpQuickSpecsView,
  type PdpSpecsCopyKey,
} from './pdp-quick-specs';

const food = { slug: 'ca-chua-bi', brand: 'Chodeli', variations: [{ sku: 'CDL-cm1' }] };
const muaHo = { slug: 'cdl-mh-cm2', brand: 'Chodeli', variations: [{ sku: 'CDL-MH-cm2' }] };
const flower = {
  slug: 'lveb-bo-hong-pastel',
  brand: 'La Vie Est Belle',
  variations: [{ sku: 'LVEB-1' }],
};

describe('pdpQuickSpecsView', () => {
  it('Thực phẩm: đủ dòng theo thứ tự, bảo quản ghép ghi chú, giao hàng theo giờ chốt cấu hình', () => {
    const v = pdpQuickSpecsView(
      {
        ...food,
        quickSpecs: {
          v: 1,
          kind: 'food',
          origin: 'Đà Lạt',
          pack: 'Hộp 500 g',
          storage: 'cold',
          storageNote: 'dùng trong 3 ngày',
          shelfLife: '5 ngày',
          dishes: ['Salad', 'Sốt mì Ý'],
        },
      },
      { foodCutoff: '20:30' },
    );
    expect(v?.rows.map((r) => [r.key, r.value])).toEqual([
      ['origin', 'Đà Lạt'],
      ['pack', 'Hộp 500 g'],
      ['storage', 'Ngăn mát tủ lạnh · dùng trong 3 ngày'],
      ['shelfLife', '5 ngày'],
      ['dishes', 'Salad, Sốt mì Ý'],
      ['delivery', 'Đặt trước 20:30, giao ngày mai nội thành TP.HCM'],
    ]);
    expect(v?.rows.find((r) => r.key === 'storage')?.wide).toBe(true);
    expect(v?.rows.find((r) => r.key === 'origin')?.wide).toBe(false);
  });

  it('Thực phẩm chưa có thông số: chỉ dòng giao hàng, giờ chốt sai dạng thì về 21:00', () => {
    expect(pdpQuickSpecsView(food, { foodCutoff: '9h' })?.rows).toEqual([
      {
        key: 'delivery',
        label: 'Giao hàng',
        value: 'Đặt trước 21:00, giao ngày mai nội thành TP.HCM',
        wide: true,
      },
    ]);
  });

  it('Mua hộ đặt trước: bỏ dòng giao hàng (nhãn Mua hộ đã nói), không thông số thì không có khối', () => {
    expect(pdpQuickSpecsView(muaHo)).toBeNull();
    expect(
      pdpQuickSpecsView({ ...muaHo, quickSpecs: { kind: 'food', v: 1, origin: 'Úc' } })?.rows.map(
        (r) => r.key,
      ),
    ).toEqual(['origin']);
  });

  it('Hoa: thông số rồi hai cam kết của khu; không có thông số thì không có khối', () => {
    const v = pdpQuickSpecsView({
      ...flower,
      quickSpecs: {
        v: 1,
        kind: 'flower',
        mainFlowers: ['Hồng Ecuador'],
        tones: ['Hồng', 'Trắng'],
        size: 'Cao 45 cm',
        occasions: ['Sinh nhật'],
        meaning: 'Lời chúc bình an',
        care: 'Cắt chéo gốc, thay nước mỗi ngày',
      },
    });
    expect(v?.kind).toBe('flower');
    expect(v?.rows.map((r) => r.key)).toEqual([
      'mainFlowers',
      'tones',
      'size',
      'occasions',
      'meaning',
      'care',
      'proof',
      'express',
    ]);
    expect(v?.rows.at(-1)?.value).toBe('Từ 2 giờ nội thành TP.HCM');
    expect(pdpQuickSpecsView(flower)).toBeNull();
  });

  it('thông số sai khu, sai dạng hay sản phẩm khu khác: không dùng', () => {
    expect(
      pdpQuickSpecsView({ ...flower, quickSpecs: { v: 1, kind: 'food', origin: 'Đà Lạt' } }),
    ).toBeNull();
    expect(
      pdpQuickSpecsView({
        ...food,
        quickSpecs: { v: 1, kind: 'flower', mainFlowers: ['Hồng'] },
      })?.rows.map((r) => r.key),
    ).toEqual(['delivery']);
    expect(
      pdpQuickSpecsView({
        slug: 'nuoc-rua-chen',
        brand: 'Fuwa3e',
        variations: [{ sku: 'FW-1' }],
        quickSpecs: { v: 1, kind: 'food', origin: 'Đà Lạt' },
      }),
    ).toBeNull();
    expect(pdpQuickSpecsView({ ...food, quickSpecs: 'rác' })?.rows.map((r) => r.key)).toEqual([
      'delivery',
    ]);
  });
});

describe('PDP_SPECS_COPY', () => {
  it('mọi khoá có ngân sách, chữ đã điền nằm trong ngân sách và không mang tuyên bố cần giấy tờ', () => {
    const filled = (k: PdpSpecsCopyKey) =>
      PDP_SPECS_COPY[k].replace('{cutoff}', '21:00').replace('{hours}', '2');
    for (const k of Object.keys(PDP_SPECS_COPY) as PdpSpecsCopyKey[]) {
      expect([...filled(k)].length, k).toBeLessThanOrEqual(PDP_SPECS_COPY_MAX[k]);
      expect(claimsIn(filled(k)), k).toEqual([]);
    }
  });
});
