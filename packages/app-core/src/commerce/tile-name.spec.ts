import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TILE_NAME_FIT_MAX, tileName } from './tile-name';

describe('tileName: tách dung tích để thẻ hẹp vẫn thấy', () => {
  it.each([
    ['Nước ngâm rửa thực phẩm Fuwa3e 3,8L', 'Nước ngâm rửa thực phẩm Fuwa3e', '3,8L'],
    ['Dầu bơ tươi PƠ LANG 30ml/10ml', 'Dầu bơ tươi PƠ LANG', '30ml/10ml'],
    ['Cà phê sầu riêng túi 20x20g', 'Cà phê sầu riêng túi', '20x20g'],
    ['Cà Phê Sữa Dừa Hòa Tan KAFEDUA Le Plateau Thơm Béo 16g x 10 Gói', 'Cà Phê Sữa Dừa Hòa Tan KAFEDUA Le Plateau Thơm Béo', '16g x 10 Gói'],
    ['Mật hoa dừa tươi Organic Sokfarm (1 lít)', 'Mật hoa dừa tươi Organic Sokfarm', '1 lít'],
    ['Tẩy tế bào chết da mặt - Da sáng mịn, giảm bít tắc Visante 100gr', 'Tẩy tế bào chết da mặt - Da sáng mịn, giảm bít tắc Visante', '100gr'],
    ['Mật cô đặc Sokfarm - Hộp 12 gói', 'Mật cô đặc Sokfarm', 'Hộp 12 gói'],
    ['Sữa hạt gạo lứt nảy mầm BH.NONG - Lon 400g', 'Sữa hạt gạo lứt nảy mầm BH.NONG - Lon', '400g'],
  ])('%s', (name, head, size) => {
    const t = tileName(name)!;
    expect(t).toMatchObject({ head, size });
    expect(t.head + t.tail, 'ghép lại đúng tên gốc').toBe(name);
  });

  it('không có dung tích, dung tích đứng đầu tên, hoặc tên ngắn: để nguyên', () => {
    for (const name of ['Combo sạch dịu nhẹ PƠ LANG (SRM & TT)', 'Son dưỡng có màu PƠ LANG (A01, A03, A04, A05)', '500ml nước rửa chén sinh học đậm đặc', 'Cà rốt tươi 1kg', '']) {
      expect(tileName(name), name).toBeNull();
    }
  });

  it('sau dung tích còn chữ (quy cách thùng, dòng cho bé): để nguyên, vì ghim sẽ giấu mất chữ đó', () => {
    for (const name of ['Bia Heineken 0.0 250ml, 24 lon/thùng (Thùng)', 'Bột Mì Táo Đỏ 500g, 20 gói/thùng (Thùng)', 'Đường hoa dừa Organic Sokfarm 160g- Cho bé', 'Mật hoa dừa tươi Organic Sokfarm 1 lít - Dòng thanh trùng']) {
      expect(tileName(name), name).toBeNull();
    }
  });

  it('khoảng cân nặng: để nguyên, không xé thành hai số rời', () => {
    for (const name of ['GN, Gà ta tre nguyên con, LS, 1.3kg - 1.5kg', 'HS, Cá chẽm phile còn da, 0.7-1.5kg', 'GN, Đùi gà góc tư tháo khớp, 300gr–400gr']) {
      expect(tileName(name), name).toBeNull();
    }
  });

  it('tên gõ bằng dấu tổ hợp (NFD) cho cùng kết quả với tên dựng sẵn', () => {
    for (const name of ['Nước ngâm rửa thực phẩm Fuwa3e 3,8L', 'Mật hoa dừa tươi Organic Sokfarm 1 lít']) {
      expect(tileName(name.normalize('NFD')), name).toEqual(tileName(name));
    }
    expect(tileName('Cà rốt tươi Đà Lạt 1kg'.normalize('NFD'))).toBeNull();
  });

  it('bậc bề rộng tăng theo độ dài tên, nhãn đứng cùng dòng cũng tính, và có trần', () => {
    expect(tileName('Nước rửa chén Fuwa3e 500ml')!.fit).toBe(30);
    expect(tileName('Nước ngâm rửa thực phẩm Fuwa3e 3,8L')!.fit).toBe(36);
    expect(tileName('Nước ngâm rửa thực phẩm Fuwa3e 3,8L', 'Tubu chọn')!.fit).toBe(48);
    expect(tileName(`${'Dầu gội thảo dược '.repeat(6)}500ml`)!.fit).toBe(TILE_NAME_FIT_MAX);
  });

  it.each(['apps/miniapp/src/css/tokens.css', 'apps/web/src/components/mini/mini.css'])('%s có ngưỡng cho mọi bậc', (file) => {
    const css = readFileSync(new URL(`../../../../${file}`, import.meta.url), 'utf8');
    for (let fit = 30; fit <= TILE_NAME_FIT_MAX; fit += 6) {
      const at = new RegExp(String.raw`@container \(max-width: (\d+)px\) \{\s*\.tubu-name\[data-fit='${fit}'\]::before`).exec(css);
      expect(at, `bậc ${fit}`).not.toBeNull();
      // Đo 137 tên món thật (Inter 14px): cần tối đa 4,36px mỗi ký tự để vừa hai dòng, riêng tên từ 36 ký tự tối đa 4,21px.
      expect(Number(at![1])).toBeGreaterThanOrEqual(Math.ceil(fit * 4.21));
    }
  });
});
