import { describe, expect, it } from 'vitest';
import { HCM_EXCLUDED_WARDS_129, checkZoneDelivery, refillPointsFor, searchWards } from '@tubutree/shared-types';

const at = (hhmm: string) => new Date(`2026-12-18T${hhmm}:00+07:00`);
const base = { provinceCode: '84_VN129', wardCode: '84_VN129001' };

describe('HCM_EXCLUDED_WARDS_129', () => {
  it('đủ 66 phường, mã không trùng, đều thuộc 84_VN129', () => {
    expect(HCM_EXCLUDED_WARDS_129).toHaveLength(66);
    expect(new Set(HCM_EXCLUDED_WARDS_129.map(([c]) => c)).size).toBe(66);
    expect(HCM_EXCLUDED_WARDS_129.every(([c]) => /^84_VN129\d+$/.test(c))).toBe(true);
  });
});

describe('checkZoneDelivery', () => {
  it('phường TP.HCM cũ: Thực phẩm giao ngày mai, hoả tốc còn suất khi trong giờ', () => {
    const r = checkZoneDelivery({ ...base, now: at('10:00') });
    expect(r.status).toBe('ok');
    expect(r.food).toMatchObject({ date: '2026-12-19', afterCutoff: false, cutoff: '21:00' });
    expect(r.flower).toEqual({ expressOpen: true, window: '08:00–20:00' });
  });

  it('từ 21:00 Thực phẩm lùi sang ngày kia; 20:59 vẫn D+1', () => {
    expect(checkZoneDelivery({ ...base, now: at('21:00') }).food).toMatchObject({ date: '2026-12-20', afterCutoff: true });
    expect(checkZoneDelivery({ ...base, now: at('20:59') }).food?.afterCutoff).toBe(false);
  });

  it('tôn trọng giờ chốt cấu hình', () => {
    expect(checkZoneDelivery({ ...base, now: at('17:30'), cutoff: '17:00' }).food).toMatchObject({ afterCutoff: true, cutoff: '17:00' });
  });

  it('hoả tốc theo luật máy chủ: còn khi khung cuối 18:00 còn cách đủ 2 giờ (tới 16:00), 16:01 trở đi hết', () => {
    expect(checkZoneDelivery({ ...base, now: at('07:59') }).flower?.expressOpen).toBe(true);
    expect(checkZoneDelivery({ ...base, now: at('16:00') }).flower?.expressOpen).toBe(true);
    expect(checkZoneDelivery({ ...base, now: at('16:01') }).flower?.expressOpen).toBe(false);
    expect(checkZoneDelivery({ ...base, now: at('20:00') }).flower?.expressOpen).toBe(false);
  });

  it('cả 66 phường loại đều bị chặn', () => {
    for (const [code, name] of HCM_EXCLUDED_WARDS_129) {
      expect(checkZoneDelivery({ provinceCode: '84_VN129', wardCode: code, ward: name, now: at('10:00') }), code).toEqual({ status: 'blocked', food: null, flower: null });
    }
  });

  it('tỉnh khác bị chặn; Côn Đảo bị chặn theo tên', () => {
    expect(checkZoneDelivery({ provinceCode: '84_VN1', wardCode: '84_VN1001', now: at('10:00') }).status).toBe('blocked');
    expect(checkZoneDelivery({ provinceCode: '84_VN129', wardCode: '84_VN129999', ward: 'Đặc khu Côn Đảo', now: at('10:00') }).status).toBe('blocked');
  });

  it('danh sách loại từ cấu hình thay bảng mặc định', () => {
    expect(checkZoneDelivery({ ...base, excludedWards: ['84_VN129001'], now: at('10:00') }).status).toBe('blocked');
  });
});

describe('searchWards', () => {
  const wards = [
    { code: '1', name: 'Phường Tân Hiệp' },
    { code: '2', name: 'Phường Bến Thành' },
    { code: '3', name: 'Phường Tân Định' },
    { code: '4', name: 'Xã Hiệp Phước' },
  ];
  it('khớp không dấu, bỏ tiền tố, đầu tên xếp trước', () => {
    expect(searchWards(wards, 'tan').map((w) => w.code)).toEqual(['3', '1']);
    expect(searchWards(wards, 'Phường Bến').map((w) => w.code)).toEqual(['2']);
    expect(searchWards(wards, 'hiep').map((w) => w.code)).toEqual(['4', '1']);
  });
  it('chữ trống hoặc không khớp thì rỗng; có giới hạn số dòng', () => {
    expect(searchWards(wards, '  ')).toEqual([]);
    expect(searchWards(wards, 'zzz')).toEqual([]);
    expect(searchWards(wards, 'h', 2)).toHaveLength(2);
  });
});

describe('refillPointsFor', () => {
  const pts = [
    { name: 'Kho Tubu Thủ Đức', provinceName: 'Thành phố Hồ Chí Minh' },
    { name: 'Kho Hà Nội', provinceName: 'Hà Nội' },
    { name: 'Kho Tubu Quận 7', provinceName: 'TP. Hồ Chí Minh' },
  ];
  it('cùng thành phố, bất kể cách viết tên tỉnh', () => {
    expect(refillPointsFor(pts, 'Thành phố Hồ Chí Minh').map((p) => p.name)).toEqual(['Kho Tubu Quận 7', 'Kho Tubu Thủ Đức']);
    expect(refillPointsFor(pts, 'Hà Nội').map((p) => p.name)).toEqual(['Kho Hà Nội']);
  });
  it('không có điểm cùng thành phố thì rỗng', () => {
    expect(refillPointsFor(pts, 'Đà Nẵng')).toEqual([]);
    expect(refillPointsFor(pts, '')).toEqual([]);
  });
});
