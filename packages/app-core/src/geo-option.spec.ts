import { describe, expect, it } from 'vitest';
import { findGeoOption, geoOptionKey } from './geo-option';

// Dữ liệu thật của /geo/provinces trên PROD (20/12): ba tỉnh cũ chung mã tỉnh mới.
const PROVINCES = [
  { code: '84_VN129', name: 'Bà Rịa-Vũng Tàu' },
  { code: '84_VN129', name: 'Bình Dương' },
  { code: '84_VN01', name: 'Hà Nội' },
  { code: '84_VN129', name: 'Hồ Chí Minh' },
];

describe('findGeoOption', () => {
  it('khách chọn Hồ Chí Minh thì trả đúng Hồ Chí Minh, không phải dòng đầu cùng mã', () => {
    expect(findGeoOption(PROVINCES, '84_VN129', 'Hồ Chí Minh')?.name).toBe('Hồ Chí Minh');
  });
  it('tên lưu không khớp mà mã chung nhiều tỉnh: không đoán dòng nào (để khách chọn lại), không lấy dòng đầu cùng mã', () => {
    expect(findGeoOption(PROVINCES, '84_VN129', 'Thành phố Hồ Chí Minh')).toBeUndefined();
    expect(findGeoOption(PROVINCES, '84_VN129', 'TP HCM')).toBeUndefined();
    expect(findGeoOption(PROVINCES, '84_VN129')).toBeUndefined();
  });
  it('tên lưu không khớp mà mã chỉ có một dòng: lấy dòng đó (không có gì để nhầm)', () => {
    expect(findGeoOption(PROVINCES, '84_VN01', 'Thành phố Hà Nội')?.name).toBe('Hà Nội');
    expect(findGeoOption(PROVINCES, '84_VN01')?.name).toBe('Hà Nội');
  });
  it('không có mã thì không chọn gì', () => {
    expect(findGeoOption(PROVINCES, '', 'Hà Nội')).toBeUndefined();
  });
});

describe('geoOptionKey', () => {
  it('khoá khác nhau cho các tỉnh chung mã', () => {
    expect(new Set(PROVINCES.map(geoOptionKey)).size).toBe(PROVINCES.length);
  });
});
