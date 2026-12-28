import { describe, expect, it } from 'vitest';
import { tileSize } from './tile-name';

describe('tileSize: dung tích trong tên món, để thẻ hiện lại khi tên bị cắt', () => {
  it.each([
    ['Nước ngâm rửa thực phẩm Fuwa3e 3,8L', '3,8L'],
    ['Cà phê sầu riêng túi 20x20g', '20x20g'],
    ['Mật hoa dừa tươi Organic Sokfarm (1 lít)', '1 lít'],
    ['Đường hoa dừa Organic Sokfarm 160g- Cho bé', '160g'],
    ['Mật hoa dừa tươi Organic Sokfarm 1 lít - Dòng thanh trùng', '1 lít'],
    ['Bột Mì Táo Đỏ 500g, 20 gói/thùng (Thùng)', '500g'],
  ])('%s', (name, size) => {
    expect(tileSize(name)).toBe(size);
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
});
