import { COUPON_TITLE_PRESETS, normalizeWantedTitle, planCouponTitles } from './coupon-title-plan';

describe('planCouponTitles', () => {
  const rows = [
    { code: 'TUBU1212', title: 'Mừng 12.12: giảm 50.000đ đơn từ 499.000đ' },
    { code: 'XANH1212', title: null },
  ];
  it('đổi, giữ nguyên và báo thiếu đúng theo từng mã', () => {
    const plan = planCouponTitles(rows, { TUBU1212: 'Ưu đãi kéo dài đến Tết', XANH1212: null, NOPE: 'x' });
    expect(plan).toEqual([
      { code: 'TUBU1212', status: 'change', from: 'Mừng 12.12: giảm 50.000đ đơn từ 499.000đ', to: 'Ưu đãi kéo dài đến Tết' },
      { code: 'XANH1212', status: 'same', title: null },
      { code: 'NOPE', status: 'missing' },
    ]);
  });
  it('cắt khoảng trắng, tên rỗng thành null, từ chối tên quá 60 ký tự', () => {
    expect(normalizeWantedTitle('A', '  Tết  ')).toBe('Tết');
    expect(normalizeWantedTitle('A', '   ')).toBeNull();
    expect(() => normalizeWantedTitle('A', 'x'.repeat(61))).toThrow(/tối đa 60/);
  });
  it('hai mẫu có sẵn đều hợp lệ và chỉ chạm hai mã 12.12', () => {
    for (const want of Object.values(COUPON_TITLE_PRESETS)) {
      expect(Object.keys(want).sort()).toEqual(['TUBU1212', 'XANH1212']);
      expect(() => planCouponTitles(rows, want)).not.toThrow();
    }
  });
});
