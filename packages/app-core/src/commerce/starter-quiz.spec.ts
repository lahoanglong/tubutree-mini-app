import { describe, expect, it } from 'vitest';
import type { ComboView } from './bundle-combo';
import { pickStarterCombos, starterAreasCovered, starterQuizShown, STARTER_AREAS } from './starter-quiz';

const combo = (id: string, names: string[], total: number, comboTotal: number): ComboView =>
  ({ id, title: id, pct: 10, items: names.map((name, i) => ({ id: `${id}${i}`, slug: `${id}${i}`, name, brandLine: null, price: 1 })), lines: [], total, comboTotal }) as unknown as ComboView;

const KITCHEN = combo('k', ['Nước rửa chén bồ hòn'], 100_000, 90_000);
const LAUNDRY = combo('l', ['Nước giặt enzyme', 'Xả vải'], 200_000, 170_000);
const BOTH = combo('b', ['Nước rửa chén', 'Nước giặt'], 150_000, 135_000);
const OTHER = combo('o', ['Túi vải'], 50_000, 45_000);

describe('starterAreasCovered', () => {
  it('khớp từ khoá ở tên món, có dấu và không dấu, chỉ xét khu vực đã chọn', () => {
    expect(starterAreasCovered(BOTH, STARTER_AREAS)).toEqual(['kitchen', 'laundry']);
    expect(starterAreasCovered(BOTH, ['cleaning'])).toEqual([]);
    expect(starterAreasCovered(combo('x', ['nuoc giat'], 1, 1), ['laundry'])).toEqual(['laundry']);
  });
});

describe('pickStarterCombos', () => {
  it('không chọn khu vực nào thì rỗng', () => {
    expect(pickStarterCombos([KITCHEN, LAUNDRY], { areas: [], household: null })).toEqual([]);
  });
  it('bỏ combo không phủ khu vực nào; phủ nhiều khu vực hơn xếp trước dù tiết kiệm ít hơn', () => {
    const r = pickStarterCombos([OTHER, LAUNDRY, KITCHEN, BOTH], { areas: ['kitchen', 'laundry'], household: null }, 3);
    expect(r.map((c) => c.id)).toEqual(['b', 'l', 'k']);
  });
  it('cùng số khu vực thì tiết kiệm nhiều hơn xếp trước', () => {
    const r = pickStarterCombos([KITCHEN, combo('k2', ['Nước rửa chén lớn'], 300_000, 240_000)], { areas: ['kitchen'], household: null });
    expect(r.map((c) => c.id)).toEqual(['k2', 'k']);
  });
  it('số người chỉ phân thắng bại khi phủ và tiết kiệm bằng nhau', () => {
    const small = combo('s', ['Nước rửa chén'], 100_000, 90_000);
    const big = combo('g', ['Nước rửa chén', 'Bột tẩy dầu bếp'], 100_000, 90_000);
    expect(pickStarterCombos([big, small], { areas: ['kitchen'], household: 'small' }).map((c) => c.id)).toEqual(['s', 'g']);
    expect(pickStarterCombos([small, big], { areas: ['kitchen'], household: 'large' }).map((c) => c.id)).toEqual(['g', 's']);
  });
  it('giới hạn số combo trả về, tối thiểu 1', () => {
    expect(pickStarterCombos([KITCHEN, BOTH, LAUNDRY], { areas: ['kitchen', 'laundry'], household: null }, 1)).toHaveLength(1);
    expect(pickStarterCombos([KITCHEN, BOTH], { areas: ['kitchen'], household: null }, 0)).toHaveLength(1);
  });
});

describe('starterQuizShown', () => {
  it('chỉ boolean true thật mới bật', () => {
    expect(starterQuizShown(true)).toBe(true);
    for (const v of [false, 'true', 1, null, undefined]) expect(starterQuizShown(v)).toBe(false);
  });
});
