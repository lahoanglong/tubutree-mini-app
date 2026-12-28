import { describe, expect, it } from 'vitest';
import { giftSearchLink } from './gift-search';

describe('Lối tới bộ quà ở đầu kết quả tìm (app-core)', () => {
  it.each(['quà tết', 'giỏ quà', 'hộp quà', 'Quà Tết', 'qua tet', 'mứt tết', 'set quà biếu sếp', 'tết', 'bộ quà', 'quà cho mẹ', 'quà tét', 'quà têt'])('web, trang Tết mở: "%s" tới /tet', (q) => {
    expect(giftSearchLink(q, 'web', true)).toEqual({ href: '/tet', label: 'Xem bộ quà Tết' });
  });

  it('web, trang Tết đóng: tới /bo-qua-tang', () => {
    expect(giftSearchLink('giỏ quà', 'web', false)).toEqual({ href: '/bo-qua-tang', label: 'Xem bộ quà tặng' });
  });

  it('Mini App không có trang Tết: luôn tới combo quà', () => {
    expect(giftSearchLink('quà tết', 'miniapp', true)).toEqual({ href: '/gift-combos', label: 'Xem bộ quà tặng' });
  });

  it.each(['', 'bánh tét', 'banh tet', 'quả cam', 'nước giặt', 'tettra', 'quà vặt', 'qua vat', 'quà vặt healthy'])('"%s" không có lối quà', (q) => {
    expect(giftSearchLink(q, 'web', true)).toBeNull();
  });
});
