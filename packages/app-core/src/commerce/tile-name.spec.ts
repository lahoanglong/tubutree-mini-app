import { describe, expect, it } from 'vitest';
import { tileSize } from './tile-name';

describe('tileSize: dung tích trong tên món, để thẻ hiện lại khi tên bị cắt', () => {
  it.each([
    ['Nước ngâm rửa thực phẩm Fuwa3e 3,8L', '3,8L'],
    ['Cà phê sầu riêng túi 20x20g', '20x20g'],
    ['Mật hoa dừa tươi Organic Sokfarm (1 lít)', '1 lít'],
    ['Đường hoa dừa Organic Sokfarm 160g- Cho bé', '160g'],
    ['Mật hoa dừa tươi Organic Sokfarm 1 lít - Dòng thanh trùng', '1 lít'],
  ])('%s', (name, size) => {
    expect(tileSize(name)).toBe(size);
  });

  it('món bán theo thùng: không hiện, số đó là của một gói còn giá là giá cả thùng', () => {
    for (const name of ['Bột Mì Táo Đỏ 500g, 20 gói/thùng (Thùng)', 'Trà Mật Ong BONCHA (Chanh, Đào) 450ml, 24 chai/thùng', 'Mì Hảo Hảo 75g (Thùng)']) {
      expect(tileSize(name), name).toBeNull();
    }
  });

  it('vế đầu của khoảng viết liền ("1kg-1kg2"): không hiện', () => {
    expect(tileSize('Cá ngừ LS, 1kg-1kg2/c')).toBeNull();
  });

  it('không có dung tích, hoặc dung tích đứng đầu tên (không bao giờ bị cắt): không có gì để hiện', () => {
    for (const name of ['Combo sạch dịu nhẹ PƠ LANG (SRM & TT)', 'Son dưỡng có màu PƠ LANG (A01, A03, A04, A05)', '500ml nước rửa chén sinh học đậm đặc', '']) {
      expect(tileSize(name), name).toBeNull();
    }
  });

  it('khoảng cân nặng: không hiện, vì một vế đứng riêng là số sai', () => {
    for (const name of ['GN, Gà ta tre nguyên con, LS, 1.3kg - 1.5kg', 'HS, Cá lóc LS, 0.7-0.9kg/c', 'GN, Đùi gà góc tư tháo khớp, 300gr–400gr']) {
      expect(tileSize(name), name).toBeNull();
    }
  });

  it('quy cách dài hơn 8 ký tự: không hiện, thẻ 112px không đủ chỗ cạnh giá gạch', () => {
    for (const name of ['Nước Đông Trùng Hạ Thảo HECTOR Lite Thanh Lọc Cơ Thể 70ml x 10 Chai', 'Mật cô đặc Sokfarm - Hộp 12 gói', 'Hector Collagen 50ml x 10 bổ sung collagen']) {
      expect(tileSize(name), name).toBeNull();
    }
  });

  it('tên gõ bằng dấu tổ hợp (NFD) cho cùng kết quả với tên dựng sẵn', () => {
    expect(tileSize('Mật hoa dừa tươi Organic Sokfarm 1 lít'.normalize('NFD'))).toBe('1 lít');
  });

  it('hai dung tích khác nhau trong một tên: không hiện, một số đứng riêng là sai', () => {
    for (const name of ['Bộ đôi dầu gội 500ml + dầu xả 300ml', 'Combo nước giặt 3,8L & nước xả 2L', 'Tinh dầu sả chanh 10ml, 50ml']) {
      expect(tileSize(name), name).toBeNull();
    }
    expect(tileSize('Combo dầu gội 500ml + dầu xả 500ml')).toBe('500ml');
  });

  it('dung sai "±" không phải dung tích của món', () => {
    expect(tileSize('Cá hồi phi lê cắt khúc 600g (±50g)')).toBe('600g');
    expect(tileSize('Thịt ba rọi khay 500g +/- 20g')).toBe('500g');
  });

  it('khoảng viết bằng chữ "đến": không hiện', () => {
    for (const name of ['Gà ta thả vườn nguyên con từ 1,3kg đến 1,5kg', 'Gà ta thả vườn 1.3 đến 1.5kg']) {
      expect(tileSize(name), name).toBeNull();
    }
  });

  it('số gói đứng trước ("10 gói x 25g"): không hiện số của một gói', () => {
    for (const name of ['Cà phê hoà tan sầu riêng 10 gói x 25g', 'Sữa hạt óc chó thùng 48 hộp x 180ml']) {
      expect(tileSize(name), name).toBeNull();
    }
  });

  it('số lượng đứng sau viết bằng "×" hay "*" giữ nguyên như "x2", không rụng còn một chai', () => {
    expect(tileSize('Nước rửa chén Fuwa3e hương sả 500ml×2')).toBe('500ml×2');
    expect(tileSize('Nước rửa chén Fuwa3e hương sả 500ml*2')).toBe('500ml*2');
  });
});
