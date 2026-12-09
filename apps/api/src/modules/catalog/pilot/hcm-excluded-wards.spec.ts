import { normalizeWardCode, parseWardInput, planWardList, wardListLaunchPlan } from './hcm-excluded-wards';

describe('normalizeWardCode', () => {
  it('chuẩn hoá hoa, bỏ gạch dưới giữa mã tỉnh và mã phường; từ chối mã tỉnh trơn, chữ lạ, thiếu số, không phải chuỗi', () => {
    expect(normalizeWardCode('84_VN7926740')).toBe('84_VN7926740');
    expect(normalizeWardCode(' 84_vn79_26740 ')).toBe('84_VN7926740');
    expect(normalizeWardCode('84VN7926740')).toBe('84_VN7926740');
    for (const bad of ['84_VN79', '84_VN', 'abc', '', '79_26740', '84_VN79x26740', null, 5]) expect(normalizeWardCode(bad)).toBeNull();
  });
});

describe('parseWardInput', () => {
  it('mảng giữ nguyên; chữ tách theo dòng, phẩy, chấm phẩy; bỏ dòng trống và chú thích #', () => {
    expect(parseWardInput(['a', 'b'])).toEqual(['a', 'b']);
    expect(parseWardInput('# BD cũ\n84_VN7926740, 84_VN7926741;\n\n84_VN7926742')).toEqual(['84_VN7926740', '84_VN7926741', '84_VN7926742']);
    expect(parseWardInput(undefined)).toEqual([]);
  });
});

describe('planWardList', () => {
  it('thêm mới, bỏ trùng (kể cả khác cách viết), tính phần thêm/bớt so với danh sách đang lưu', () => {
    const p = planWardList(['84_VN7926740', '84_vn79_26740', '84_VN7926741'], ['84_VN7926741', '84_VN7926799']);
    expect(p.errors).toEqual([]);
    expect(p.codes).toEqual(['84_VN7926740', '84_VN7926741']);
    expect(p.added).toEqual(['84_VN7926740']);
    expect(p.removed).toEqual(['84_VN7926799']);
  });
  it('lỗi: rỗng, mã sai dạng, mã ngoài tỉnh 79', () => {
    expect(planWardList([], []).errors.join(' ')).toContain('rỗng');
    expect(planWardList(['xyz'], []).errors.join(' ')).toContain('không phải mã phường');
    expect(planWardList(['84_VN0112345'], []).errors.join(' ')).toContain('không thuộc mã tỉnh TP.HCM');
  });
});

describe('wardListLaunchPlan', () => {
  it('hợp lệ: một thay đổi zones.hcm_excluded_wards kèm khôi phục đảo ngược; không đổi gì: không có thay đổi', () => {
    const plan = wardListLaunchPlan(planWardList(['84_VN7926740'], ['84_VN7926799']), ['84_VN7926799']);
    expect(plan.blockers).toEqual([]);
    expect(plan.changes).toEqual([{ key: 'zones.hcm_excluded_wards', from: ['84_VN7926799'], to: ['84_VN7926740'] }]);
    expect(plan.rollback).toEqual([{ key: 'zones.hcm_excluded_wards', from: ['84_VN7926740'], to: ['84_VN7926799'] }]);
    expect(wardListLaunchPlan(planWardList(['84_VN7926740'], ['84_VN7926740']), ['84_VN7926740']).changes).toEqual([]);
  });
  it('còn lỗi: blockers và KHÔNG có thay đổi (không ghi nửa vời)', () => {
    const plan = wardListLaunchPlan(planWardList(['xyz', '84_VN7926740'], []), []);
    expect(plan.blockers.length).toBeGreaterThan(0);
    expect(plan.changes).toEqual([]);
  });
});
