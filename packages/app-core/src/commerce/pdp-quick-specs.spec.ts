import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TERMS } from '../shop-copy';
import { pdpOriginView } from './pdp-origin';
import {
  PDP_SPECS_COPY,
  PDP_SPECS_COPY_MAX,
  pdpDescriptionFolds,
  pdpQuickSpecs,
  pdpSpecsCopy,
  type PdpSpecsCopyKey,
} from './pdp-quick-specs';

const keys = Object.keys(PDP_SPECS_COPY) as PdpSpecsCopyKey[];
const product = (patch: Partial<{ slug: string; brand: string; name: string; variations: { sku?: string; name?: string }[] }> = {}) => ({
  slug: 'nuoc-giat-bo-ket',
  brand: 'Không Thương Hiệu',
  name: 'Nước giặt bồ kết',
  variations: [{ sku: 'TB-1', name: 'Chai 500ml' }],
  ...patch,
});

describe('PDP_SPECS_COPY', () => {
  it('không có thuật ngữ cấm, không chữ "Xuất xứ"', () => {
    for (const key of keys) {
      for (const { pattern, use } of FORBIDDEN_TERMS) expect(PDP_SPECS_COPY[key], `${key}: dùng "${use}"`).not.toMatch(pattern);
      expect(PDP_SPECS_COPY[key]).not.toMatch(/xuất xứ/i);
    }
  });
  it('mỗi khoá có ngân sách và nằm trong ngân sách sau khi điền', () => {
    expect(Object.keys(PDP_SPECS_COPY_MAX).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      const text = pdpSpecsCopy(key, { cutoff: '21:00', lead: 2, open: '08:00', close: '20:00' });
      expect(text.length, `${key}: "${text}"`).toBeLessThanOrEqual(PDP_SPECS_COPY_MAX[key]);
    }
  });
});

describe('pdpQuickSpecs', () => {
  it('hàng Tubu có khối Nguồn gốc: Quy cách, Hạn dùng, Khung giao toàn quốc; huy hiệu Sống xanh', () => {
    const p = product();
    const originView = pdpOriginView({ brand: p.brand, name: p.name, description: 'Bảo quản: Nơi khô ráo.' }, { originChip: true });
    const v = pdpQuickSpecs({ product: p, originView, fulfillerKind: 'TUBU' });
    expect(v.specs.map((s) => s.key)).toEqual(['pack', 'storage', 'lot', 'delivery']);
    expect(v.specs.find((s) => s.key === 'pack')!.value).toBe('Chai 500ml');
    expect(v.specs.find((s) => s.key === 'delivery')!.value).toBe('Giao toàn quốc');
    expect(v.promise).toEqual({ tone: 'green', text: 'Sống xanh · Hàng chọn lọc, nguồn gốc rõ ràng' });
    expect(v.usage).toBeNull();
  });

  it('Bảo quản và Cách dùng lấy từ khối Nguồn gốc (câu chủ hàng viết trong mô tả)', () => {
    const p = product();
    const originView = pdpOriginView(
      { brand: p.brand, name: p.name, description: 'Cách dùng: Pha 1 nắp với 5 lít nước.\nBảo quản: Nơi khô ráo, thoáng mát, tránh ánh nắng.' },
      { originChip: true },
    );
    const v = pdpQuickSpecs({ product: p, originView, fulfillerKind: 'TUBU' });
    expect(v.specs.find((s) => s.key === 'storage')!.value).toBe('Nơi khô ráo, thoáng mát, tránh ánh nắng.');
    expect(v.usage).toEqual(['Pha 1 nắp với 5 lít nước.']);
  });

  it('ô Đến từ lấy đúng dòng Đến từ của khối Nguồn gốc, nhãn "Đến từ"', () => {
    const originView = { title: 't', hint: 'Bến Tre', map: null, rows: [{ key: 'origin' as const, label: 'Đến từ', lines: ['Cỏ Mềm · Bến Tre'] }] };
    const v = pdpQuickSpecs({ product: product(), originView, fulfillerKind: 'TUBU' });
    expect(v.specs[0]).toEqual({ key: 'origin', label: 'Đến từ', value: 'Cỏ Mềm · Bến Tre' });
  });

  it('tên phân loại mặc định, trùng tên sản phẩm hay trùng nhau bị bỏ; quá 3 thì "+n"', () => {
    expect(pdpQuickSpecs({ product: product({ variations: [{ name: 'Mặc định' }, { name: 'Nước giặt bồ kết' }] }), originView: null, fulfillerKind: 'TUBU' }).specs.map((s) => s.key)).not.toContain('pack');
    const many = product({ variations: ['500ml', '1L', '500ml', '2L', '5L'].map((name) => ({ name })) });
    expect(pdpQuickSpecs({ product: many, originView: null, fulfillerKind: 'TUBU' }).specs.find((s) => s.key === 'pack')!.value).toBe('500ml · 1L · 2L · +1');
  });

  it('Thực phẩm Chợ Deli: khung giao nay đặt mai giao theo giờ chốt cấu hình, huy hiệu Thực phẩm tươi', () => {
    const v = pdpQuickSpecs({ product: product({ slug: 'cdl-rau-muong', brand: 'Chợ Deli', variations: [{ sku: 'CDL-1', name: 'Bó 500g' }] }), originView: null, fulfillerKind: 'TUBU', foodCutoff: '20:00' });
    expect(v.specs.find((s) => s.key === 'delivery')!.value).toBe('Nay đặt trước 20:00, mai giao · TP.HCM');
    expect(v.promise?.tone).toBe('food');
  });

  it('Hoa tươi: không ô Hạn dùng, khung giao trong ngày, huy hiệu ảnh bó hoa thật', () => {
    const v = pdpQuickSpecs({ product: product({ slug: 'lveb-bo-hong', brand: 'La Vie Est Belle', variations: [{ name: 'Size M' }] }), originView: null, fulfillerKind: 'MERCHANT' });
    expect(v.specs.map((s) => s.key)).toEqual(['pack', 'delivery']);
    expect(v.specs.find((s) => s.key === 'delivery')!.value).toBe('Hoả tốc từ 2 giờ, 08:00–20:00 · TP.HCM');
    expect(v.promise).toEqual({ tone: 'flower', text: 'Hoa tươi · Có thể xem ảnh bó hoa thật trước khi giao' });
  });

  it('hàng gian hàng tự giao: không ô Khung giao, không huy hiệu (không hứa thay gian hàng)', () => {
    const v = pdpQuickSpecs({ product: product(), originView: null, fulfillerKind: 'MERCHANT' });
    expect(v.specs.map((s) => s.key)).toEqual(['pack']);
    expect(v.promise).toBeNull();
  });

  it('không có khối nguồn gốc (bình giữ nhiệt, túi vải…): không ô "Hạn dùng: In trên bao bì"', () => {
    const v = pdpQuickSpecs({ product: product({ name: 'Bình giữ nhiệt', variations: [{ name: '500ml' }] }), originView: null, fulfillerKind: 'TUBU' });
    expect(v.specs.map((s) => s.key)).not.toContain('lot');
  });

  it('gian hàng tạm nghỉ (UNAVAILABLE): hàng Hoa hay Thực phẩm cũng không hứa khung giao hay cam kết vùng', () => {
    for (const slug of ['lveb-bo-hong', 'cdl-rau-muong']) {
      const v = pdpQuickSpecs({ product: product({ slug }), originView: null, fulfillerKind: 'UNAVAILABLE' });
      expect(v.promise, slug).toBeNull();
      expect(v.specs.map((s) => s.key), slug).not.toContain('delivery');
    }
  });
});

describe('pdpDescriptionFolds', () => {
  it('ngắn thì không gập; dài (đếm chữ đã bỏ thẻ) thì gập', () => {
    expect(pdpDescriptionFolds(['<p>Ngắn gọn</p>'])).toBe(false);
    expect(pdpDescriptionFolds(['a'.repeat(300), `<b>${'b'.repeat(200)}</b>`])).toBe(true);
    expect(pdpDescriptionFolds([`<p>${' '.repeat(900)}</p>`])).toBe(false);
  });
});
