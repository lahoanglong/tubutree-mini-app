import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TERMS, SHOP_COPY } from '../shop-copy';
import { fillWebCopy, WEB_ONLY_COPY, WEB_ONLY_COPY_MAX } from './web-only-copy';

describe('WEB_ONLY_COPY', () => {
  it('không trùng khoá với SHOP_COPY (gói Mini) và đủ bảng ngân sách', () => {
    expect(Object.keys(WEB_ONLY_COPY).sort()).toEqual(Object.keys(WEB_ONLY_COPY_MAX).sort());
    for (const k of Object.keys(WEB_ONLY_COPY)) expect(SHOP_COPY).not.toHaveProperty(k);
  });
  it('không dính từ cấm', () => {
    for (const [k, v] of Object.entries(WEB_ONLY_COPY)) for (const t of FORBIDDEN_TERMS) expect(t.pattern.test(v), `${k}: ${t.use}`).toBe(false);
  });
  it('trang web khu thực phẩm: meta và chữ khi chưa có món trung tính, không hứa tươi, chọn lọc, đóng gói hay gói lẻ khi gói lẻ chưa nối vào sản phẩm thật', () => {
    for (const k of ['foodZone.metaTitle', 'foodZone.metaDescription', 'foodZone.empty']) {
      expect(WEB_ONLY_COPY[k], k).toBeTruthy();
      expect(WEB_ONLY_COPY[k], k).not.toMatch(/tươi|sạch|chọn lọc|đóng gói|gói lẻ|hạn dùng|\d\s?(?:g|kg)\b/iu);
    }
  });
  it('điền biến, khoá lạ ném lỗi', () => {
    expect(fillWebCopy('guestCart.full', { n: 5 })).toContain('5');
    expect(() => fillWebCopy('guestCart.khongco')).toThrow();
  });
});
