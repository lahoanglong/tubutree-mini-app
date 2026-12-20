import { auditProvinceNames, type ProvinceCountRow } from './province-name-audit';

const LIST = [
  { code: '84_VN129', name: 'Bà Rịa-Vũng Tàu' },
  { code: '84_VN129', name: 'Bình Dương' },
  { code: '84_VN129', name: 'Hồ Chí Minh' },
  { code: '84_VN01', name: 'Hà Nội' },
  { code: '84_VN27', name: 'Bắc Giang' },
  { code: '84_VN27', name: 'Bắc Ninh' },
];

const row = (code: string, name: string, count: number, wardCode: string | null = null): ProvinceCountRow => ({ code, name, wardCode, count });

describe('auditProvinceNames', () => {
  it('chỉ báo các mã chung nhiều tỉnh; đếm theo tên; đánh dấu tên đứng đầu nhóm (tên bản Mini cũ ghi nhầm)', () => {
    const r = auditProvinceNames(
      [row('84_VN129', 'Bà Rịa-Vũng Tàu', 5), row('84_VN129', 'Hồ Chí Minh', 7), row('84_VN01', 'Hà Nội', 40), row('84_VN27', 'Bắc Giang', 3), row('84_VN27', 'Bắc Ninh', 1)],
      { provinces: LIST },
    );
    expect(r.groups.map((g) => g.code)).toEqual(['84_VN129', '84_VN27']);
    expect(r.groups[0]).toMatchObject({
      code: '84_VN129',
      total: 12,
      firstName: 'Bà Rịa-Vũng Tàu',
      names: [
        { name: 'Bà Rịa-Vũng Tàu', count: 5, first: true },
        { name: 'Hồ Chí Minh', count: 7, first: false },
      ],
    });
    expect(r.atRisk).toBe(5 + 3);
  });

  it('nhóm có Hồ Chí Minh: chia dòng mang tên đầu nhóm theo phường (phường ngoài danh sách loại = phường HCM cũ, gần chắc sai)', () => {
    const r = auditProvinceNames(
      [row('84_VN129', 'Bà Rịa-Vũng Tàu', 4, '84_VN12911'), row('84_VN129', 'Bà Rịa-Vũng Tàu', 2, '84_VN12999'), row('84_VN129', 'Bà Rịa-Vũng Tàu', 1, null)],
      { provinces: LIST, excludedWards: new Set(['84_VN12999']) },
    );
    expect(r.groups[0]!.hcmSplit).toEqual({ oldHcmWard: 4, otherWard: 2, noWard: 1 });
    expect(r.likelyWrongHcm).toBe(4);
    expect(r.excludedWardsInGroup).toBe(1);
  });

  it('nhóm Hồ Chí Minh đã chia mà không dòng nào sai: số gần chắc sai là 0 (đếm thật)', () => {
    const r = auditProvinceNames([row('84_VN129', 'Hồ Chí Minh', 1, '84_VN12911')], { provinces: LIST, excludedWards: new Set(['84_VN12999']) });
    expect(r.likelyWrongHcm).toBe(0);
  });

  it('không có danh sách phường loại: không chia, không đoán', () => {
    const r = auditProvinceNames([row('84_VN129', 'Bà Rịa-Vũng Tàu', 4, '84_VN12911')], { provinces: LIST });
    expect(r.groups[0]!.hcmSplit).toBeNull();
    expect(r.likelyWrongHcm).toBeNull();
  });

  it('danh sách phường loại thuộc mã tỉnh khác: không chia, không báo "0 gần chắc sai" (chưa đếm thì là null)', () => {
    const r = auditProvinceNames([row('84_VN129', 'Bà Rịa-Vũng Tàu', 4, '84_VN12911')], { provinces: LIST, excludedWards: new Set(['84_VN7926000']) });
    expect(r.groups[0]!.hcmSplit).toBeNull();
    expect(r.likelyWrongHcm).toBeNull();
    expect(r.excludedWardsInGroup).toBe(0);
  });

  it('tên lạ không có trong danh sách (vd "Thành phố Hồ Chí Minh") vẫn đếm, không coi là tên đầu nhóm; mã không có trong danh sách thì bỏ qua và đếm riêng', () => {
    const r = auditProvinceNames([row('84_VN129', 'Thành phố Hồ Chí Minh', 2), row('99_X', 'Đâu đó', 3), row('', '', 1)], { provinces: LIST });
    expect(r.groups[0]!.names).toEqual([{ name: 'Thành phố Hồ Chí Minh', count: 2, first: false, inList: false }]);
    expect(r.atRisk).toBe(0);
    expect(r.unknownCode).toBe(4);
  });

  it('kết quả không chứa gì ngoài mã tỉnh, tên tỉnh và số đếm (không mã phường)', () => {
    const r = auditProvinceNames([row('84_VN129', 'Bà Rịa-Vũng Tàu', 1, '84_VN12911')], { provinces: LIST, excludedWards: new Set(['84_VN12999']) });
    expect(JSON.stringify(r)).not.toContain('84_VN12911');
    expect(JSON.stringify(r)).not.toContain('84_VN12999');
  });
});
