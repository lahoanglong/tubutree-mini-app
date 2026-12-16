import { checkWardRollback, checkWardsAgainstCatalog, normalizeWardCode, parseWardInput, planWardList, wardListLaunchPlan } from './hcm-excluded-wards';

describe('normalizeWardCode', () => {
  it('chuẩn hoá hoa, bỏ gạch dưới giữa mã tỉnh và mã phường; từ chối mã tỉnh trơn, chữ lạ, thiếu số, không phải chuỗi', () => {
    expect(normalizeWardCode('84_VN7926740')).toBe('84_VN7926740');
    expect(normalizeWardCode(' 84_vn79_26740 ')).toBe('84_VN7926740');
    expect(normalizeWardCode('84VN7926740')).toBe('84_VN7926740');
    for (const bad of ['84_VN79', '84_VN', 'abc', '', '79_26740', '84_VN79x26740', null, 5]) expect(normalizeWardCode(bad)).toBeNull();
  });
});

describe('normalizeWardCode: mã Pancake 2 cấp 84_VN129 (16/12)', () => {
  it('nhận mã 129 + 2 hoặc 3 số (như API thật); từ chối mã 79 thiếu số (84_VN792674), mã tỉnh trơn 84_VN129 và đuôi 4 số', () => {
    expect(normalizeWardCode('84_VN129100')).toBe('84_VN129100');
    expect(normalizeWardCode('84_VN12911')).toBe('84_VN12911');
    expect(normalizeWardCode('84_VN129143')).toBe('84_VN129143');
    expect(normalizeWardCode(' 84_vn129_100 ')).toBe('84_VN129100');
    expect(normalizeWardCode('84_VN1010001')).toBe('84_VN1010001');
    for (const bad of ['84_VN129', '84_VN792674', '84_VN1291', '84_VN1291100']) expect(normalizeWardCode(bad)).toBeNull();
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

describe('checkWardsAgainstCatalog', () => {
  const catalog = [{ code: '84_VN7926740', name: 'Phường Thủ Dầu Một' }, { code: '84_VN7926741', name: 'Phường Phú Lợi' }];
  it('in tên kèm mã; mã không có trong danh mục là lỗi; không đưa danh mục thì nói CHƯA đối chiếu', () => {
    const r = checkWardsAgainstCatalog(['84_VN7926740', '84_VN7999999'], catalog);
    expect(r.checked).toBe(true);
    expect(r.named).toEqual(['84_VN7926740 = Phường Thủ Dầu Một']);
    expect(r.errors).toEqual(['84_VN7999999: không có trong danh mục phường (gõ nhầm mã?).']);
    expect(checkWardsAgainstCatalog(['84_VN7926740'], null)).toEqual({ named: [], errors: [], checked: false });
  });
  it('danh mục viết mã kiểu khác (gạch dưới, thường) vẫn khớp', () => {
    expect(checkWardsAgainstCatalog(['84_VN7926740'], [{ code: '84_vn79_26740', name: 'A' }]).errors).toEqual([]);
  });
});

describe('checkWardRollback', () => {
  const change = [{ key: 'zones.hcm_excluded_wards', from: ['84_VN7926740'], to: [] as unknown[] }];
  it('hợp lệ: đúng một khoá, giá trị đang lưu khớp "from", khu tắt', () => {
    expect(checkWardRollback(change, ['84_vn79_26740'], false)).toEqual([]);
  });
  it('từ chối: khoá khác lẫn vào (tệp sửa tay, vòng qua cổng bật khu), nhiều thay đổi, không có thay đổi', () => {
    expect(checkWardRollback([{ key: 'zones.food_enabled', from: false, to: true }], [], false)[0]).toContain('đúng một thay đổi');
    expect(checkWardRollback([...change, { key: 'zones.enabled', from: false, to: true }], ['84_VN7926740'], false)[0]).toContain('đúng một thay đổi');
    expect(checkWardRollback([], [], false)[0]).toContain('đúng một thay đổi');
  });
  it('từ chối khi DB đã đổi sau lần nạp (from không khớp), và khi khu đang bật mà khôi phục về danh sách không đủ', () => {
    expect(checkWardRollback(change, ['84_VN7926741'], false)[0]).toContain('DB đã đổi');
    expect(checkWardRollback(change, ['84_VN7926740'], true)[0]).toContain('Khu Thực phẩm/Hoa đang bật');
    expect(checkWardRollback([{ ...change[0]!, to: ['84_VN7926741'] }], ['84_VN7926740'], true)).toEqual([]);
  });
});
