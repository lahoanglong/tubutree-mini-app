import { describe, expect, it } from 'vitest';
import { flowerFilterLabel, foodFilterLabel, parseFlowerFilter, parseFoodFilter } from './zone-filters';
import { countFlowerSubs, countFoodSubs, filterByFoodSub } from './zone-subcategories';

const items = (n: number, zoneGroup?: string, name = 'Hộp lạ') => Array.from({ length: n }, () => ({ name, ...(zoneGroup ? { zoneGroup } : {}) }));

describe('nhóm theo danh mục đã gán (`zoneGroup` từ API)', () => {
  it('chưa món nào được phân loại: kết quả y như đoán theo tên, nhóm mới không có số đếm', () => {
    expect(countFoodSubs([{ name: 'Cà chua 1kg' }, { name: 'Tôm sú' }, { name: 'Nước mắm Nam Ngư' }])).toEqual({ trung: 0, 'hai-san': 1, 'thit-tuoi': 0, 'trai-cay': 0, 'rau-cu': 1 });
    expect(countFlowerSubs([{ name: 'Lan hồ điệp' }])).toEqual({ 'lan-ho-diep': 1, 'thong-noel': 0, 'ke-chuc-mung': 0, 'gio-hoa': 0, 'bo-hoa': 0 });
  });

  it('danh mục đã gán thắng tên; khoá của khu khác hay khoá lạ thì đoán theo tên như cũ', () => {
    const p = { name: 'Cà chua 1kg', zoneGroup: 'gia-vi' };
    expect(filterByFoodSub([p], 'gia-vi')).toEqual([p]);
    expect(filterByFoodSub([p], 'rau-cu')).toEqual([]);
    expect(filterByFoodSub([{ name: 'Cà chua 1kg', zoneGroup: 'bo-hoa' }], 'rau-cu')).toHaveLength(1);
  });

  it('nhóm mới chỉ hiện khi ít nhất 60% món của khu đã phân loại', () => {
    expect(countFoodSubs([...items(59, 'gia-vi'), ...items(41)])).not.toHaveProperty('gia-vi');
    expect(countFoodSubs([...items(60, 'gia-vi'), ...items(40)])).toMatchObject({ 'gia-vi': 60 });
  });

  it('nhóm mới dưới 3 món vẫn ẩn; nhóm cũ đếm như trước', () => {
    const food = countFoodSubs([...items(10, 'gia-vi'), ...items(2, 'do-uong'), ...items(1, 'trung')]);
    expect(food).not.toHaveProperty('do-uong');
    expect(food.trung).toBe(1);
    expect(countFlowerSubs([...items(9, 'bo-hoa'), ...items(3, 'binh-hoa')])).toMatchObject({ 'bo-hoa': 9, 'binh-hoa': 3 });
  });

  it('đang lọc theo dịp hay giá: xét đủ hàng trên cả khu, số đếm theo danh sách đã lọc', () => {
    const zone = [...items(80, 'bo-hoa'), ...items(3, 'binh-hoa'), ...items(17)];
    const filtered = [...items(2, 'binh-hoa'), ...items(8)];
    expect(countFlowerSubs(filtered)).not.toHaveProperty('binh-hoa');
    expect(countFlowerSubs(filtered, zone)).toMatchObject({ 'binh-hoa': 2, 'bo-hoa': 0 });
  });

  it('đường dẫn và nhãn nhận nhóm mới, khoá lạ vẫn bị bỏ', () => {
    expect(parseFoodFilter({ nhom: 'gia-vi' })).toEqual({ group: 'gia-vi' });
    expect(foodFilterLabel({ group: 'do-kho' })).toBe('Mì, bún & đồ khô');
    expect(parseFlowerFilter({ loai: 'binh-hoa' }).kind).toBe('binh-hoa');
    expect(flowerFilterLabel({ occasion: null, band: null, kind: 'nen-nuoc-hoa' })).toBe('Nến & nước hoa');
    expect(parseFoodFilter({ nhom: 'binh-hoa' })).toEqual({ group: null });
  });
});
