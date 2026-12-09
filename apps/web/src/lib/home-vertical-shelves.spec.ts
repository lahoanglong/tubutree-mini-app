import { describe, expect, it } from 'vitest';
import { HOME_SHELF_MAX, verticalShelves } from './home-vertical-shelves';

describe('verticalShelves (kệ theo mảng ở Trang chủ)', () => {
  it('luôn có kệ Enzyme (tìm theo từ khoá, tối đa HOME_SHELF_MAX món), xem tất cả vào trang tìm kiếm', () => {
    const s = verticalShelves({});
    expect(s.map((x) => x.id)).toEqual(['enzyme']);
    expect(s[0]!.query).toEqual({ q: 'enzyme', limit: HOME_SHELF_MAX });
    expect(s[0]!.seeAll).toBe('/san-pham?q=enzyme');
    expect(HOME_SHELF_MAX).toBeLessThanOrEqual(8);
  });
  it('khu Thực phẩm chỉ có kệ khi cấu hình công khai có thẻ khu food: lấy theo slug gian hàng của khu, xem tất cả là /thuc-pham', () => {
    const s = verticalShelves({ zoneCards: [{ key: 'food', slug: 'cho-deli' }] });
    const food = s.find((x) => x.id === 'food')!;
    expect(food.query).toEqual({ storefront: 'cho-deli', limit: HOME_SHELF_MAX });
    expect(food.seeAll).toBe('/thuc-pham');
    expect(verticalShelves({ zoneCards: [{ key: 'gifts', slug: 'x' }] }).some((x) => x.id === 'food')).toBe(false);
  });
  it('khu Hoa chỉ có kệ khi cờ bật đúng true (thiếu, false, null: không)', () => {
    expect(verticalShelves({ flowerZoneEnabled: true }).find((x) => x.id === 'flower')).toMatchObject({ query: { storefront: 'la-vie-est-belle', limit: HOME_SHELF_MAX }, seeAll: '/hoa-tuoi' });
    for (const v of [undefined, false, null]) expect(verticalShelves({ flowerZoneEnabled: v as never }).some((x) => x.id === 'flower')).toBe(false);
  });
  it('thứ tự cố định Thực phẩm, Hoa tươi, Enzyme; tiêu đề tiếng Việt ngắn', () => {
    const s = verticalShelves({ zoneCards: [{ key: 'food', slug: 'a' }], flowerZoneEnabled: true });
    expect(s.map((x) => x.id)).toEqual(['food', 'flower', 'enzyme']);
    expect(s.map((x) => x.title)).toEqual(['Thực phẩm', 'Hoa tươi', 'Enzyme']);
  });
});
