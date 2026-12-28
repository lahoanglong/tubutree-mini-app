import { describe, expect, it } from 'vitest';
import { tileBodyHeight, TILE_METRICS } from './tile-metrics';

describe('tileBodyHeight', () => {
  it('grid: đệm 8 + nhãn hiệu 16 + tên 44 + 4 + giá 20 + 2 + meta 16 + đệm 8', () => {
    expect(tileBodyHeight('grid', { brand: true })).toBe(118);
    expect(tileBodyHeight('grid', { brand: false })).toBe(102);
  });
  it('hàng nhãn riêng (label) thêm đúng 22px ở grid và rail-md (đủ chỗ cho viên nhãn cao 20px cộng lề 1px); mặc định không thêm nên Mini giữ số đo cũ', () => {
    expect(tileBodyHeight('grid', { brand: true, label: true })).toBe(118 + TILE_METRICS.label);
    expect(tileBodyHeight('rail-md', { brand: true, label: true })).toBe(134 + TILE_METRICS.label);
    expect(tileBodyHeight('grid', { brand: true, label: false })).toBe(tileBodyHeight('grid', { brand: true }));
    expect(TILE_METRICS.label).toBe(22);
    expect(TILE_METRICS.label).toBeGreaterThanOrEqual(20 + 1);
  });
  it('rail-md như grid có nhãn hiệu, thêm dòng giá gạch xếp chồng', () => {
    expect(tileBodyHeight('rail-md', { brand: true })).toBe(134);
  });
  it('rank không nhãn hiệu, rail-sm tên caption hai dòng', () => {
    expect(tileBodyHeight('rank')).toBe(118);
    expect(tileBodyHeight('rail-sm')).toBe(96);
  });
  it('flash hiện tên hai dòng caption như rail-sm: thẻ Giá sốc không cụt còn vài chữ', () => {
    expect(tileBodyHeight('flash')).toBe(tileBodyHeight('rail-sm'));
    expect(tileBodyHeight('flash')).toBe(96);
  });
  it('flash thêm 16 khi có note và cộng chiều cao footer', () => {
    expect(tileBodyHeight('flash', { note: true })).toBe(112);
    expect(tileBodyHeight('flash', { note: true, footer: 28 })).toBe(140);
  });
  it('line cố định 80 (ảnh 64 + 2 x 8)', () => {
    expect(tileBodyHeight('line')).toBe(80);
  });
  it('brand mặc định theo biến thể: grid và rail-md có, còn lại không', () => {
    expect(tileBodyHeight('grid')).toBe(118);
    expect(tileBodyHeight('rail-md')).toBe(134);
  });
});
