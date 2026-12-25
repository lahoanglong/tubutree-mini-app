import { describe, expect, it } from 'vitest';
import {
  FLOWER_SUBCATEGORIES, FOOD_GROUPS_ALL, FOOD_SUBCATEGORIES, classifyFlowerSub, classifyFoodSub, countFlowerSubs, countFoodSubs, filterByFlowerSub, filterByFoodSub,
  type FoodSubKey,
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

/** Tên thật của gian hàng (23/12/2026, gồm vài món đang ẩn có thể bán lại), nhãn do người đọc tên gán; null = không thuộc năm nhóm, chỉ hiện ở "Tất cả". */
const REAL_FOOD: readonly (readonly [string, FoodSubKey | null])[] = [
  // Rau củ mượn tên con vật hoặc trái cây
  ['Rau càng cua (kg)', 'rau-cu'],
  ['Cải bó xôi ( rau chân vịt ) (kg)', 'rau-cu'],
  ['Nấm đùi gà nhỏ, 200g/túi (Túi)', 'rau-cu'],
  ['Rau rừng (cóc, nhái, xị...) (kg)', 'rau-cu'],
  ['Rau thơm 5 loại, túi 500gr (kg)', 'rau-cu'],
  ['Ngải bún (ngãi cá) (kg)', 'rau-cu'],
  ['Bắp chuối bào (kg)', 'rau-cu'],
  ['Cây chuối bào (kg)', 'rau-cu'],
  ['Lá chuối (kg)', 'rau-cu'],
  ['Lá cóc (kg)', 'rau-cu'],
  ['Lá dứa 800~1kg/bó', 'rau-cu'],
  ['Rong nho tươi (kg)', 'rau-cu'],
  ['Củ hủ dừa non (kg)', 'rau-cu'],
  ['Ớt Ba Chi xanh (kg)', 'rau-cu'],
  ['Tỏi lột tép loại 1 (kg)', 'rau-cu'],
  ['Củ cải đỏ ( củ cải đường ), túi 1kg', 'rau-cu'],
  ['Nấm Kim châm, 150g* 40 (6kg) (Thùng)', 'rau-cu'],
  ['Bắp cải thảo, bao 25kg (Thùng)', 'rau-cu'],
  ['Đậu bắp (kg)', 'rau-cu'],
  ['Trái bắp nếp', 'rau-cu'],
  ['Diếp cá (kg)', 'rau-cu'],
  // Rau củ trước đây không vào nhóm nào
  ['Mồng tơi (kg)', 'rau-cu'],
  ['Kinh giới (kg)', 'rau-cu'],
  ['Tía tô (kg)', 'rau-cu'],
  ['Nha đam (kg)', 'rau-cu'],
  ['Hẹ lá (kg)', 'rau-cu'],
  ['Cần tây (kg)', 'rau-cu'],
  ['Giá sống (kg)', 'rau-cu'],
  ['Lá Lốt (kg)', 'rau-cu'],
  ['Khổ qua rừng (khổ qua đèo) (kg)', 'rau-cu'],
  ['Cà pháo tím nhỏ (kg)', 'rau-cu'],
  ['Bạc hà (Dọc mùng) (kg)', 'rau-cu'],
  ['Bông thiên lý (kg)', 'rau-cu'],
  ['Ngó sen tươi (Cắt sẵn) (kg)', 'rau-cu'],
  ['Kèo nèo lá 700~850g/bó', 'rau-cu'],
  // Trái cây
  ['Đu đủ mỏ vịt (Hườm chín) (kg)', 'trai-cay'],
  ['Ổi hồng (ổi trân châu) (kg)', 'trai-cay'],
  ['Chanh dây (kg)', 'trai-cay'],
  ['Thơm chín (Trái)', 'trai-cay'],
  ['Khế ( xanh ) (kg)', 'trai-cay'],
  ['Dừa tươi nguyên vỏ (Trái)', 'trai-cay'],
  ['Cam sành 3-4 trái/kg', 'trai-cay'],
  ['Nhãn Thái (kg)', 'trai-cay'],
  // Hải sản
  ['HS, Thịt hến (kg)', 'hai-san'],
  ['HS, Cá đối trứng LS, 8c/kg', 'hai-san'],
  ['HS, Cá trứng đông lạnh (kg)', 'hai-san'],
  ['HS, Mực trứng tươi full trứng, 18-22c/kg', 'hai-san'],
  ['HS, Cá cam LS, 0.5-0.7kg/c', 'hai-san'],
  ['HS, Bao tử cá basa (kg)', 'hai-san'],
  ['HS, HS, Cá điêu hồng,1-1.2kg/c', 'hai-san'],
  ['HS, Vẹm xanh, 20-30c/kg', 'hai-san'],
  ['HS, Tép bạc, 50-56c/kg', 'hai-san'],
  ['HS, Đùi ếch cắt sát eo (kg)', 'hai-san'],
  // Thịt tươi
  ['BN, Bắp rùa (kg)', 'thit-tuoi'],
  ['BN, Bắp hoa (kg)', 'thit-tuoi'],
  ['BN, Thịt giá/Bắp giá (kg)', 'thit-tuoi'],
  ['GN, Đùi tỏi (kg)', 'thit-tuoi'],
  ['GN, Phile không da (kg)', 'thit-tuoi'],
  ['GN, Mề gà nóng (kg)', 'thit-tuoi'],
  ['HN, Lá mía heo nóng (kg)', 'thit-tuoi'],
  ['HN, Cốt lết (kg)', 'thit-tuoi'],
  ['BN, Gân vụn (kg)', 'thit-tuoi'],
  ['Thịt ba rọi rút sườn 500g', 'thit-tuoi'],
  // Trứng
  ['Trứng vịt bắc thảo VFood', 'trung'],
  ['Trứng gà CN size 52-58gr, 10 trứng/vĩ (vĩ)', 'trung'],
  // Hàng đóng gói, gia vị, đồ uống, đồ gia dụng: không phải hàng tươi
  ['Nước Rửa Chén POWER Hương Chanh 9 Kg/can (Thùng)', null],
  ['Bột Giặt POWER Hương Nước Hoa 5.3 Kg, 3 túi/thùng (Thùng)', null],
  ['Phô Mai Con Bò Cười (Hộp 8 miếng) 112g, 36 hộp/thùng (Thùng)', null],
  ['Nước Mắm Hồng Hạnh Cá Cơm 12 Độ Đạm 20 Lít/can (Thùng)', null],
  ['Mì Hảo Hảo Premium (Tôm chua cay, Bò Sa Tế) 86g, 30 gói/thùng (Thùng)', null],
  ['Mì Ký Kiwi (Cây 9kg - 160 vắt) 900g, 10 lốc/thùng (Thùng)', null],
  ['Hạt Nêm Maggi Nấm Hương 2 Kg, 6 gói/thùng (Thùng)', null],
  ['Tương Ớt Chinsu 250g, 24 chai/thùng (Thùng)', null],
  ['Muối Tôm Tây Ninh DH Food 110g, 24 hủ/thùng (Thùng)', null],
  ['Sa tế Tôm 90g 100g, 72 hủ/thùng (Thùng)', null],
  ['Bột Bắp Meizan 1kg, 10 gói/thùng (Thùng)', null],
  ['Bơ Đậu Phộng Golden Farm 510g, 12 hộp/thùng (Thùng)', null],
  ['Trà Bí Đao Wonderfarm 310ml, 24 lon/thùng (Thùng)', null],
  ['Sữa Đậu Nành Fami 200ml, 36 hộp/thùng (Thùng)', null],
  ['Thịt Heo 2 Lát 155g, 48 hộp/thùng (Thùng)', null],
  ['Đào Tươi 820g, 12 hộp/thùng (Thùng)', null],
  ['Súp Nền Bò Knorr 1.5Kg, 6 hộp/thùng (Thùng)', null],
  ['Đậu hủ trứng 240g/cây', null],
  ['Tàu hủ ky lá tươi (kg)', null],
  ['Lá hoành thánh (kg)', null],
  ['Hành phi sẵn, loại ngon (kg)', null],
  ['Tỏi phi sẵn (kg)', null],
  ['Đậu phộng rang (kg)', null],
  ['Chanh muối (kg)', null],
  ['Găng Tay Cao Su (Thùng)', null],
  ['Bông sen hồng', null],
  ['Hoa lan tím (Bó)', null],
];

describe('classifyFoodSub: bộ mẫu tên thật', () => {
  it('ít nhất 60 tên, không trùng', () => {
    expect(REAL_FOOD.length).toBeGreaterThanOrEqual(60);
    expect(new Set(REAL_FOOD.map(([n]) => n)).size).toBe(REAL_FOOD.length);
  });
  it.each(REAL_FOOD)('%s → %s', (name, key) => expect(classifyFoodSub(name)).toBe(key));

  // Mã kho HS/HN/GN/BN sẽ được bỏ khỏi tên khách đọc, nên nhóm không được chỉ dựa vào mã đó.
  it.each([
    ['Bắp rùa (kg)', 'thit-tuoi'],
    ['Bắp hoa (kg)', 'thit-tuoi'],
    ['Đùi tỏi (kg)', 'thit-tuoi'],
    ['Nạm gầu (kg)', 'thit-tuoi'],
    ['Lá mía heo nóng (kg)', 'thit-tuoi'],
    ['Thịt hến (kg)', 'hai-san'],
    ['Đùi ếch cắt sát eo (kg)', 'hai-san'],
    ['Phi lê cá hồi 300g', 'hai-san'],
    ['Phile cá hồi 300g', 'hai-san'],
    ['Cánh tỏi gà (kg)', 'thit-tuoi'],
    ['Phile không da (xay nhuyễn) (kg)', 'thit-tuoi'],
    ['Phile có da (kg)', 'thit-tuoi'],
    ['Tái đùi/mông ngang - Chuyên Phở (kg)', 'thit-tuoi'],
    ['Mỡ (kg)', 'thit-tuoi'],
    ['Sứa tươi LS, bịch 1kg', 'hai-san'],
  ])('không có mã kho: %s → %s', (name, key) => expect(classifyFoodSub(name)).toBe(key));

  it('hàng gia dụng và gia vị viết không kèm quy cách thùng vẫn không lọt vào nhóm tươi', () => {
    for (const n of ['Nước rửa chén hương chanh', 'Nước lau sàn hương cam', 'Phô mai con bò cười', 'Bơ Tường An 200g', 'Gạo thơm 5kg', 'Khăn giấy hương đào', 'Tương ớt', 'Snack tôm']) {
      expect([n, classifyFoodSub(n)]).toEqual([n, null]);
    }
  });
  it('"súp lơ" là rau, không phải món súp đóng gói', () => expect(classifyFoodSub('Súp lơ xanh (kg)')).toBe('rau-cu'));
});

/** Hình thức đối chiếu với ảnh món trên trang công khai (23/12/2026). */
describe('classifyFlowerSub: tên thật', () => {
  it.each([
    'Christmas Coming', 'Christmas Grace Posy', 'Embergrove Noel', 'Rustic Noel', 'Blue Xmas Tree', 'Holy Xmas', 'Warm Xmas', 'Xmas Rings',
    'Hearthstone Fir', 'Winter Wonderland Fir', 'Spruce Island Tree', 'Starlit Spruce', 'Twinkle Pine Luxe',
  ])('%s → thong-noel', (name) => expect(classifyFlowerSub(name)).toBe('thong-noel'));
  it.each(['Hoa Khai Phú Quý', 'Sắc Hoa An Khang', 'Vinh Hoa Cát Tường'])('%s: ảnh là chậu lan, tên không nêu hình thức → null, không đoán bó hoa', (name) => {
    expect(classifyFlowerSub(name)).toBeNull();
  });
  it.each(['Nến Candleholic Kỳ Hoa', 'Nến thơm Noel', 'Tinh dầu hoa hồng', 'Nước hoa vải The Joy Tea Time'])('%s: quà kèm, không phải hoa → null', (name) => {
    expect(classifyFlowerSub(name)).toBeNull();
  });
});

describe('nhóm hàng đóng gói đoán từ chữ đầu tên', () => {
  const groupOf = (name: string) => FOOD_GROUPS_ALL.find((g) => filterByFoodSub([{ name }], g.key).length)?.key ?? null;
  it.each([
    ['Nước Mắm Hồng Hạnh Cá Cơm 12 Độ Đạm 900ml, 12 chai/thùng (Thùng)', 'gia-vi'],
    ['Tương Cà Cholimex 270g', 'gia-vi'],
    ['Hạt Nêm Maggi Heo 2 Kg', 'gia-vi'],
    ['Gia Vị Nấu Phở Bò DH Food 25g/gói (Thùng)', 'gia-vi'],
    ['Đường Phèn Trắng Cô Ba 1kg', 'gia-vi'],
    ['Nước Cốt Chanh 1kg, 6 chai/thùng (Thùng)', 'gia-vi'],
    ['Me vắt (kg)', 'gia-vi'],
    ['Hành phi sẵn, loại ngon (kg)', 'gia-vi'],
    ['Tỏi phi sẵn (kg)', 'gia-vi'],
    ['Hành phi 500g', 'gia-vi'],
    ['Mì chính Ajinomoto 400g', 'gia-vi'],
    ['Hoàng Gia Vifon (Phở Bò, Bánh Đa Cua) 120g', 'do-kho'],
    ['Mì Hảo Hảo Premium (Tôm chua cay, Bò Sa Tế) 86g, 30 gói/thùng (Thùng)', 'do-kho'],
    ['Nui Tôm Khô Safoco 500g', 'do-kho'],
    ['Bánh Tráng Safoco 22cm 300g', 'do-kho'],
    ['Đậu phộng rang (kg)', 'do-kho'],
    ['Hoàng Gia Vifon (Phở Bò, Bánh Đa Cua) 120g, 18 gói/thùng (Thùng)', 'do-kho'],
    ['Trà C2 (Chanh, Đào) 455ml', 'do-uong'],
    ['Nước dừa (Lít)', 'do-uong'],
    ['Legend Cà Phê Sữa Đá 9 Gói x 25g, 24 hộp/thùng (Thùng)', 'do-uong'],
    ['Sữa Tươi Tiệt Trùng Vinamilk Không Đường 1 Lít', 'do-uong'],
  ])('%s → %s', (name, key) => expect(groupOf(name)).toBe(key));

  it('dấu dạng tổ hợp (NFD) và chữ hoa vẫn nhận ra', () => expect(groupOf('NƯỚC MẮM NAM NGƯ'.normalize('NFD'))).toBe('gia-vi'));

  it.each(['Nước rửa chén Sunlight 750g', 'Găng Tay Cao Su (Thùng)', 'Túi Rác cuộn đại 64*78cm', 'Bột Giặt Omo 3kg', 'Bơ Tường An 200g', 'Phô Mai Con Bò Cười (Hộp 8 miếng) 112g', 'Nước xả vải Comfort 1L'])(
    'không thuộc nhóm nào: %s', (name) => expect(groupOf(name)).toBeNull());

  it.each([['Hành tây (kg)', 'rau-cu'], ['Tỏi cô đơn (kg)', 'rau-cu'], ['Đậu bắp (kg)', 'rau-cu'], ['Mực ống tươi', 'hai-san'], ['Trái gấc (kg)', 'trai-cay']])(
    'hàng tươi giữ nhóm cũ: %s → %s', (name, key) => expect(groupOf(name)).toBe(key));

  it('classifyFoodSub (kệ tiệc /mua-le) vẫn chỉ trả nhóm tươi', () => {
    for (const name of ['Nước Mắm Nam Ngư 500ml', 'Mì Hảo Hảo 75g', 'Hành phi sẵn, loại ngon (kg)', 'Trà C2 (Chanh) 355ml']) expect(classifyFoodSub(name)).toBeNull();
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
  it('tên nêu loài hoa mà không nêu hình thức → bó hoa (mặc định của tiệm)',() => expect(classifyFlowerSub('Hoa hồng Ecuador')).toBe('bo-hoa'));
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
  it('countFoodSubs: đủ tám khoá, món lạ không tính', () => {
    expect(countFoodSubs(food)).toEqual({ trung: 0, 'hai-san': 1, 'thit-tuoi': 1, 'trai-cay': 0, 'rau-cu': 1, 'gia-vi': 0, 'do-kho': 0, 'do-uong': 0 });
    expect(Object.keys(countFoodSubs([]))).toEqual(FOOD_GROUPS_ALL.map((g) => g.key));
  });
  it('ba nhóm hàng đóng gói đứng sau năm nhóm tươi, đúng thứ tự và chữ chủ duyệt', () => {
    expect(FOOD_GROUPS_ALL.map((g) => g.label)).toEqual(['Trứng', 'Hải sản', 'Thịt tươi', 'Trái cây', 'Rau củ', 'Gia vị', 'Mì, bún, đồ khô', 'Đồ uống']);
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
