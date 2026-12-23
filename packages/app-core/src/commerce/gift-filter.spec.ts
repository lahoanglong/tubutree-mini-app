import { describe, expect, it } from 'vitest';
import type { ComboView } from './bundle-combo';
import { FORBIDDEN_TERMS } from '../shop-copy';
import { GIFT_FILTER_COPY, NO_GIFT_FILTER, applyGiftFilter, comboRecipients, giftFilterOptions, giftPriceBands } from './gift-filter';

const combo = (id: string, comboTotal: number, names: string[] = ['Nước lau sàn', 'Nước rửa chén']): ComboView =>
  ({ id, title: `Combo ${id}`, pct: 10, total: comboTotal, comboTotal, lines: [], items: names.map((name, i) => ({ id: `${id}-${i}`, slug: `${id}-${i}`, name })) }) as unknown as ComboView;

const inBand = (t: number, b: { min: number; max: number | null }) => t >= b.min && (b.max === null || t < b.max);

describe('giftPriceBands: tầm giá suy ra từ giá combo đang bán', () => {
  it('ít hơn hai combo, hay mọi combo gần như cùng giá: không có tầm giá để chọn', () => {
    expect(giftPriceBands([])).toEqual([]);
    expect(giftPriceBands([300_000])).toEqual([]);
    expect(giftPriceBands([300_000, 300_000, 300_000])).toEqual([]);
    expect(giftPriceBands([300_100, 300_200])).toEqual([]);
  });

  it('ba combo: hai tầm, mốc tròn nằm giữa hai giá, nhãn là số tính từ dữ liệu', () => {
    expect(giftPriceBands([412_300, 268_500, 655_900])).toEqual([
      { key: '0-400000', min: 0, max: 400_000, label: 'Dưới 400.000đ' },
      { key: '400000-', min: 400_000, max: null, label: 'Từ 400.000đ' },
    ]);
  });

  it('từ sáu combo: ba tầm, tầm nào cũng có combo, mỗi giá thuộc đúng một tầm', () => {
    const totals = [90_000, 150_000, 230_000, 310_000, 620_000, 1_250_000];
    const bands = giftPriceBands(totals);
    expect(bands).toHaveLength(3);
    expect(bands[1]!.label).toMatch(/^[\d.]+đ – [\d.]+đ$/);
    for (const t of totals) expect(bands.filter((b) => inBand(t, b))).toHaveLength(1);
    for (const b of bands) expect(totals.some((t) => inBand(t, b))).toBe(true);
  });

  it('giá trùng nhiều vẫn không sinh tầm rỗng hay hai tầm trùng mốc', () => {
    const totals = [200_000, 200_000, 200_000, 200_000, 200_000, 900_000];
    const bands = giftPriceBands(totals);
    for (const b of bands) expect(totals.some((t) => inBand(t, b))).toBe(true);
    expect(new Set(bands.map((b) => b.key)).size).toBe(bands.length);
  });
});

describe('comboRecipients: người nhận suy từ món trong combo', () => {
  it('có món lau dọn, giặt rửa: chỉ gia đình', () => {
    expect(comboRecipients(combo('a', 1, ['Nước giặt hương cam Fuwa3e 3.5L', 'Lau đa năng 2L']))).toEqual(['family']);
    expect(comboRecipients(combo('b', 1, ['Trà gạo lứt', 'Nước rửa chén 500ml']))).toEqual(['family']);
    expect(comboRecipients(combo('v', 1, ['Nước ngâm rửa thực phẩm 1L', 'Vệ sinh nhà tắm và toilet']))).toEqual(['family']);
  });

  it('toàn đồ ăn, đồ uống: gia đình và đối tác, đồng nghiệp', () => {
    expect(comboRecipients(combo('c', 1, ['Cà phê rang xay', 'Mật hoa dừa cô đặc']))).toEqual(['family', 'work']);
  });

  it('chữ Unicode tổ hợp (NFD) vẫn nhận ra', () => {
    expect(comboRecipients(combo('d', 1, ['Cà phê rang xay', 'Trà gừng'].map((s) => s.normalize('NFD'))))).toEqual(['family', 'work']);
  });

  it('không nhận ra món: không gán người nhận nào, không đoán', () => {
    expect(comboRecipients(combo('e', 1, ['Món lạ', 'Món khác']))).toEqual([]);
    expect(comboRecipients(combo('f', 1, ['Cà phê rang xay', 'Món lạ']))).toEqual([]);
  });

  it('tên món có chữ "trà" nhưng là hàng tẩy rửa: không thành quà biếu đối tác', () => {
    expect(comboRecipients(combo('g', 1, ['Nước rửa chén hương trà xanh', 'Cà phê']))).toEqual(['family']);
  });

  it('đồ chăm sóc cá nhân có chữ "trà", "yến": không thành quà biếu đối tác', () => {
    for (const names of [['Dầu gội trà xanh', 'Sữa tắm yến mạch'], ['Kem đánh răng trà xanh', 'Cà phê'], ['Xịt phòng hương trà trắng', 'Trà gừng'], ['Nước súc miệng trà xanh', 'Trà gừng'], ['Kem dưỡng da trà xanh', 'Mật ong']]) {
      expect(comboRecipients(combo('h', 1, names)), names.join(' + ')).toEqual(['family']);
    }
  });
});

describe('giftFilterOptions và applyGiftFilter', () => {
  const clean = combo('clean', 268_500);
  const food = combo('food', 655_900, ['Cà phê rang xay', 'Trà gừng']);

  it('chỉ đưa ra lựa chọn thật sự thu hẹp danh sách: mọi combo cùng hợp một nhóm thì không hỏi người nhận', () => {
    expect(giftFilterOptions([clean, combo('c2', 500_000)]).recipients).toEqual([]);
    expect(giftFilterOptions([clean, food]).recipients).toEqual(['work']);
  });

  it('lọc theo từng điều kiện và cả hai; thứ tự combo giữ nguyên', () => {
    const all = [clean, food];
    const { bands } = giftFilterOptions(all);
    expect(applyGiftFilter(all, NO_GIFT_FILTER)).toEqual(all);
    expect(applyGiftFilter(all, { band: bands[0]!.key, recipient: null })).toEqual([clean]);
    expect(applyGiftFilter(all, { band: null, recipient: 'work' })).toEqual([food]);
    expect(applyGiftFilter(all, { band: bands[0]!.key, recipient: 'work' })).toEqual([]);
  });

  it('lựa chọn cũ không còn trong danh sách mới (combo vừa hết hàng) thì bỏ qua, không làm trang trống', () => {
    expect(applyGiftFilter([clean], { band: '400000-', recipient: 'work' })).toEqual([clean]);
  });

  it('chữ: không số tiền viết sẵn, không từ cấm', () => {
    const texts = [GIFT_FILTER_COPY.priceLabel, GIFT_FILTER_COPY.recipientLabel, GIFT_FILTER_COPY.none, GIFT_FILTER_COPY.clear, ...Object.values(GIFT_FILTER_COPY.recipients)];
    for (const t of texts) {
      expect(t).not.toMatch(/\d/);
      for (const f of FORBIDDEN_TERMS) expect(f.pattern.test(t), t).toBe(false);
    }
  });
});
