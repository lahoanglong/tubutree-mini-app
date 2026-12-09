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
    const s = verticalShelves({ zoneCards: [{ key: 'food', slug: 'cho-deli' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' } });
    const food = s.find((x) => x.id === 'food')!;
    expect(food.query).toEqual({ storefront: 'cho-deli', limit: HOME_SHELF_MAX });
    expect(food.seeAll).toBe('/thuc-pham');
    expect(verticalShelves({ zoneCards: [{ key: 'gifts', slug: 'x' }] }).some((x) => x.id === 'food')).toBe(false);
  });
  it('khu Hoa chỉ có kệ khi cờ bật đúng true (thiếu, false, null: không)', () => {
    expect(verticalShelves({ flowerZoneEnabled: true }).find((x) => x.id === 'flower')).toMatchObject({ query: { storefront: 'la-vie-est-belle', limit: HOME_SHELF_MAX }, seeAll: '/hoa-tuoi' });
    for (const v of [undefined, false, null]) expect(verticalShelves({ flowerZoneEnabled: v as never }).some((x) => x.id === 'flower')).toBe(false);
  });
  it('luật giao hàng của chủ (09/12): Thực phẩm và Hoa đều ghi "Chỉ giao TP.HCM"; Thực phẩm "Nay đặt · Mai giao (trước 21:00)", Hoa "giao hoả tốc trong ngày"; Enzyme (giao toàn quốc) không có nhãn', () => {
    const s = verticalShelves({ zoneCards: [{ key: 'food', slug: 'a' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, flowerZoneEnabled: true });
    const by = (id: string) => s.find((x) => x.id === id)!;
    expect(by('food').note).toBe('Chỉ giao TP.HCM · Nay đặt · Mai giao (trước 21:00)');
    expect(by('flower').note).toBe('Chỉ giao TP.HCM · Giao hoả tốc trong ngày (08:00–20:00)');
    expect(by('food').cardNote).toBe('Chỉ giao TP.HCM');
    expect(by('flower').cardNote).toBe('Chỉ giao TP.HCM');
    expect(by('enzyme').note).toBeUndefined();
    expect(by('enzyme').cardNote).toBeUndefined();
  });
  it('thứ tự cố định Thực phẩm, Hoa tươi, Enzyme; tiêu đề tiếng Việt ngắn', () => {
    const s = verticalShelves({ zoneCards: [{ key: 'food', slug: 'a' }], foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, flowerZoneEnabled: true });
    expect(s.map((x) => x.id)).toEqual(['food', 'flower', 'enzyme']);
    expect(s.map((x) => x.title)).toEqual(['Thực phẩm', 'Hoa tươi', 'Enzyme']);
  });

  it('có thẻ khu Thực phẩm mà thiếu foodZone (cờ Thực phẩm tắt): không có kệ Thực phẩm (nút "Xem tất cả" sẽ ra 404)', () => {
    expect(verticalShelves({ zoneCards: [{ key: 'food', slug: 'cho-deli' }] }).some((x) => x.id === 'food')).toBe(false);
  });
});
