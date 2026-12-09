import { BadRequestException } from '@nestjs/common';
import { isHcmAddress, zoneDeliveryNotes, zoneHcmOnlyMessage, zonesInCart } from '@tubutree/shared-types';
import { assertZoneHcmOnly, loadZoneHcmPolicy } from './zone-delivery-rules';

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

describe('ranh giới TP.HCM cũ (09/12): loại Bình Dương cũ, Bà Rịa-Vũng Tàu cũ, Côn Đảo', () => {
  const ward = (wardCode: string, name: string) => ({ provinceCode: '84_VN79', province: 'Thành phố Hồ Chí Minh', wardCode, ward: name });

  it('phường nằm trong danh sách loại (mã hoặc tên, bỏ dấu, có hoặc không tiền tố Phường) → không giao', () => {
    const excluded = ['84_VN79_30001', 'Thủ Dầu Một', 'phuong vung tau'];
    expect(isHcmAddress(ward('84_VN79_30001', 'Phường X'), excluded)).toBe(false);
    expect(isHcmAddress(ward('84_VN79_99999', 'Phường Thủ Dầu Một'), excluded)).toBe(false);
    expect(isHcmAddress(ward('84_VN79_99999', 'Vũng Tàu'), excluded)).toBe(false);
  });

  it('phường TP.HCM cũ (kể cả TP. Thủ Đức) vẫn giao; tên chỉ khớp NGUYÊN CỤM, không khớp một phần', () => {
    const excluded = ['Thủ Dầu Một'];
    expect(isHcmAddress(ward('84_VN79_26740', 'Phường Bến Thành'), excluded)).toBe(true);
    expect(isHcmAddress(ward('84_VN79_27000', 'Phường Thủ Đức'), excluded)).toBe(true);
    expect(isHcmAddress(ward('84_VN79_27001', 'Phường Thủ Dầu Một Mới'), excluded)).toBe(true);
  });

  it('Côn Đảo luôn bị loại, kể cả khi danh sách cấu hình rỗng', () => {
    expect(isHcmAddress(ward('84_VN79_1', 'Đặc khu Côn Đảo'), [])).toBe(false);
    expect(isHcmAddress(ward('84_VN79_1', 'Côn Đảo'), [])).toBe(false);
  });

  it('danh sách rỗng: mọi phường của mã 79 giao được (hành vi trước khi có danh sách)', () => {
    expect(isHcmAddress(ward('84_VN79_30001', 'Phường Thủ Dầu Một'), [])).toBe(true);
  });

  it('assertZoneHcmOnly dùng danh sách loại; công tắc tắt thì cho qua mọi địa chỉ', () => {
    const lines = [{ foodLine: true }];
    const a = ward('84_VN79_30001', 'Phường Thủ Dầu Một');
    expect(() => assertZoneHcmOnly(lines, a, { enabled: true, excludedWards: ['Thủ Dầu Một'] })).toThrow(BadRequestException);
    expect(() => assertZoneHcmOnly(lines, a, { enabled: false, excludedWards: ['Thủ Dầu Một'] })).not.toThrow();
    expect(() => assertZoneHcmOnly(lines, ward('84_VN01_1', 'Phường Y'), { enabled: false, excludedWards: [] })).not.toThrow();
  });
});

describe('loadZoneHcmPolicy', () => {
  const cfg = (m: Record<string, unknown>) => ({ get: async <T>(k: string, fb?: T): Promise<T> => (k in m ? m[k] : fb) as T });
  it('mặc định BẬT, không loại phường; đọc công tắc và danh sách từ cấu hình; cấu hình hỏng thì vẫn BẬT', async () => {
    expect(await loadZoneHcmPolicy(cfg({}))).toEqual({ enabled: true, excludedWards: [] });
    expect(await loadZoneHcmPolicy(undefined)).toEqual({ enabled: true, excludedWards: [] });
    expect(await loadZoneHcmPolicy(cfg({ 'zones.hcm_only_enabled': false, 'zones.hcm_excluded_wards': ['A', '', 3, 'B'] }))).toEqual({ enabled: false, excludedWards: ['A', 'B'] });
    expect(await loadZoneHcmPolicy(cfg({ 'zones.hcm_only_enabled': 'sai', 'zones.hcm_excluded_wards': 'khong-phai-mang' }))).toEqual({ enabled: true, excludedWards: [] });
  });
});

describe('zoneDeliveryNotes', () => {
  it('thực phẩm: trước 21:00 giao ngày mai, quá giờ nói rõ nhận ngày kia; hoa: hỏa tốc; không khu: không chữ', () => {
    expect(zoneDeliveryNotes([])).toEqual([]);
    expect(zoneDeliveryNotes(['food'], { vnMinutes: 20 * 60 })).toEqual(['Chỉ giao TP.HCM', 'Thực phẩm: đặt trước 21:00 hôm nay, giao ngày mai']);
    expect(zoneDeliveryNotes(['food'], { vnMinutes: 21 * 60 })[1]).toContain('đã quá giờ chốt 21:00');
    expect(zoneDeliveryNotes(['food'], { cutoff: '10:30', vnMinutes: 600 })[1]).toContain('trước 10:30');
    expect(zoneDeliveryNotes(['flower'])[1]).toContain('hỏa tốc');
  });
});
