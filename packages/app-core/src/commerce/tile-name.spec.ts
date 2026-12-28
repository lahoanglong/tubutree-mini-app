import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tileName } from './tile-name';

describe('tileName: tách dung tích để thẻ hẹp vẫn thấy', () => {
  it.each([
    ['Nước ngâm rửa thực phẩm Fuwa3e 3,8L', 'Nước ngâm rửa thực phẩm Fuwa3e', '3,8L'],
    ['Dầu bơ tươi PƠ LANG 30ml/10ml', 'Dầu bơ tươi PƠ LANG', '30ml/10ml'],
    ['Cà phê sầu riêng túi 20x20g', 'Cà phê sầu riêng túi', '20x20g'],
    ['Mật hoa dừa tươi Organic Sokfarm (1 lít)', 'Mật hoa dừa tươi Organic Sokfarm', '1 lít'],
    ['Tẩy tế bào chết da mặt - Da sáng mịn, giảm bít tắc Visante 100gr', 'Tẩy tế bào chết da mặt - Da sáng mịn, giảm bít tắc Visante', '100gr'],
    ['Mật cô đặc Sokfarm - Hộp 12 gói', 'Mật cô đặc Sokfarm', 'Hộp 12 gói'],
    ['Sữa hạt gạo lứt nảy mầm BH.NONG - Lon 400g', 'Sữa hạt gạo lứt nảy mầm BH.NONG - Lon', '400g'],
  ])('%s', (name, head, size) => {
    expect(tileName(name)).toEqual({ head, size });
  });

  it('không có dung tích, hoặc dung tích đứng đầu tên: để nguyên', () => {
    for (const name of ['Combo sạch dịu nhẹ PƠ LANG (SRM & TT)', 'Son dưỡng có màu PƠ LANG (A01, A03, A04, A05)', '500ml nước rửa chén sinh học đậm đặc', '']) {
      expect(tileName(name), name).toBeNull();
    }
  });

  it('sau dung tích còn chữ (quy cách thùng, dòng cho bé): để nguyên, vì bản rút gọn sẽ giấu mất chữ đó', () => {
    for (const name of ['Bia Heineken 0.0 250ml, 24 lon/thùng (Thùng)', 'Bột Mì Táo Đỏ 500g, 20 gói/thùng (Thùng)', 'Đường hoa dừa Organic Sokfarm 160g- Cho bé', 'Mật hoa dừa tươi Organic Sokfarm 1 lít - Dòng thanh trùng']) {
      expect(tileName(name), name).toBeNull();
    }
  });

  it('quy cách dài hơn 10 ký tự: để nguyên, vì ở thẻ 112px nó chiếm hết dòng hai và đẩy mất tên', () => {
    for (const name of ['Nước Đông Trùng Hạ Thảo HECTOR Lite Thanh Lọc Cơ Thể 70ml x 10 Chai', 'Cà Phê Sữa Dừa Hòa Tan KAFEDUA Le Plateau Thơm Béo 16g x 10 Gói']) {
      expect(tileName(name), name).toBeNull();
    }
  });

  it('khoảng cân nặng: để nguyên, không xé thành hai số rời', () => {
    for (const name of ['GN, Gà ta tre nguyên con, LS, 1.3kg - 1.5kg', 'HS, Cá chẽm phile còn da, 0.7-1.5kg', 'GN, Đùi gà góc tư tháo khớp, 300gr–400gr']) {
      expect(tileName(name), name).toBeNull();
    }
  });

  it('tên gõ bằng dấu tổ hợp (NFD) cho cùng kết quả với tên dựng sẵn', () => {
    const name = 'Mật hoa dừa tươi Organic Sokfarm 1 lít';
    expect(tileName(name.normalize('NFD'))).toEqual(tileName(name));
  });

  it('Mini và web cùng một khối CSS; lớp phủ chỉ có chiều cao khi tên quá hai dòng', () => {
    const [mini, web] = ['apps/miniapp/src/css/tokens.css', 'apps/web/src/components/mini/mini.css'].map((file) => {
      const css = readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');
      return css.slice(css.indexOf('/* Tên món ở thẻ hẹp'), css.indexOf('/* Dòng meta của thẻ'));
    });
    expect(web).toContain('height: clamp(0px, calc((100% - 2.5 * var(--name-line)) * 999), calc(2 * var(--name-line)));');
    expect(mini).toBe(web);
  });
});
