import { hasValidExcludedWards } from '../zone-storefronts';
import { checkWardsAgainstCatalog, planWardList, wardListLaunchPlan } from './hcm-excluded-wards';
import { deriveBlockers, deriveExcludedWards, hcmNewProvinceId, oldProvinceKey, type GeoCommune, type GeoProvince } from './hcm-wards-derive';

const provinces: GeoProvince[] = [
  { id: '79', name: 'Thành phố Hồ Chí Minh', new_id: '84_VN79' },
  { id: '74', name: 'Tỉnh Bình Dương', new_id: '84_VN79' },
  { id: '77', name: 'Tỉnh Bà Rịa - Vũng Tàu', new_id: '84_VN79' },
  { id: '01', name: 'Thành phố Hà Nội', new_id: '84_VN01' },
];
const c = (id: string, name: string, new_id: string | null): GeoCommune => ({ id, name, new_id });

const full = (): Record<string, GeoCommune[]> => ({
  '79': [c('a1', 'Phường Bến Nghé', '84_VN7926740'), c('a2', 'Phường Tân Định', '84_VN7926734'), c('a3', 'Phường Hiệp Bình', '84_VN7927000')],
  '74': [c('b1', 'Phường Thủ Dầu Một', '84_VN7925000'), c('b2', 'Phường Phú Lợi', '84_VN7925001'), c('b3', 'Phường Phú Hòa', '84_VN7925000')],
  '77': [c('c1', 'Phường Vũng Tàu', '84_VN7926500'), c('c2', 'Đặc khu Côn Đảo', '84_VN7926599')],
});

describe('oldProvinceKey', () => {
  it('nhận Bình Dương, Bà Rịa-Vũng Tàu, HCM theo tên (bỏ dấu, bỏ Tỉnh/Thành phố/TP); tỉnh khác null', () => {
    expect(oldProvinceKey('Tỉnh Bình Dương')).toBe('binh-duong');
    expect(oldProvinceKey('Bà Rịa - Vũng Tàu')).toBe('ba-ria-vung-tau');
    expect(oldProvinceKey('Tỉnh Bà Rịa-Vũng Tàu')).toBe('ba-ria-vung-tau');
    expect(oldProvinceKey('TP. Hồ Chí Minh')).toBe('hcm');
    expect(oldProvinceKey('Thành phố Hà Nội')).toBeNull();
  });
});

describe('deriveExcludedWards', () => {
  it('lấy mã phường MỚI của phường cũ Bình Dương/Vũng Tàu, gộp phường cũ cùng về một phường mới, không lấy phường HCM cũ, sắp theo mã', () => {
    const r = deriveExcludedWards({ provinces, communesByOldProvince: full() });
    expect(r.excluded.map((e) => e.code)).toEqual(['84_VN7925000', '84_VN7925001', '84_VN7926500', '84_VN7926599']);
    expect(r.excluded[0]).toMatchObject({ name: 'Phường Thủ Dầu Một + Phường Phú Hòa', from: 'binh-duong' });
    expect(r.excluded.some((e) => e.code === '84_VN7926740')).toBe(false);
    expect(r.counts).toEqual({ hcm: 3, 'binh-duong': 3, 'ba-ria-vung-tau': 2 });
    expect(deriveBlockers(r)).toEqual([]);
  });
  it('mơ hồ: phường mới có phường cũ ở cả HCM cũ lẫn Bình Dương cũ → conflicts, KHÔNG tự loại, và chặn tới khi --allow-conflicts', () => {
    const data = full();
    data['74']!.push(c('b4', 'Phường X', '84_VN7927000'));
    const r = deriveExcludedWards({ provinces, communesByOldProvince: data });
    expect(r.conflicts).toEqual([{ code: '84_VN7927000', hcmOld: ['Phường Hiệp Bình'], otherOld: ['Phường X'] }]);
    expect(r.excluded.some((e) => e.code === '84_VN7927000')).toBe(false);
    expect(deriveBlockers(r).join(' ')).toContain('gộp từ cả TP.HCM cũ');
    expect(deriveBlockers(r, { allowConflicts: true })).toEqual([]);
  });
  it('thiếu tỉnh cũ hoặc chưa tải được phường tỉnh đó: missingProvinces + blocker (không đoán)', () => {
    const data = full();
    delete data['77'];
    const r = deriveExcludedWards({ provinces, communesByOldProvince: data });
    expect(r.missingProvinces).toEqual(['ba-ria-vung-tau']);
    expect(deriveBlockers(r).join(' ')).toContain('ba-ria-vung-tau');
    const none = deriveExcludedWards({ provinces: [provinces[3]!], communesByOldProvince: {} });
    expect(none.missingProvinces).toEqual(['hcm', 'binh-duong', 'ba-ria-vung-tau']);
  });
  it('phường cũ thiếu new_id hoặc new_id ngoài mã 79: unmapped + blocker; mã viết kiểu khác (gạch dưới, thường) vẫn nhận', () => {
    const data = full();
    data['74']!.push(c('b5', 'Phường Thiếu', null), c('b6', 'Phường Ngoài', '84_VN0112345'), c('b7', 'Phường Gạch', '84_vn79_25002'));
    const r = deriveExcludedWards({ provinces, communesByOldProvince: data });
    expect(r.unmapped.map((u) => u.name)).toEqual(['Phường Thiếu', 'Phường Ngoài']);
    expect(r.excluded.map((e) => e.code)).toContain('84_VN7925002');
    expect(deriveBlockers(r).join(' ')).toContain('thiếu new_id');
  });
  it('không suy ra được mã nào: blocker', () => {
    const r = deriveExcludedWards({ provinces, communesByOldProvince: { '79': full()['79']!, '74': [], '77': [] } });
    expect(deriveBlockers(r).join(' ')).toContain('Không suy ra được');
  });
});

describe('đường ống: suy ra → công cụ nạp → cổng hàng rào', () => {
  it('danh sách suy ra đi qua planWardList (không lỗi), đối chiếu được với danh mục, tạo kế hoạch một khoá, và là danh sách hợp lệ cho cổng zones.* / checkout', () => {
    const r = deriveExcludedWards({ provinces, communesByOldProvince: full() });
    const codes = r.excluded.map((e) => e.code);
    const plan = planWardList(codes, []);
    expect(plan.errors).toEqual([]);
    expect(plan.codes).toEqual(codes);
    const catalog = [...full()['74']!, ...full()['77']!].map((x) => ({ code: x.new_id!, name: x.name }));
    expect(checkWardsAgainstCatalog(plan.codes, catalog).errors).toEqual([]);
    const launch = wardListLaunchPlan(plan, []);
    expect(launch.blockers).toEqual([]);
    expect(launch.changes).toEqual([{ key: 'zones.hcm_excluded_wards', from: [], to: codes }]);
    expect(hasValidExcludedWards(codes)).toBe(true);
  });
  it('không có mã nào của HCM cũ lọt vào danh sách loại (kiểm chéo)', () => {
    const r = deriveExcludedWards({ provinces, communesByOldProvince: full() });
    const hcmNew = new Set(full()['79']!.map((x) => x.new_id));
    expect(r.excluded.every((e) => !hcmNew.has(e.code))).toBe(true);
  });
});

describe('mã tỉnh TP.HCM mới 84_VN129 (Pancake 2 cấp, kiểm API thật 16/12)', () => {
  const p129: GeoProvince[] = [
    { id: '701', name: 'Thành phố Hồ Chí Minh', new_id: '84_VN129' },
    { id: '711', name: 'Tỉnh Bình Dương', new_id: '84_VN129' },
    { id: '717', name: 'Tỉnh Bà Rịa - Vũng Tàu', new_id: '84_VN129' },
  ];
  const data129: Record<string, GeoCommune[]> = {
    '701': [c('a1', 'Phường Bến Nghé', '84_VN129001')],
    '711': [c('b1', 'Phường Thủ Dầu Một', '84_VN129100'), c('b2', 'Phường Phú Lợi', '84_VN129101')],
    '717': [c('c1', 'Đặc khu Côn Đảo', '84_VN129136')],
  };
  it('hcmNewProvinceId lấy new_id của tỉnh cũ tên TP.HCM; thiếu hoặc lạ thì null (nơi gọi dùng 84_VN129 dự phòng)', () => {
    expect(hcmNewProvinceId(p129)).toBe('84_VN129');
    expect(hcmNewProvinceId(provinces)).toBe('84_VN79');
    expect(hcmNewProvinceId([{ id: '701', name: 'Thành phố Hồ Chí Minh', new_id: null }])).toBeNull();
    expect(hcmNewProvinceId([{ id: '701', name: 'Thành phố Hồ Chí Minh', new_id: '84_VN01' }])).toBeNull();
  });
  it('suy ra phường loại mang mã 84_VN129…, không còn đẩy sang unmapped', () => {
    const r = deriveExcludedWards({ provinces: p129, communesByOldProvince: data129 });
    expect(r.excluded.map((e) => e.code)).toEqual(['84_VN129100', '84_VN129101', '84_VN129136']);
    expect(r.unmapped).toEqual([]);
    expect(deriveBlockers(r)).toEqual([]);
  });
  it('danh sách 129 qua công cụ nạp và là danh sách hợp lệ cho cổng zones.*', () => {
    const r = deriveExcludedWards({ provinces: p129, communesByOldProvince: data129 });
    const plan = planWardList(r.excluded.map((e) => e.code), []);
    expect(plan.errors).toEqual([]);
    expect(hasValidExcludedWards(plan.codes)).toBe(true);
  });
});
