import { describe, expect, it } from 'vitest';
import { canonicalProvince, currentProvinceName, displayProvinceName, filterProvinces,mergeProvinces, provinceLabel } from './geo-provinces';
import { PANCAKE_PROVINCES } from './geo-provinces.fixture';

const merged = mergeProvinces(PANCAKE_PROVINCES);

describe('mergeProvinces: 63 tên cũ còn 34 tỉnh mới', () => {
  it('63 dòng còn 34, mỗi mã một dòng, không mất mã nào', () => {
    expect(PANCAKE_PROVINCES).toHaveLength(63);
    expect(merged).toHaveLength(34);
    expect(new Set(merged.map((p) => p.code))).toEqual(new Set(PANCAKE_PROVINCES.map((p) => p.code)));
  });
  it('giữ nguyên tên và mã của dòng gốc; tên cũ ghi "(gồm …)"', () => {
    const hcm = merged.find((p) => p.code === '84_VN129')!;
    expect(hcm.name).toBe('Hồ Chí Minh');
    expect(provinceLabel(hcm)).toBe('Hồ Chí Minh (gồm Bà Rịa-Vũng Tàu, Bình Dương)');
    expect(provinceLabel(merged.find((p) => p.code === '84_VN101')!)).toBe('Hà Nội');
  });
  it.each([
    ['quang nam', 'Đà Nẵng'],
    ['binh duong', 'Hồ Chí Minh'],
    ['vung tau', 'Hồ Chí Minh'],
    ['da nang', 'Đà Nẵng'],
    ['hue', 'Thừa Thiên Huế'],
  ])('tìm "%s" ra %s', (q, name) => expect(filterProvinces(merged, q).map((p) => p.name)).toContain(name));
  it('nhóm không có tên nào trong 34 tên mới thì giữ đủ các dòng', () => {
    const rows = [{ code: 'x', name: 'Tên Lạ A' }, { code: 'x', name: 'Tên Lạ B' }];
    expect(mergeProvinces(rows).map((p) => p.name)).toEqual(['Tên Lạ A', 'Tên Lạ B']);
  });
  it('bảng tên cũ khớp danh mục: mọi tên đổi ra đúng tên đứng cùng mã tỉnh', () => {
    for (const p of PANCAKE_PROVINCES) expect(currentProvinceName(p.name), p.name).toBe(displayProvinceName(merged.find((m) => m.code === p.code)!.name));
  });
  it('dán địa chỉ tên cũ quy về dòng tỉnh mới cùng mã', () => {
    expect(canonicalProvince(PANCAKE_PROVINCES, { code: '84_VN121', name: 'Quảng Nam' }).name).toBe('Đà Nẵng');
  });
});
