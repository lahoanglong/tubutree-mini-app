import { describe, expect, it } from 'vitest';
import {
  FLOWER_SUBCATEGORIES, FOOD_SUBCATEGORIES, classifyFlowerSub, classifyFoodSub, countFlowerSubs, countFoodSubs, filterByFlowerSub, filterByFoodSub,
} from './zone-subcategories';

describe('classifyFoodSub', () => {
  it.each([
    ['Cà chua bi 500g', 'rau-cu'],
    ['Rau muống 1kg', 'rau-cu'],
    ['Củ cải trắng', 'rau-cu'],
    ['Nấm kim châm 150g', 'rau-cu'],
    ['Thịt ba chỉ heo 500g', 'thit-tuoi'],
    ['Sườn non 1kg', 'thit-tuoi'],
    ['Đùi gà tươi', 'thit-tuoi'],
    ['Cá hồi phi lê 300g', 'hai-san'],
    ['Tôm sú size 30', 'hai-san'],
    ['Mực ống tươi', 'hai-san'],
    ['Trứng gà ta hộp 10', 'trung'],
    ['Trứng vịt muối', 'trung'],
    ['Táo Envy nhập khẩu', 'trai-cay'],
    ['Xoài cát Hoà Lộc', 'trai-cay'],
    ['Dưa hấu không hạt', 'trai-cay'],
  ])('%s → %s', (name, key) => expect(classifyFoodSub(name)).toBe(key));

  it('"cá" (hải sản) không nhầm "cà" (rau củ)', () => {
    expect(classifyFoodSub('Cà rốt Đà Lạt')).toBe('rau-cu');
    expect(classifyFoodSub('Cá basa fillet')).toBe('hai-san');
  });
  it('trứng thắng thịt/gà: "Trứng gà" là trứng, không phải thịt', () => expect(classifyFoodSub('Trứng gà công nghiệp')).toBe('trung'));
  it('khớp theo từ nguyên vẹn: "bò" không dính trong "bòn bon", "cam" không dính trong "camera"', () => {
    expect(classifyFoodSub('Camera')).toBeNull();
    expect(classifyFoodSub('Bòn bon')).toBeNull();
  });
  it('không khớp nhóm nào → null (chỉ hiện ở Tất cả)', () => {
    expect(classifyFoodSub('Nước mắm Phú Quốc 500ml')).toBeNull();
    expect(classifyFoodSub('')).toBeNull();
  });
  it('dấu tổ hợp (NFD) và chữ HOA vẫn khớp', () => {
    expect(classifyFoodSub('TÔM SÚ'.normalize('NFD'))).toBe('hai-san');
    expect(classifyFoodSub('Rau Cải'.normalize('NFD'))).toBe('rau-cu');
  });
});

describe('classifyFlowerSub', () => {
  it.each([
    ['Bó hoa hồng đỏ 20 bông', 'bo-hoa'],
    ['Bouquet tulip', 'bo-hoa'],
    ['Giỏ hoa hướng dương', 'gio-hoa'],
    ['Lẵng hoa chúc mừng sinh nhật', 'gio-hoa'],
    ['Lan hồ điệp trắng 5 cành', 'lan-ho-diep'],
    ['Chậu Hồ Điệp vàng', 'lan-ho-diep'],
    ['Kệ hoa khai trương 2 tầng', 'ke-chuc-mung'],
    ['Kệ chúc mừng cao cấp', 'ke-chuc-mung'],
    ['Cây thông Noel 1m2', 'thong-noel'],
    ['Thông Noel mini để bàn', 'thong-noel'],
  ])('%s → %s', (name, key) => expect(classifyFlowerSub(name)).toBe(key));

  it('lan hồ điệp thắng giỏ/bó khi tên có cả hai', () => expect(classifyFlowerSub('Giỏ lan hồ điệp')).toBe('lan-ho-diep'));
  it('tên có "hoa" mà không nêu hình thức → bó hoa (mặc định của tiệm)', () => expect(classifyFlowerSub('Hoa hồng Ecuador')).toBe('bo-hoa'));
  it('nước hoa và món không có chữ hoa → null, không bị nhét vào Bó hoa', () => {
    expect(classifyFlowerSub('Nước hoa Ceryneian Stem')).toBeNull();
    expect(classifyFlowerSub('Gấu bông Teddy')).toBeNull();
  });
});

describe('lọc và đếm', () => {
  const food = [{ name: 'Cà chua' }, { name: 'Cá hồi' }, { name: 'Thịt bò' }, { name: 'Muối biển' }];
  it('filterByFoodSub: null = nguyên danh sách (bản sao); có nhóm = chỉ món nhóm đó', () => {
    expect(filterByFoodSub(food, null)).toEqual(food);
    expect(filterByFoodSub(food, null)).not.toBe(food);
    expect(filterByFoodSub(food, 'hai-san').map((p) => p.name)).toEqual(['Cá hồi']);
    expect(filterByFoodSub(food, 'trung')).toEqual([]);
  });
  it('countFoodSubs: đủ năm khoá, món lạ không tính', () => {
    expect(countFoodSubs(food)).toEqual({ trung: 0, 'hai-san': 1, 'thit-tuoi': 1, 'trai-cay': 0, 'rau-cu': 1 });
    expect(Object.keys(countFoodSubs([]))).toHaveLength(FOOD_SUBCATEGORIES.length);
  });
  it('flower: lọc và đếm', () => {
    const fl = [{ name: 'Bó hoa hồng' }, { name: 'Giỏ hoa' }, { name: 'Cây thông Noel' }, { name: 'Nước hoa X' }];
    expect(filterByFlowerSub(fl, 'thong-noel').map((p) => p.name)).toEqual(['Cây thông Noel']);
    expect(countFlowerSubs(fl)).toEqual({ 'lan-ho-diep': 0, 'thong-noel': 1, 'ke-chuc-mung': 0, 'gio-hoa': 1, 'bo-hoa': 1 });
    expect(Object.keys(countFlowerSubs([]))).toHaveLength(FLOWER_SUBCATEGORIES.length);
  });
  it('khoá duy nhất và nhãn đúng bản PO chốt', () => {
    expect(FOOD_SUBCATEGORIES.map((c) => c.label).sort()).toEqual(['Hải sản', 'Rau củ', 'Thịt tươi', 'Trái cây', 'Trứng'].sort());
    expect(FLOWER_SUBCATEGORIES.map((c) => c.label).sort()).toEqual(['Bó hoa', 'Giỏ hoa', 'Kệ chúc mừng', 'Lan hồ điệp', 'Thông Noel'].sort());
  });
});
