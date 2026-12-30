import { describe, expect, it } from 'vitest';
import { isHcmOldArea } from '@tubutree/shared-types';

const HCM = 'Hồ Chí Minh';
const at = (ward: string, wardCode: string, extra: Record<string, string> = {}) => ({ province: HCM, provinceCode: '84_VN129', ward, wardCode, ...extra });

describe('isHcmOldArea: TP.HCM địa giới cũ, xét theo phường', () => {
  it.each([
    ['Quận 1', at('Phường Bến Thành', '84_VN12921')],
    ['Xã Thạnh An (Cần Giờ) không lẫn với Xã Thanh An (Bình Dương)', at('Xã Thạnh An', '84_VN129167')],
    ['tên tỉnh cũ còn lưu nhưng phường ở TP.HCM cũ', at('Phường Bến Thành', '84_VN12921', { province: 'Bình Dương' })],
    ['địa chỉ 3 cấp cũ có quận, chưa có mã phường', { province: 'TP. Hồ Chí Minh', district: 'Quận 1', ward: 'Phường Bến Nghé' }],
  ])('trong khu: %s', (_n, a) => expect(isHcmOldArea(a)).toBe(true));

  it.each([
    ['Thủ Dầu Một', at('Phường Thủ Dầu Một', '84_VN12987')],
    ['Vũng Tàu', at('Phường Vũng Tàu', '84_VN129102')],
    ['Côn Đảo', at('Đặc khu Côn Đảo', '84_VN129163')],
    ['Xã Thanh An', at('Xã Thanh An', '84_VN129145')],
    ['mã 79 cũ nhưng tên phường Bình Dương', { province: HCM, wardCode: '84_VN7926740', ward: 'Phường Thủ Dầu Một' }],
    ['chưa chọn phường', { province: HCM, provinceCode: '84_VN129' }],
    ['mã phường 00, không biết nơi nào', at('Phường Phú Cường', '00')],
    ['chỉ có tên phường, không mã, không quận', { province: HCM, ward: 'Phường Bến Thành' }],
    ['địa chỉ cũ có quận nhưng là Côn Đảo', { province: HCM, district: 'Huyện Côn Đảo', ward: 'Đặc khu Côn Đảo' }],
    ['Hội An', { province: 'Đà Nẵng', ward: 'Phường Hội An', wardCode: '84_VN12101' }],
    ['rỗng', {}],
  ])('ngoài khu: %s', (_n, a) => expect(isHcmOldArea(a)).toBe(false));
});
