import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TERMS } from '../shop-copy';
import { CHODELI_CLEANING, CHODELI_DRINKS, CHODELI_FOOD, CHODELI_SUPPLIES } from './chodeli-goods.fixture';
import { claimsIn } from './copy-claims-guard';
import { pdpOriginView } from './pdp-origin';
import {
  PDP_SPECS_COPY,
  PDP_SPECS_COPY_MAX,
  pdpDescriptionFolds,
  pdpQuickSpecs,
  pdpSpecsCopy,
  type PdpQuickSpecsInput,
  type PdpSpecsCopyKey,
} from './pdp-quick-specs';

const keys = Object.keys(PDP_SPECS_COPY) as PdpSpecsCopyKey[];
const product = (patch: Partial<PdpQuickSpecsInput['product']> = {}): PdpQuickSpecsInput['product'] => ({
  slug: 'nuoc-giat-bo-ket',
  brand: 'Không Thương Hiệu',
  name: 'Nước giặt bồ kết',
  variations: [{ sku: 'TB-1', name: 'Chai 500ml' }],
  ...patch,
});
const food = (patch: Partial<PdpQuickSpecsInput['product']> = {}) =>
  product({ slug: 'ca-chua-bi', brand: 'Chodeli', name: 'Cà chua bi', variations: [{ sku: 'CDL-cm1', name: 'Hộp 500 g' }], ...patch });
const muaHo = (patch: Partial<PdpQuickSpecsInput['product']> = {}) =>
  product({ slug: 'cdl-mh-cm2', brand: 'Chodeli', name: 'Cherry Mỹ', variations: [{ sku: 'CDL-MH-cm2', name: 'Hộp 1 kg' }], ...patch });
const flower = (patch: Partial<PdpQuickSpecsInput['product']> = {}) =>
  product({ slug: 'lveb-bo-hong-pastel', brand: 'La Vie Est Belle', name: 'Bó hồng pastel', variations: [{ sku: 'LVEB-1', name: 'Size M' }], ...patch });
const keysOf = (input: PdpQuickSpecsInput) => pdpQuickSpecs(input).specs.map((s) => s.key);

describe('PDP_SPECS_COPY', () => {
  it('không có thuật ngữ cấm, không chữ "Xuất xứ", không mang tuyên bố cần giấy tờ', () => {
    for (const key of keys) {
      for (const { pattern, use } of FORBIDDEN_TERMS) expect(PDP_SPECS_COPY[key], `${key}: dùng "${use}"`).not.toMatch(pattern);
      expect(PDP_SPECS_COPY[key]).not.toMatch(/xuất xứ/i);
      expect(claimsIn(pdpSpecsCopy(key, { cutoff: '21:00', date: '02/01', lead: 2, open: '08:00', close: '20:00' })), key).toEqual([]);
    }
  });
  it('mỗi khoá có ngân sách và nằm trong ngân sách sau khi điền', () => {
    expect(Object.keys(PDP_SPECS_COPY_MAX).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      const text = pdpSpecsCopy(key, { cutoff: '21:00', date: '02/01', lead: 2, open: '08:00', close: '20:00' });
      expect([...text].length, `${key}: "${text}"`).toBeLessThanOrEqual(PDP_SPECS_COPY_MAX[key]);
    }
  });
});

describe('pdpQuickSpecs: đoán từ dữ liệu sẵn có (hàng Tubu, hay Thực phẩm/Hoa chưa nhập số liệu)', () => {
  it('hàng Tubu có khối Nguồn gốc: Quy cách, Bảo quản, không ô câu chung (Hạn dùng, Khung giao); huy hiệu Sống xanh', () => {
    const p = product();
    const originView = pdpOriginView({ brand: p.brand ?? '', name: p.name, description: 'Bảo quản: Nơi khô ráo.' }, { originChip: true });
    const v = pdpQuickSpecs({ product: p, originView, fulfillerKind: 'TUBU' });
    expect(v.specs.map((s) => s.key)).toEqual(['pack', 'storage']);
    expect(v.specs.find((s) => s.key === 'pack')!.value).toBe('Chai 500ml');
    expect(v.promise).toEqual({ tone: 'green', text: 'Sống xanh · Hàng chọn lọc, nguồn gốc rõ ràng' });
    expect(v.usage).toBeNull();
  });

  it('Bảo quản và Cách dùng lấy từ khối Nguồn gốc (câu chủ hàng viết trong mô tả)', () => {
    const p = product();
    const originView = pdpOriginView(
      { brand: p.brand ?? '', name: p.name, description: 'Cách dùng: Pha 1 nắp với 5 lít nước.\nBảo quản: Nơi khô ráo, thoáng mát, tránh ánh nắng.' },
      { originChip: true },
    );
    const v = pdpQuickSpecs({ product: p, originView, fulfillerKind: 'TUBU' });
    expect(v.specs.find((s) => s.key === 'storage')!.value).toBe('Nơi khô ráo, thoáng mát, tránh ánh nắng.');
    expect(v.usage).toEqual(['Pha 1 nắp với 5 lít nước.']);
  });

  it('hàng Tubu không có ô Đến từ: xuất xứ của thương hiệu nói ở trang thương hiệu', () => {
    const originView = { map: null, rows: [{ key: 'origin' as const, label: 'Đến từ', lines: ['Cỏ Mềm · Bến Tre'] }] };
    const v = pdpQuickSpecs({ product: product(), originView, fulfillerKind: 'TUBU' });
    expect(v.specs.map((s) => s.key)).not.toContain('origin');
  });

  it('tên phân loại mặc định, trùng tên sản phẩm hay trùng nhau bị bỏ; quá 3 thì "+n"', () => {
    expect(keysOf({ product: product({ variations: [{ name: 'Mặc định' }, { name: 'Nước giặt bồ kết' }] }), originView: null, fulfillerKind: 'TUBU' })).not.toContain('pack');
    const many = product({ variations: ['500ml', '1L', '500ml', '2L', '5L'].map((name) => ({ name })) });
    expect(pdpQuickSpecs({ product: many, originView: null, fulfillerKind: 'TUBU' }).specs.find((s) => s.key === 'pack')!.value).toBe('500ml · 1L · 2L · +1');
  });

  it('Thực phẩm Chợ Deli không có quickSpecs: rơi về cách đoán; khung giao nay đặt mai giao theo giờ chốt cấu hình (câu dài chiếm cả hàng), huy hiệu Thực phẩm tươi', () => {
    const v = pdpQuickSpecs({ product: product({ slug: 'cdl-rau-muong', brand: 'Chợ Deli', name: 'Rau muống', variations: [{ sku: 'CDL-1', name: 'Bó 500g' }] }), originView: null, fulfillerKind: 'TUBU', foodCutoff: '20:00' });
    expect(v.specs.map((s) => s.key)).toEqual(['pack', 'delivery']);
    expect(v.specs.find((s) => s.key === 'delivery')).toEqual({ key: 'delivery', label: 'Khung giao', value: 'Nay đặt trước 20:00, mai giao · TP.HCM', wide: true });
    expect(v.promise).toBeNull();
  });

  it('giờ chốt sai dạng thì về 21:00', () => {
    expect(pdpQuickSpecs({ product: food(), originView: null, fulfillerKind: 'TUBU', foodCutoff: '9h' }).specs.find((s) => s.key === 'delivery')!.value).toBe(
      'Nay đặt trước 21:00, mai giao · TP.HCM',
    );
  });

  it('Hoa tươi không có quickSpecs: không ô Hạn dùng, khung giao hoả tốc theo khung giờ, huy hiệu ảnh bó hoa thật', () => {
    const v = pdpQuickSpecs({ product: product({ slug: 'lveb-bo-hong', brand: 'La Vie Est Belle', variations: [{ name: 'Size M' }] }), originView: null, fulfillerKind: 'MERCHANT' });
    expect(v.specs.map((s) => s.key)).toEqual(['pack', 'delivery']);
    expect(v.specs.find((s) => s.key === 'delivery')!.value).toBe('Hoả tốc từ 2 giờ, 08:00–20:00 · TP.HCM');
    expect(v.promise).toEqual({ tone: 'flower', text: 'Hoa tươi · Có thể xem ảnh bó hoa thật trước khi giao' });
  });

  it('trang đã có lịch giao nói "Chỉ giao TP.HCM": ô Khung giao của Thực phẩm và Hoa chỉ nói giờ, không lặp TP.HCM; hàng Tubu không đổi', () => {
    const cell = (input: PdpQuickSpecsInput) => pdpQuickSpecs(input).specs.find((s) => s.key === 'delivery')?.value;
    expect(cell({ product: food(), originView: null, fulfillerKind: 'TUBU', foodCutoff: '20:00', hcmNoteShown: true })).toBe('Nay đặt trước 20:00, mai giao');
    expect(cell({ product: flower(), originView: null, fulfillerKind: 'MERCHANT', hcmNoteShown: true })).toBe('Hoả tốc từ 2 giờ, 08:00–20:00');
    expect(cell({ product: product(), originView: null, fulfillerKind: 'TUBU', hcmNoteShown: true })).toBeUndefined();
    expect(cell({ product: food(), originView: null, fulfillerKind: 'TUBU', foodCutoff: '20:00', hcmNoteShown: false })).toBe('Nay đặt trước 20:00, mai giao · TP.HCM');
    // Bản ngắn phải đúng là bản dài bỏ đuôi phạm vi: sửa chữ một bản mà quên bản kia thì đỏ ở đây.
    expect(`${PDP_SPECS_COPY.deliveryFoodWhen} · TP.HCM`).toBe(PDP_SPECS_COPY.deliveryFood);
    expect(`${PDP_SPECS_COPY.deliveryFlowerWhen} · TP.HCM`).toBe(PDP_SPECS_COPY.deliveryFlower);
  });

  it('hàng gian hàng tự giao: không ô Khung giao, không huy hiệu (không hứa thay gian hàng)', () => {
    const v = pdpQuickSpecs({ product: product(), originView: null, fulfillerKind: 'MERCHANT' });
    expect(v.specs.map((s) => s.key)).toEqual(['pack']);
    expect(v.promise).toBeNull();
  });

  it('không có khối nguồn gốc (bình giữ nhiệt, túi vải…): không ô "Hạn dùng: In trên bao bì"', () => {
    expect(keysOf({ product: product({ name: 'Bình giữ nhiệt', variations: [{ name: '500ml' }] }), originView: null, fulfillerKind: 'TUBU' })).not.toContain('lot');
  });

  it('tạm ngưng đặt hàng: Hoa và Thực phẩm không có ô Khung giao, Hoa không hứa xem ảnh trước khi giao; mở bán thì đủ', () => {
    for (const [slug, tone] of [['lveb-bo-hong', 'flower'], ['cdl-rau-muong', null]] as const) {
      const input = { product: product({ slug }), originView: null, fulfillerKind: 'MERCHANT' };
      const paused = pdpQuickSpecs({ ...input, paused: true });
      expect(paused.promise, slug).toBeNull();
      expect(paused.specs.map((s) => s.key), slug).not.toContain('delivery');
      const open = pdpQuickSpecs({ ...input, paused: false });
      expect(open.promise?.tone ?? null, slug).toBe(tone);
      expect(open.specs.map((s) => s.key), slug).toContain('delivery');
    }
    expect(pdpQuickSpecs({ product: product(), originView: null, fulfillerKind: 'TUBU', paused: true }).promise?.tone).toBe('green');
  });

  it('gian hàng tạm nghỉ (UNAVAILABLE): hàng Hoa hay Thực phẩm cũng không hứa khung giao hay cam kết vùng', () => {
    for (const slug of ['lveb-bo-hong', 'cdl-rau-muong']) {
      const v = pdpQuickSpecs({ product: product({ slug }), originView: null, fulfillerKind: 'UNAVAILABLE' });
      expect(v.promise, slug).toBeNull();
      expect(v.specs.map((s) => s.key), slug).not.toContain('delivery');
    }
  });
});

describe('pdpQuickSpecs: số liệu cấu trúc Thực phẩm/Hoa (`quickSpecs`)', () => {
  it('Thực phẩm có quickSpecs: đủ ô theo thứ tự, bảo quản ghép ghi chú (dài nên chiếm cả hàng), Hạn dùng từ số liệu, ô giao cuối', () => {
    const v = pdpQuickSpecs({
      product: food({
        quickSpecs: { v: 1, kind: 'food', origin: 'Đà Lạt', pack: 'Hộp 500 g', storage: 'cold', storageNote: 'dùng trong 3 ngày', shelfLife: '5 ngày', dishes: ['Salad', 'Sốt mì Ý'] },
      }),
      originView: null,
      fulfillerKind: 'TUBU',
      foodCutoff: '20:30',
    });
    expect(v.specs.map((s) => [s.key, s.value])).toEqual([
      ['origin', 'Đà Lạt'],
      ['pack', 'Hộp 500 g'],
      ['storage', 'Ngăn mát tủ lạnh · dùng trong 3 ngày'],
      ['lot', '5 ngày'],
      ['dishes', 'Salad, Sốt mì Ý'],
      ['delivery', 'Nay đặt trước 20:30, mai giao · TP.HCM'],
    ]);
    expect(v.specs.find((s) => s.key === 'storage')?.wide).toBe(true);
    expect(v.specs.find((s) => s.key === 'origin')?.wide).toBe(false);
    expect(v.promise).toBeNull();
  });

  it('Thực phẩm có quickSpecs nhưng thiếu hạn dùng: không in câu chung, kể cả khi có khối nguồn gốc', () => {
    const p = food({ quickSpecs: { v: 1, kind: 'food', origin: 'Đà Lạt' } });
    const originView = pdpOriginView({ brand: 'Chodeli', name: p.name, description: 'Bảo quản: Ngăn mát.' }, { originChip: true });
    expect(keysOf({ product: p, originView, fulfillerKind: 'TUBU' })).toEqual(['origin', 'delivery']);
  });

  it('Mua hộ đặt trước: bỏ ô giao và huy hiệu "Nay đặt, mai giao" (nhãn Mua hộ dưới ảnh đã nói lịch thật)', () => {
    const v = pdpQuickSpecs({ product: muaHo({ quickSpecs: { kind: 'food', v: 1, origin: 'Úc' } }), originView: null, fulfillerKind: 'TUBU' });
    expect(v.specs.map((s) => s.key)).toEqual(['origin']);
    expect(v.promise).toBeNull();
  });

  it('Hoa có quickSpecs: thông số hoa rồi ô giao; không lặp lời hứa ảnh bó hoa (huy hiệu đã nói, không còn ô "Duyệt ảnh")', () => {
    const v = pdpQuickSpecs({
      product: flower({
        quickSpecs: { v: 1, kind: 'flower', mainFlowers: ['Hồng Ecuador'], tones: ['Hồng', 'Trắng'], size: 'Cao 45 cm', occasions: ['Sinh nhật'], meaning: 'Lời chúc bình an', care: 'Cắt chéo gốc, thay nước mỗi ngày' },
      }),
      originView: null,
      fulfillerKind: 'MERCHANT',
    });
    expect(v.specs.map((s) => s.key)).toEqual(['mainFlowers', 'tones', 'size', 'occasions', 'meaning', 'care', 'delivery']);
    expect(v.specs.find((s) => s.key === 'meaning')?.wide).toBe(true);
    expect(v.specs.at(-1)!.value).toBe('Hoả tốc từ 2 giờ, 08:00–20:00 · TP.HCM');
    const texts = [v.promise?.text ?? '', ...v.specs.map((s) => `${s.label} ${s.value}`)];
    expect(texts.filter((t) => /ảnh bó hoa/i.test(t))).toHaveLength(1);
  });

  it('thông số sai khu, sai dạng hay sản phẩm khu khác: không dùng, rơi về cách đoán', () => {
    expect(keysOf({ product: flower({ quickSpecs: { v: 1, kind: 'food', origin: 'Đà Lạt' } }), originView: null, fulfillerKind: 'MERCHANT' })).toEqual(['pack', 'delivery']);
    expect(keysOf({ product: food({ quickSpecs: { v: 1, kind: 'flower', mainFlowers: ['Hồng'] } }), originView: null, fulfillerKind: 'TUBU' })).toEqual(['pack', 'delivery']);
    expect(keysOf({ product: product({ quickSpecs: { v: 1, kind: 'food', origin: 'Đà Lạt' } }), originView: null, fulfillerKind: 'TUBU' })).toEqual(['pack']);
    expect(keysOf({ product: food({ quickSpecs: 'rác' }), originView: null, fulfillerKind: 'TUBU' })).toEqual(['pack', 'delivery']);
  });
});

describe('pdpQuickSpecs: hàng không phải đồ ăn trong gian Chợ Deli', () => {
  const viewOf = (name: string) =>
    pdpQuickSpecs({ product: product({ slug: 'cdl-mon', brand: 'Chợ Deli', name, variations: [{ sku: 'CDL-1', name }] }), originView: null, fulfillerKind: 'MERCHANT' });

  it.each([...CHODELI_CLEANING, ...CHODELI_SUPPLIES, ...CHODELI_DRINKS])('không huy hiệu "Thực phẩm tươi", vẫn giữ khung giao: %s', (name) => {
    const v = viewOf(name);
    expect(v.promise).toBeNull();
    expect(v.specs.map((s) => s.value)).toEqual(['Nay đặt trước 21:00, mai giao · TP.HCM']);
  });

  it.each(CHODELI_FOOD)('đồ ăn cũng không huy hiệu, ô giao nói ngày: %s', (name) => {
    expect(viewOf(name).promise).toBeNull();
  });

  it('hàng tẩy rửa của Tubu (ngoài gian Chợ Deli) giữ huy hiệu Sống xanh', () => {
    expect(pdpQuickSpecs({ product: product({ name: 'Nước rửa chén Fuwa3e 500ml' }), originView: null, fulfillerKind: 'TUBU' }).promise?.tone).toBe('green');
  });
});

describe('pdpDescriptionFolds', () => {
  it('ngắn thì không gập; dài (đếm chữ đã bỏ thẻ) thì gập', () => {
    expect(pdpDescriptionFolds(['<p>Ngắn gọn</p>'])).toBe(false);
    expect(pdpDescriptionFolds(['a'.repeat(300), `<b>${'b'.repeat(200)}</b>`])).toBe(true);
    expect(pdpDescriptionFolds([`<p>${' '.repeat(900)}</p>`])).toBe(false);
  });
});
