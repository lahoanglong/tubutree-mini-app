import { describe, expect, it } from 'vitest';
import { classifyZoneFlower, classifyZoneFood } from './zone-classify';

describe('classifyZoneFood', () => {
  it.each([
    ['Cà chua đỏ 1kg', 'rau-cu'],
    ['BN, Bắp hoa (kg)', 'thit-tuoi'],
    ['Tôm sú tươi 500g (Size 20-25c)', 'hai-san'],
    ['Trứng gà công nghiệp vĩ 10 quả', 'trung'],
    ['Nước Mắm Nam Ngư 500ml, 24 chai/thùng (Thùng)', 'gia-vi'],
    ['Nước Tương Maggi Thanh Dịu 300ml', 'gia-vi'],
    ['Dầu Hào Maggi Chay 820g', 'gia-vi'],
    ['Bột Ngọt Vedan 1Kg', 'gia-vi'],
    ['Tương Ớt Chinsu 250g', 'gia-vi'],
    ['Đường Phèn Kim Cương 10kg/bao', 'gia-vi'],
    ['Bột Năng Tài Ký 1kg', 'do-kho'],
    ['Mì Hảo Hảo Premium (Tôm chua cay, Bò Sa Tế) 86g', 'do-kho'],
    ['Phở Bò Vifon 65g', 'do-kho'],
    ['Bún sợi nhuyễn (kg)', 'do-kho'],
    ['Lá hoành thánh (kg)', 'do-kho'],
    ['Nước dừa (Lít)', 'do-uong'],
    ['Nước Tăng Lực Number One 330ml', 'do-uong'],
    ['Trà C2 (Chanh, Đào) 455ml', 'do-uong'],
    ['Ca Phê Sữa G7 3in1 21 Gói X 16g', 'do-uong'],
    ['Sữa Đặc Có Đường Tài Lộc 1284g', 'do-uong'],
  ])('%s → %s', (name, group) => expect(classifyZoneFood(name)).toMatchObject({ group }));

  it.each([
    'Thịt Heo 2 Lát 155g, 48 hộp/thùng (Thùng)',
    'Đào Tươi 820g, 12 lon/thùng (Thùng)',
    'Găng Tay Cao Su Nitrile Đen Size L, hộp 100 cái',
    'Túi Rác cuộn đại 64*78cm 3 cuộn/lốc',
    'Hoa cúc tứ quý (Bó)',
    'Baking Soda (Cây Búa) 454g',
    'Nước Cốt Dừa Momcook 400ml',
    'Nước rửa chén Sunlight 750g',
    'Nước lau sàn 1L',
    'Bột Giặt Omo 3kg',
    'Bột Vani Con Bướm (Hộp) 2.5g',
    'Dầu gội Clear 630g',
    'Muối tắm bé 500g',
    'Đường ống nước',
    'Hộp quà bí ẩn',
  ])('không chắc thì để riêng: %s', (name) => expect(classifyZoneFood(name).group).toBeNull());

  it('từ khoá nhóm tươi nằm giữa tên thì để riêng: chữ đầu tên không nói loại hàng', () => {
    expect(classifyZoneFood('Combo lẩu cá 2 người').group).toBeNull();
    expect(classifyZoneFood('Set gà rau tổng hợp').group).toBeNull();
  });
});

describe('classifyZoneFlower', () => {
  const g = (name: string, ...c: string[]) => classifyZoneFlower(name, c);
  it.each([
    ['Ophelia Lane', ['hoa-tuoi', 'bo-hoa'], 'bo-hoa'],
    ['An Khang', ['hoa-tuoi', 'lan-ho-diep'], 'lan-ho-diep'],
    ['Aster & Ivory', ['gio-hoa', 'hoa-tuoi'], 'gio-hoa'],
    ['Anemoi Vault', ['hoa-tuoi', 'hop-hoa'], 'hop-hoa'],
    ['Andes Petal', ['binh-hoa'], 'binh-hoa'],
    ['Noble Fir', ['thong-tuoi-noel'], 'thong-noel'],
    ['Thịnh Vượng', ['ke-hoa-chuc-mung'], 'ke-chuc-mung'],
    ['Nến thơm Kỳ Hoa', ['nen', 'qua-tang'], 'nen-nuoc-hoa'],
    ['Baccarat', ['nuoc-hoa', 'qua-tang'], 'nen-nuoc-hoa'],
  ])('%s %j → %s', (name, c, key) => expect(g(name, ...c)).toMatchObject({ group: key }));

  it('bộ sưu tập chỉ nói loài hoa hay dịp: để riêng, không coi là bó', () => {
    for (const c of ['hoa-tulip', 'hoa-mau-don', 'hoa-cuoi', 'hoa-hong-ecuador', 'lan-nu-hoang', 'hoa-trung-thu']) expect(g('Gorgon Flora', 'hoa-tuoi', c).group).toBeNull();
  });
  it('hai hình thức cùng lúc, hoặc tên nói khác bộ sưu tập: để riêng', () => {
    expect(g('Rosy', 'bo-hoa', 'gio-hoa').group).toBeNull();
    expect(g('Lẵng hoa mùa xuân', 'bo-hoa').group).toBeNull();
    expect(g('Bó hoa Aurora', 'bo-hoa').group).toBe('bo-hoa');
  });
  it('kệ chia buồn không vào "Kệ chúc mừng", dù cũng nằm trong bộ sưu tập chúc mừng', () => {
    expect(g('Farewell', 'ke-hoa-chia-buon').group).toBeNull();
    expect(g('Farewell', 'ke-hoa-chia-buon', 'ke-hoa-chuc-mung').group).toBeNull();
  });
  it('không thấy ở bộ sưu tập nào: để riêng, kể cả khi tên nêu loài hoa', () => expect(g('Hoa hồng Ecuador').group).toBeNull());
});
