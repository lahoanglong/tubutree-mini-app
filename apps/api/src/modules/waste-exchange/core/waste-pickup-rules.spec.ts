import { BadRequestException } from '@nestjs/common';
import { assertPickupItemsAllowedForProvince, isHcmProvince, PICKUP_BATTERY_HCM_ONLY_MESSAGE } from './waste-pickup-rules';

describe('isHcmProvince', () => {
  it.each(['Thành phố Hồ Chí Minh', 'TP. Hồ Chí Minh', 'TP.HCM', 'tp hcm', 'Hồ Chí Minh', 'Ho Chi Minh City', 'THÀNH PHỐ HỒ CHÍ MINH', ' Sài Gòn '])(
    'nhận %s',
    (v) => expect(isHcmProvince(v)).toBe(true),
  );

  it.each(['Hà Nội', 'Bình Dương', 'Thành phố Thủ Đức', 'Đồng Nai', 'Tỉnh Hồ Chí Minh Xa', '', null, undefined])('từ chối %s', (v) =>
    expect(isHcmProvince(v as string | null | undefined)).toBe(false),
  );
});

describe('assertPickupItemsAllowedForProvince', () => {
  it('Pin cũ ở tỉnh khác bị chặn đúng câu thông báo', () => {
    expect(() => assertPickupItemsAllowedForProvince([{ hazardous: true }], { province: 'Hà Nội' })).toThrow(new BadRequestException(PICKUP_BATTERY_HCM_ONLY_MESSAGE));
  });

  const hcm = (ward: string, wardCode: string) => ({ province: 'Hồ Chí Minh', provinceCode: '84_VN129', ward, wardCode });

  it('Pin cũ ở TP.HCM được nhận', () => {
    expect(() => assertPickupItemsAllowedForProvince([{ hazardous: true }], hcm('Phường Bến Thành', '84_VN12921'))).not.toThrow();
  });

  it.each([
    ['Thủ Dầu Một', hcm('Phường Thủ Dầu Một', '84_VN12987')],
    ['Vũng Tàu', hcm('Phường Vũng Tàu', '84_VN129102')],
    ['Côn Đảo', hcm('Đặc khu Côn Đảo', '84_VN129163')],
  ])('Pin cũ ở %s (cùng mã tỉnh TP.HCM) bị chặn', (_n, address) => {
    expect(() => assertPickupItemsAllowedForProvince([{ hazardous: true }], address)).toThrow(BadRequestException);
  });

  it('hàng thường nhận ở mọi tỉnh', () => {
    expect(() => assertPickupItemsAllowedForProvince([{ hazardous: false }], { province: 'Hà Nội' })).not.toThrow();
  });

  it('thiếu tỉnh với Pin cũ bị chặn', () => {
    expect(() => assertPickupItemsAllowedForProvince([{ hazardous: true }], undefined)).toThrow(BadRequestException);
  });
});
