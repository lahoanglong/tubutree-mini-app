import { COUPON_TITLE_PRESETS, normalizeWantedTitle, planCouponTitles, tetTitleProblems } from './coupon-title-plan';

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

describe('tetTitleProblems: tên nhắc "Tết" chỉ ghi khi hạn mã đã tới ngày đó', () => {
  const rows = [{ code: 'TUBU1212', title: null, endAt: new Date('2026-12-12T16:59:59.000Z') }];
  const want = { TUBU1212: 'Ưu đãi kéo dài đến Tết' };

  it('thiếu --tet-end hoặc sai dạng thì báo lỗi', () => {
    expect(tetTitleProblems(rows, want, undefined)).toEqual([expect.stringContaining('--tet-end=YYYY-MM-DD')]);
    expect(tetTitleProblems(rows, want, '05/02/2027')).toEqual([expect.stringContaining('--tet-end=YYYY-MM-DD')]);
  });
  it('mã hết hạn trước ngày đó thì nêu tên mã', () => {
    expect(tetTitleProblems(rows, want, '2027-02-05')).toEqual([expect.stringContaining('TUBU1212')]);
  });
  it('hạn đủ thì không lỗi', () => {
    expect(tetTitleProblems([{ ...rows[0]!, endAt: new Date('2027-02-05T16:59:59.000Z') }], want, '2027-02-05')).toEqual([]);
  });
  it('bỏ tên hoặc tên không nhắc Tết thì không cần --tet-end', () => {
    expect(tetTitleProblems(rows, { TUBU1212: null }, undefined)).toEqual([]);
    expect(tetTitleProblems(rows, { TUBU1212: 'Giảm cuối năm' }, undefined)).toEqual([]);
  });
});
