import { describe, expect, it } from 'vitest';
import { currentProvinceName, displayProvinceName, filterProvinces, mergeProvinces, provinceLabel } from './geo-provinces';
import { PANCAKE_PROVINCES } from './geo-provinces.fixture';

const hue = mergeProvinces(PANCAKE_PROVINCES).find((p) => p.code === '84_VN120')!;

describe('Huế: chỉ đổi chữ hiển thị', () => {
  it('danh sách và địa chỉ đã lưu hiện "Huế"; tên và mã của dòng (thứ gửi đi) giữ nguyên', () => {
    expect(provinceLabel(hue)).toBe('Huế');
    expect(displayProvinceName('Thừa Thiên Huế')).toBe('Huế');
    expect(currentProvinceName('Tỉnh Thừa Thiên Huế')).toBe('Huế');
    expect(hue.name).toBe('Thừa Thiên Huế');
    expect(hue.code).toBe('84_VN120');
  });

  it.each(['hue', 'thua thien', 'Thừa Thiên Huế'])('tìm "%s" vẫn ra dòng đó', (q) => {
    expect(filterProvinces([hue], q)).toEqual([hue]);
  });

  it('tỉnh khác không đổi', () => {
    expect(displayProvinceName('Hà Nội')).toBe('Hà Nội');
  });
});
