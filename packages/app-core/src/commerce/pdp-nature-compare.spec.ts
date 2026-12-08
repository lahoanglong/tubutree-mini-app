import { describe, expect, it } from 'vitest';
import { NATURE_COMPARE_COPY, natureCompareApplies, natureCompareShown } from './pdp-nature-compare';

describe('natureCompareApplies', () => {
  it('tên có enzyme/bồ hòn/vỏ dứa (không phân biệt hoa thường, có hoặc không dấu)', () => {
    for (const name of ['Nước rửa chén Enzyme Dứa', 'Nước giặt BỒ HÒN', 'bo hon 1L', 'Xịt vỏ dứa']) expect(natureCompareApplies({ name })).toBe(true);
  });
  it('thành phần có enzyme thì đủ cơ sở dù tên không nói', () => {
    expect(natureCompareApplies({ name: 'Nước rửa tay', ingredients: [{ name: 'Enzyme vỏ dứa' }] })).toBe(true);
  });
  it('không nhắc enzyme ở đâu: không bảng', () => {
    expect(natureCompareApplies({ name: 'Dầu gội bưởi', ingredients: [{ name: 'Chiết xuất bưởi' }] })).toBe(false);
    expect(natureCompareApplies({ name: 'Túi vải', ingredients: null })).toBe(false);
    expect(natureCompareApplies({ name: 'Túi vải' })).toBe(false);
  });
});

describe('natureCompareShown', () => {
  const p = { name: 'Nước rửa chén Enzyme' };
  it('chỉ boolean true thật mới bật', () => {
    expect(natureCompareShown(true, p)).toBe(true);
    for (const f of [false, 'true', 1, null, undefined]) expect(natureCompareShown(f, p)).toBe(false);
  });
  it('cờ bật nhưng sản phẩm không đủ cơ sở: ẩn', () => {
    expect(natureCompareShown(true, { name: 'Dầu gội bưởi' })).toBe(false);
  });
});

describe('NATURE_COMPARE_COPY', () => {
  it('không nêu nhãn hiệu, không hứa tuyệt đối', () => {
    const text = JSON.stringify(NATURE_COMPARE_COPY).toLowerCase();
    for (const w of ['an toàn tuyệt đối', 'không độc hại', '100%', 'tốt hơn', 'vượt trội', 'diệt khuẩn']) expect(text).not.toContain(w);
    expect(NATURE_COMPARE_COPY.rows.length).toBeGreaterThanOrEqual(3);
  });
});
