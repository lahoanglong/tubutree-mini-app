import { describe, expect, it } from 'vitest';
import { SUGGEST_CHIP_MAX, SUGGEST_HOME_CAP, SUGGEST_MAX, SUGGEST_MAX_DESKTOP, suggestChips, suggestHomeSlice, suggestLimit, vnDateSeed } from './home-suggest';
import { homeCopy } from './home-copy';

describe('vnDateSeed', () => {
  it('lấy ngày theo giờ Việt Nam (UTC+7), không theo UTC', () => {
    expect(vnDateSeed(Date.UTC(2026, 9, 31, 16, 59))).toBe('20261031');
    expect(vnDateSeed(Date.UTC(2026, 9, 31, 17, 0))).toBe('20261101');
    expect(vnDateSeed(Date.UTC(2026, 11, 31, 18, 30))).toBe('20270101');
  });
  it('số rác trả về ngày hợp lệ, không "NaN"', () => {
    expect(vnDateSeed(Number.NaN)).toMatch(/^\d{8}$/);
  });
  it('cùng một ngày VN → cùng seed; sang ngày khác → khác', () => {
    expect(vnDateSeed(Date.UTC(2026, 9, 31, 1))).toBe(vnDateSeed(Date.UTC(2026, 9, 31, 15)));
    expect(vnDateSeed(Date.UTC(2026, 9, 31, 1))).not.toBe(vnDateSeed(Date.UTC(2026, 10, 1, 1)));
  });
});

describe('suggestChips', () => {
  const cat = (id: string, productCount: number) => ({ id, name: `Danh mục ${id}`, productCount });
  it('"Tất cả" rồi tối đa 4 danh mục nhiều sản phẩm nhất', () => {
    const chips = suggestChips([cat('a', 3), cat('b', 9), cat('c', 5), cat('d', 7), cat('e', 1), cat('f', 6)]);
    expect(SUGGEST_CHIP_MAX).toBe(4);
    expect(chips.map((c) => c.categoryId)).toEqual([null, 'b', 'd', 'f', 'c']);
    expect(chips[0]).toMatchObject({ key: 'all', label: 'Tất cả' });
  });
  it('bỏ danh mục không có sản phẩm hoặc thiếu productCount (API cũ)', () => {
    expect(suggestChips([cat('a', 0), { id: 'b', name: 'B' }]).map((c) => c.categoryId)).toEqual([null]);
  });
  it('hoà số sản phẩm thì giữ thứ tự đầu vào; đầu vào rỗng chỉ có "Tất cả"', () => {
    expect(suggestChips([cat('x', 2), cat('y', 2)]).map((c) => c.categoryId)).toEqual([null, 'x', 'y']);
    expect(suggestChips([])).toHaveLength(1);
  });
});

describe('suggestLimit', () => {
  it('điện thoại dừng ở 100 món, máy tính ở 48', () => {
    expect(SUGGEST_MAX).toBe(100);
    expect(SUGGEST_MAX_DESKTOP).toBe(48);
    expect(suggestLimit(100, false)).toEqual({ hasMore: false, max: 100 });
    expect(suggestLimit(99, false).hasMore).toBe(true);
    expect(suggestLimit(48, true)).toEqual({ hasMore: false, max: 48 });
    expect(suggestLimit(20, true).hasMore).toBe(true);
  });
});

describe('suggestHomeSlice: lưới Gợi ý Trang chủ có trần, không cuộn vô tận', () => {
  const n = (k: number) => Array.from({ length: k }, (_, i) => i);
  it('trần 12 món (8 đến 12, chia đều 2/3/4/6 cột)', () => {
    expect(SUGGEST_HOME_CAP).toBe(12);
    expect(SUGGEST_HOME_CAP % 2 + SUGGEST_HOME_CAP % 3 + SUGGEST_HOME_CAP % 4 + SUGGEST_HOME_CAP % 6).toBe(0);
  });
  it('đã tải 168 món thì chỉ trả 12 và không tải thêm', () => {
    expect(suggestHomeSlice(n(168), true)).toEqual({ items: n(12), fill: false });
  });
  it('đúng 12 món còn trang sau: không tải thêm', () => {
    expect(suggestHomeSlice(n(12), true).fill).toBe(false);
  });
  it('kệ trên chiếm gần hết trang đầu: thiếu món mà còn trang sau thì tải tiếp ngầm', () => {
    expect(suggestHomeSlice(n(5), true)).toEqual({ items: n(5), fill: true });
  });
  it('hết trang thì dừng với số món đang có', () => {
    expect(suggestHomeSlice(n(5), false)).toEqual({ items: n(5), fill: false });
    expect(suggestHomeSlice([], false)).toEqual({ items: [], fill: false });
  });
});

describe('homeCopy.suggest.shopAll', () => {
  it('kèm số món thật khi API trả tổng, không thì chỉ lời mời', () => {
    expect(homeCopy.suggest.shopAll(168)).toBe('Khám phá tất cả (168 sản phẩm)');
    expect(homeCopy.suggest.shopAll(0)).toBe('Khám phá tất cả');
    expect(homeCopy.suggest.shopAll(undefined)).toBe('Khám phá tất cả');
  });
  it('vừa một dòng nút ở 375px (tối đa 31 ký tự với tổng 4 chữ số)', () => {
    expect(homeCopy.suggest.shopAll(9999).length).toBeLessThanOrEqual(31);
  });
});
