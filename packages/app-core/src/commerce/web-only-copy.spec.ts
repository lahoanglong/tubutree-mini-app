import { describe, expect, it } from 'vitest';
import { FORBIDDEN_TERMS, SHOP_COPY } from '../shop-copy';
import { fillLazyCopy, WEB_LAZY_COPY, WEB_LAZY_COPY_MAX } from './web-lazy-copy';
import { fillWebCopy, WEB_ONLY_COPY, WEB_ONLY_COPY_MAX } from './web-only-copy';

describe('WEB_ONLY_COPY', () => {
  it('không trùng khoá với SHOP_COPY (gói Mini) và đủ bảng ngân sách', () => {
    expect(Object.keys(WEB_ONLY_COPY).sort()).toEqual(Object.keys(WEB_ONLY_COPY_MAX).sort());
    expect(Object.keys(WEB_LAZY_COPY).sort()).toEqual(Object.keys(WEB_LAZY_COPY_MAX).sort());
    const lazy = Object.keys(WEB_LAZY_COPY);
    expect([...Object.keys(WEB_ONLY_COPY), ...lazy].filter((k) => k in SHOP_COPY)).toEqual([]);
    expect(lazy.filter((k) => k in WEB_ONLY_COPY)).toEqual([]);
  });
  it('không dính từ cấm', () => {
    for (const [k, v] of [...Object.entries(WEB_ONLY_COPY), ...Object.entries(WEB_LAZY_COPY)]) for (const t of FORBIDDEN_TERMS) expect(t.pattern.test(v), `${k}: ${t.use}`).toBe(false);
  });
  it('trang web khu thực phẩm: meta và chữ khi chưa có món trung tính, không hứa tươi, chọn lọc, đóng gói hay gói lẻ khi gói lẻ chưa nối vào sản phẩm thật', () => {
    for (const k of ['foodZone.metaTitle', 'foodZone.metaDescription', 'foodZone.empty']) {
      expect(WEB_ONLY_COPY[k], k).toBeTruthy();
      expect(WEB_ONLY_COPY[k], k).not.toMatch(/tươi|sạch|chọn lọc|đóng gói|gói lẻ|hạn dùng|\d\s?(?:g|kg)\b/iu);
    }
  });
  it('thực đơn bữa cơm: điền giá trị xấu nhất vẫn trong ngân sách ký tự', () => {
    // Tên thực đơn dài nhất trong công thức; số tiền còn thiếu tối đa 44.000đ ở dạng đã định dạng.
    const worst: Record<string, Record<string, string | number>> = {
      'mealKit.people': { n: 6 },
      'mealKit.addSpoken': { title: 'Thịt kho trứng và canh rau' },
      'mealKit.added': { n: 12 },
      'mealKit.gap': { amount: '250.000đ' },
    };
    const keys = Object.keys(WEB_ONLY_COPY).filter((k) => k.startsWith('mealKit.'));
    expect(keys).toHaveLength(9);
    for (const k of keys) expect(fillWebCopy(k, worst[k] ?? {}).length, k).toBeLessThanOrEqual(WEB_ONLY_COPY_MAX[k]!);
  });
  it('điền biến, khoá lạ ném lỗi', () => {
    expect(fillWebCopy('guestCart.full', { n: 5 })).toContain('5');
    expect(() => fillWebCopy('guestCart.khongco')).toThrow();
    expect(fillLazyCopy('concierge.mealTotal', { total: '90.000đ' })).toBe('Tổng 90.000đ');
    expect(() => fillLazyCopy('guestCart.full')).toThrow();
  });
});
