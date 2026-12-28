import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TILE_NAME_FIT_MAX, tileName } from './tile-name';

describe('tileName: tách dung tích để thẻ hẹp vẫn thấy', () => {
  it.each([
    ['Nước ngâm rửa thực phẩm Fuwa3e 3,8L', 'Nước ngâm rửa thực phẩm Fuwa3e', '3,8L'],
    ['Dầu bơ tươi PƠ LANG 30ml/10ml', 'Dầu bơ tươi PƠ LANG', '30ml/10ml'],
    ['Cà phê sầu riêng túi 20x20g', 'Cà phê sầu riêng túi', '20x20g'],
    ['Cà Phê Sữa Dừa Hòa Tan KAFEDUA Le Plateau Thơm Béo 16g x 10 Gói', 'Cà Phê Sữa Dừa Hòa Tan KAFEDUA Le Plateau Thơm Béo', '16g x 10 Gói'],
    ['Mật hoa dừa tươi Organic Sokfarm 1 lít - Dòng thanh trùng', 'Mật hoa dừa tươi Organic Sokfarm', '1 lít'],
    ['Đường hoa dừa Organic Sokfarm 160g- Cho bé', 'Đường hoa dừa Organic Sokfarm', '160g'],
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
