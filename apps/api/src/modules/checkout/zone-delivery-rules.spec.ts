import { BadRequestException } from '@nestjs/common';
import { isHcmAddress, zoneHcmOnlyMessage, zonesInCart } from '@tubutree/shared-types';
import { assertZoneHcmOnly } from './zone-delivery-rules';

const HCM = { provinceCode: '79', province: 'Thành phố Hồ Chí Minh' };
const HN = { provinceCode: '01', province: 'Thành phố Hà Nội' };

describe('isHcmAddress', () => {
  it.each([
    [{ provinceCode: '79' }, true],
    [{ provinceCode: '84_VN79' }, true],
    [{ provinceCode: '01', province: 'Hồ Chí Minh' }, false], // mã tỉnh thắng tên
    [{ provinceCode: '', province: 'TP. Hồ Chí Minh' }, true],
    [{ provinceCode: '', province: 'TP.HCM' }, true],
    [{ provinceCode: '', province: 'Ho Chi Minh City' }, true],
    [{ provinceCode: '', province: 'Sài Gòn' }, true],
    [{ provinceCode: '', province: 'Bình Dương (gần Hồ Chí Minh)' }, false],
    [{ provinceCode: '179' }, false],
    [{}, false],
  ])('%j → %s', (a, ok) => expect(isHcmAddress(a)).toBe(ok));
});

describe('assertZoneHcmOnly', () => {
  it('giỏ không có hàng khu: mọi tỉnh đều qua', () => {
    expect(() => assertZoneHcmOnly([{}, {}], HN)).not.toThrow();
    expect(() => assertZoneHcmOnly([], HN)).not.toThrow();
  });

  it('hàng khu + địa chỉ HCM: qua', () => {
    expect(() => assertZoneHcmOnly([{ foodLine: true }, { flowerLine: true }], HCM)).not.toThrow();
  });

  it('thực phẩm giao Hà Nội: 400 mang code ZONE_HCM_ONLY và tên khu', () => {
    try {
      assertZoneHcmOnly([{}, { foodLine: true }], HN);
      throw new Error('phải ném lỗi');
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      const body = (e as BadRequestException).getResponse() as { code: string; zones: string[]; message: string };
      expect(body.code).toBe('ZONE_HCM_ONLY');
      expect(body.zones).toEqual(['food']);
      expect(body.message).toContain('Thực phẩm Chợ Deli');
      expect(body.message).toContain('TP.HCM');
    }
  });

  it('hoa giao ngoài HCM: 400; giỏ cả hai khu nêu cả hai', () => {
    expect(() => assertZoneHcmOnly([{ flowerLine: true }], HN)).toThrow(BadRequestException);
    expect(zonesInCart([{ flowerLine: true }, { foodLine: true }])).toEqual(['food', 'flower']);
    expect(zoneHcmOnlyMessage(['food', 'flower'])).toContain('Thực phẩm Chợ Deli và Hoa tươi La Vie Est Belle');
  });

  it('địa chỉ thiếu mã tỉnh nhưng tên là HCM: qua; tên tỉnh khác: chặn', () => {
    expect(() => assertZoneHcmOnly([{ foodLine: true }], { provinceCode: '', province: 'TP.HCM' })).not.toThrow();
    expect(() => assertZoneHcmOnly([{ foodLine: true }], { provinceCode: '', province: 'Đà Nẵng' })).toThrow(BadRequestException);
  });
});
