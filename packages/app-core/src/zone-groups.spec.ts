import { describe, expect, it } from 'vitest';
import { flowerFilterLabel, foodFilterLabel, parseFlowerFilter, parseFoodFilter } from './zone-filters';
import { countFlowerSubs, countFoodSubs, filterByFoodSub } from './zone-subcategories';

const items = (n: number, zoneGroup?: string, name = 'Hộp lạ') => Array.from({ length: n }, () => ({ name, ...(zoneGroup ? { zoneGroup } : {}) }));

describe('nhóm theo danh mục đã gán (`zoneGroup` từ API)', () => {
  it('chưa món nào được phân loại: đếm theo tên; hoa có nhóm không đoán được từ tên thì nhóm đó không có số đếm', () => {
    expect(countFoodSubs([{ name: 'Cà chua 1kg' }, { name: 'Tôm sú' }, { name: 'Nước mắm Nam Ngư' }, { name: 'Phở Bò Vifon 65g' }])).toEqual({ trung: 0, 'hai-san': 1, 'thit-tuoi': 0, 'trai-cay': 0, 'rau-cu': 1, 'gia-vi': 1, 'do-kho': 1, 'do-uong': 0 });
    expect(countFlowerSubs([{ name: 'Lan hồ điệp' }])).toEqual({ 'lan-ho-diep': 1, 'thong-noel': 0, 'ke-chuc-mung': 0, 'gio-hoa': 0, 'bo-hoa': 0 });
  });

  it('danh mục đã gán thắng tên; khoá của khu khác hay khoá lạ thì đoán theo tên như cũ', () => {
    const p = { name: 'Cà chua 1kg', zoneGroup: 'gia-vi' };
    expect(filterByFoodSub([p], 'gia-vi')).toEqual([p]);
    expect(filterByFoodSub([p], 'rau-cu')).toEqual([]);
    expect(filterByFoodSub([{ name: 'Cà chua 1kg', zoneGroup: 'bo-hoa' }], 'rau-cu')).toHaveLength(1);
  });

  it('thực phẩm: món đã gán và món đoán theo tên cộng chung một nhóm, không cần đủ tỉ lệ phân loại', () => {
    const list = [...items(1, 'gia-vi'), { name: 'Hạt Nêm Knorr 400g' }, ...items(50)];
    expect(countFoodSubs(list)).toMatchObject({ 'gia-vi': 2, 'do-kho': 0, 'do-uong': 0 });
    expect(filterByFoodSub(list, 'gia-vi')).toHaveLength(2);
  });

  it('hoa: nhóm không đoán được từ tên chỉ hiện khi ít nhất 60% món của khu đã phân loại và nhóm có từ 3 món', () => {
    expect(countFlowerSubs([...items(59, 'binh-hoa'), ...items(41)])).not.toHaveProperty('binh-hoa');
    expect(countFlowerSubs([...items(60, 'binh-hoa'), ...items(40)])).toMatchObject({ 'binh-hoa': 60 });
    expect(countFlowerSubs([...items(9, 'bo-hoa'), ...items(2, 'binh-hoa')])).not.toHaveProperty('binh-hoa');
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
    expect(foodFilterLabel({ group: 'do-kho' })).toBe('Mì, bún, đồ khô');
    expect(parseFlowerFilter({ loai: 'binh-hoa' }).kind).toBe('binh-hoa');
    expect(flowerFilterLabel({ occasion: null, band: null, kind: 'nen-nuoc-hoa' })).toBe('Nến & nước hoa');
    expect(parseFoodFilter({ nhom: 'binh-hoa' })).toEqual({ group: null });
  });
});
