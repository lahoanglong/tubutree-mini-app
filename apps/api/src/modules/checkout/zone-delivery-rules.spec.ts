import { BadRequestException } from '@nestjs/common';
import { foodCutoffCountdown, foodDeliveryFor, foodScheduleOf, isHcmAddress, productZoneFlags, zoneDeliveryNotes, zoneHcmOnlyMessage, zoneScopeNote, zonesInCart } from '@tubutree/shared-types';
import { assertZoneHcmOnly, loadZoneHcmPolicy, zoneLinesOfOrder } from './zone-delivery-rules';
import { ZONE_JSON_RULES } from '../catalog/zone-storefronts';

const HCM = { provinceCode: '79', province: 'Thành phố Hồ Chí Minh' };
/** Hàng rào đủ dữ liệu (có danh sách phường loại hợp lệ): địa chỉ HCM mới đi qua. */
const FENCE_OK = { enabled: true, excludedWards: ['84_VN7926740'], wardsValid: true };
const HN = { provinceCode: '01', province: 'Thành phố Hà Nội' };

describe('isHcmAddress', () => {
  it.each([
    [{ provinceCode: '79' }, true],
    [{ provinceCode: '84_VN79' }, true],
    [{ provinceCode: '84_VN129' }, true], // mã TP.HCM của Pancake 2 cấp (kiểm API thật 16/12)
    [{ provinceCode: '129' }, true],
    [{ provinceCode: '1129' }, false],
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
    expect(() => assertZoneHcmOnly([{ foodLine: true }, { flowerLine: true }], HCM, FENCE_OK)).not.toThrow();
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
    expect(zoneHcmOnlyMessage(['food', 'flower'])).toContain('Thực phẩm Chợ Deli và Hoa tươi La Vie Est Belle chỉ giao trong TP.HCM, chưa giao tới Bình Dương');
  });

  it('địa chỉ thiếu mã tỉnh nhưng tên là HCM: qua; tên tỉnh khác: chặn', () => {
    expect(() => assertZoneHcmOnly([{ foodLine: true }], { provinceCode: '', province: 'TP.HCM' }, FENCE_OK)).not.toThrow();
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
    expect(() => assertZoneHcmOnly(lines, a, { enabled: true, excludedWards: ['Thủ Dầu Một'], wardsValid: true })).toThrow(BadRequestException);
    expect(() => assertZoneHcmOnly(lines, a, { enabled: false, excludedWards: ['Thủ Dầu Một'], wardsValid: true })).not.toThrow();
    expect(() => assertZoneHcmOnly(lines, ward('84_VN01_1', 'Phường Y'), { enabled: false, excludedWards: [], wardsValid: true })).not.toThrow();
  });
});

describe('mã tỉnh Pancake 2 cấp 84_VN129 (16/12)', () => {
  const ward = (wardCode: string, name: string) => ({ provinceCode: '84_VN129', province: 'Thành phố Hồ Chí Minh', wardCode, ward: name });
  it('phường trong danh sách loại (mã 84_VN129…) bị chặn, phường TP.HCM cũ qua', () => {
    const excluded = ['84_VN129100', '84_VN129_101'];
    expect(isHcmAddress(ward('84_VN129100', 'Phường Thủ Dầu Một'), excluded)).toBe(false);
    expect(isHcmAddress(ward('84_VN129101', 'Phường Phú Lợi'), excluded)).toBe(false);
    expect(isHcmAddress(ward('84_VN129001', 'Phường Bến Nghé'), excluded)).toBe(true);
  });
});

describe('loadZoneHcmPolicy', () => {
  const cfg = (m: Record<string, unknown>) => ({ get: async <T>(k: string, fb?: T): Promise<T> => (k in m ? m[k] : fb) as T });
  it('mặc định BẬT, không loại phường; đọc công tắc và danh sách từ cấu hình; cấu hình hỏng thì vẫn BẬT', async () => {
    expect(await loadZoneHcmPolicy(cfg({}))).toEqual({ enabled: true, excludedWards: [], wardsValid: false });
    expect(await loadZoneHcmPolicy(undefined)).toEqual({ enabled: true, excludedWards: [], wardsValid: false });
    expect(await loadZoneHcmPolicy(cfg({ 'zones.hcm_only_enabled': false, 'zones.hcm_excluded_wards': ['A', '', 3, 'B'] }))).toEqual({ enabled: false, excludedWards: ['A', 'B'], wardsValid: false });
    expect(await loadZoneHcmPolicy(cfg({ 'zones.hcm_only_enabled': 'sai', 'zones.hcm_excluded_wards': 'khong-phai-mang' }))).toEqual({ enabled: true, excludedWards: [], wardsValid: false });
    expect(await loadZoneHcmPolicy(cfg({ 'zones.hcm_excluded_wards': ['84_VN7926740'] }))).toEqual({ enabled: true, excludedWards: ['84_VN7926740'], wardsValid: true });
  });
});

describe('zoneDeliveryNotes', () => {
  it('thực phẩm: trước 21:00 giao ngày mai, quá giờ nói rõ nhận ngày kia; hoa: hoả tốc; không khu: không chữ', () => {
    expect(zoneDeliveryNotes([])).toEqual([]);
    expect(zoneDeliveryNotes(['food'], { vnMinutes: 20 * 60 })).toEqual(['Chỉ giao TP.HCM', 'Thực phẩm: Nay đặt · Mai giao (trước 21:00)']);
    expect(zoneDeliveryNotes(['food'], { vnMinutes: 21 * 60 })[1]).toContain('đã quá giờ chốt 21:00');
    expect(zoneDeliveryNotes(['food'], { cutoff: '10:30', vnMinutes: 600 })[1]).toContain('trước 10:30');
    expect(zoneDeliveryNotes(['flower'], { vnMinutes: 10 * 60 })[1]).toContain('Hoả tốc từ 2 giờ');
  });
});

describe('mã phường trong danh sách loại (Opus M1)', () => {
  const ward = (wardCode: string, name = 'Phường X') => ({ provinceCode: '84_VN79', province: 'Thành phố Hồ Chí Minh', wardCode, ward: name });

  it('khớp mã phường bất kể hoa/thường và gạch dưới: "84_VN7926740" == "84_vn79_26740"', () => {
    expect(isHcmAddress(ward('84_VN7926740'), ['84_VN79_26740'])).toBe(false);
    expect(isHcmAddress(ward('84_VN79_26740'), ['84_vn7926740'])).toBe(false);
    expect(isHcmAddress(ward('84_VN7926741'), ['84_VN7926740'])).toBe(true);
  });

  it('tên viết tắt "P. Thủ Dầu Một", "TT. X" khớp danh sách tên', () => {
    expect(isHcmAddress(ward('84_VN79_1', 'P. Thủ Dầu Một'), ['Thủ Dầu Một'])).toBe(false);
    expect(isHcmAddress(ward('84_VN79_1', 'Thủ Dầu Một'), ['P. Thủ Dầu Một'])).toBe(false);
  });

  it('khoá cấu hình: mã đúng khuôn tỉnh 79 hoặc tên qua; mã sai khuôn bị từ chối (tránh danh sách im lặng không khớp gì)', () => {
    const rule = ZONE_JSON_RULES['zones.hcm_excluded_wards']!;
    expect(rule(['84_VN7926740', '84_VN79_26740', 'Phường Thủ Dầu Một'])).toBeNull();
    expect(rule(['84_VN01_26740'])).toContain('không phải mã phường của TP.HCM');
    expect(rule(['84_VN79'])).toContain('không phải mã phường');
    expect(rule([''])).not.toBeNull();
    expect(rule('x')).not.toBeNull();
  });
});

describe('zoneLinesOfOrder (đơn đã đặt, khách tự sửa địa chỉ)', () => {
  const dbOf = (vars: { sku: string; brand: string; storefrontId: string | null; slug: string | null }[]) => ({
    orderItem: { findMany: async () => vars.map((_, i) => ({ variationId: `v${i}` })) },
    variation: { findMany: async () => vars.map((v) => ({ sku: v.sku, product: { brand: v.brand, storefrontId: v.storefrontId, storefront: v.slug ? { slug: v.slug } : null } })) },
  });
  const cfg = { get: async <T,>(k: string, fb?: T): Promise<T> => (k === 'food.chodeli_storefront_id' ? 'sf-cdl' : fb) as T };

  it('nhận ra thực phẩm (SKU, thương hiệu, gian hàng Chợ Deli) và hoa (gian hàng); hàng thường không có cờ', async () => {
    const lines = await zoneLinesOfOrder(
      dbOf([
        { sku: 'CDL-1', brand: 'X', storefrontId: null, slug: null },
        { sku: 'MCH-2', brand: 'Chợ Deli', storefrontId: 'sf-cdl', slug: 'cho-deli' },
        { sku: 'LVEB-3', brand: 'LVEB', storefrontId: 'sf-hoa', slug: 'la-vie-est-belle' },
        { sku: 'TB-4', brand: 'Tubu', storefrontId: null, slug: null },
      ]) as never,
      cfg,
      'o1',
    );
    expect(lines).toEqual([{ foodLine: true }, { foodLine: true }, { flowerLine: true }, {}]);
  });

  it('đơn rỗng: không có dòng khu → sửa địa chỉ không bị chặn', async () => {
    expect(await zoneLinesOfOrder({ orderItem: { findMany: async () => [] }, variation: { findMany: async () => [] } } as never, cfg, 'o1')).toEqual([]);
  });

  it('kết hợp với luật: đơn thực phẩm sửa sang phường bị loại → 400', async () => {
    const lines = await zoneLinesOfOrder(dbOf([{ sku: 'CDL-1', brand: 'X', storefrontId: null, slug: null }]) as never, cfg, 'o1');
    expect(() => assertZoneHcmOnly(lines, { provinceCode: '84_VN79', wardCode: '84_VN7930001', ward: 'Phường Thủ Dầu Một' }, { enabled: true, excludedWards: ['84_VN7930001'], wardsValid: true })).toThrow(BadRequestException);
  });
});

describe('foodDeliveryFor (ngày giao D+1, giờ chốt 21:00 giờ VN)', () => {
  const at = (iso: string, cutoff?: string) => foodDeliveryFor(new Date(iso), cutoff);

  it('trước giờ chốt: giao ngày mai theo giờ VN (không theo UTC)', () => {
    // 20:59 giờ VN ngày 09/12 = 13:59 UTC
    expect(at('2026-12-09T13:59:00Z')).toEqual({ date: '2026-12-10', cutoff: '21:00', afterCutoff: false });
    // 00:30 giờ VN ngày 10/12 = 17:30 UTC ngày 09/12: ngày giao tính theo ngày VN (11/12)
    expect(at('2026-12-09T17:30:00Z').date).toBe('2026-12-11');
  });

  it('đúng giờ chốt và sau đó: giao ngày kia', () => {
    expect(at('2026-12-09T14:00:00Z')).toEqual({ date: '2026-12-11', cutoff: '21:00', afterCutoff: true });
    expect(at('2026-12-09T16:59:00Z').date).toBe('2026-12-11');
  });

  it('qua cuối tháng, cuối năm; giờ chốt cấu hình; cấu hình sai khuôn dùng 21:00', () => {
    expect(at('2026-12-30T05:00:00Z').date).toBe('2026-12-31');
    expect(at('2026-12-31T05:00:00Z').date).toBe('2027-01-01');
    expect(at('2026-12-31T15:00:00Z').date).toBe('2027-01-02');
    expect(at('2026-12-09T04:00:00Z', '10:30')).toEqual({ date: '2026-12-11', cutoff: '10:30', afterCutoff: true });
    expect(at('2026-12-09T04:00:00Z', 'sai').cutoff).toBe('21:00');
  });
});

describe('productZoneFlags (nhãn thẻ/PDP)', () => {
  it('hoa theo slug lveb-, thực phẩm theo thương hiệu hoặc SKU CDL-; hàng thường rỗng', () => {
    expect(productZoneFlags({ slug: 'lveb-hoa', brand: 'X' })).toEqual({ flowerLine: true });
    expect(productZoneFlags({ slug: 'gao', brand: 'Chodeli' })).toEqual({ foodLine: true });
    expect(productZoneFlags({ slug: 'gao', brand: 'X', skus: ['A-1', 'CDL-GAO'] })).toEqual({ foodLine: true });
    expect(productZoneFlags({ slug: 'nuoc-rua-chen', brand: 'Fuwa3e', skus: ['FW-1'] })).toEqual({});
  });
});

describe('productZoneFlags: nhận hàng Thực phẩm gian hàng thử nghiệm theo slug cdl-', () => {
  it('slug cdl- (thương hiệu "Chợ Deli" có dấu cách, thẻ không có SKU) là hàng Thực phẩm; slug thường không', () => {
    expect(productZoneFlags({ slug: 'cdl-rau-muong', brand: 'Chợ Deli' })).toEqual({ foodLine: true });
    expect(productZoneFlags({ slug: 'CDL-Rau', brand: null })).toEqual({ foodLine: true });
    expect(productZoneFlags({ slug: 'rau-muong', brand: 'Tubu' })).toEqual({});
    expect(productZoneFlags({ slug: 'cdl-', brand: 'Tubu' })).toEqual({});
  });
});

describe('zoneDeliveryNotes: chữ PO chốt 09/12 (Nay đặt · Mai giao, hoả tốc 08:00-20:00)', () => {
  it('Thực phẩm: "Nay đặt · Mai giao (trước 21:00)" trước giờ chốt; quá giờ chốt nói giao ngày kia', () => {
    expect(zoneDeliveryNotes(['food'], { cutoff: '21:00', vnMinutes: 10 * 60 })).toContain('Thực phẩm: Nay đặt · Mai giao (trước 21:00)');
    expect(zoneDeliveryNotes(['food'], { cutoff: '21:00', vnMinutes: 21 * 60 }).join(' ')).toContain('giao ngày kia');
  });
  it('Hoa: chỉ hứa "Hoả tốc từ 2 giờ" khi hôm nay còn khung kịp 120 phút (khung cuối 18:00 nên tới 16:00); sau đó hết khung, chọn ngày giờ tặng', () => {
    for (const m of [0, 8 * 60, 12 * 60, 16 * 60]) expect(zoneDeliveryNotes(['flower'], { vnMinutes: m }).join(' ')).toContain('Hoả tốc từ 2 giờ (08:00–20:00)');
    for (const m of [16 * 60 + 1, 17 * 60, 20 * 60, 23 * 60 + 59]) {
      const t = zoneDeliveryNotes(['flower'], { vnMinutes: m }).join(' ');
      expect(t).toContain('hôm nay đã hết khung hoả tốc');
      expect(t).not.toContain('Hoả tốc từ');
    }
  });
  it('chưa biết giờ (HTML máy chủ): không hứa hoả tốc, chỉ "Chọn giờ giao" kèm khung giờ', () => {
    const t = zoneDeliveryNotes(['flower']).join(' ');
    expect(t).toContain('Chọn giờ giao (08:00–20:00)');
    expect(t).not.toMatch(/hoả tốc/i);
  });
  it('không còn chữ "2–4 giờ" ở mọi trạng thái', () => {
    for (const m of [undefined, 0, 10 * 60, 17 * 60]) expect(zoneDeliveryNotes(['flower'], m === undefined ? {} : { vnMinutes: m }).join(' ')).not.toMatch(/2[–-]4/);
  });
});

describe('assertZoneHcmOnly: đóng khi danh sách phường loại không hợp lệ (R22 Opus)', () => {
  const OPEN = { enabled: true, excludedWards: [], wardsValid: false };
  it('địa chỉ trông như TP.HCM nhưng chưa có danh sách: ZONE_HCM_ONLY, câu "tạm chưa nhận đơn" (không đổ lỗi địa chỉ)', () => {
    try {
      assertZoneHcmOnly([{ foodLine: true }], HCM, OPEN);
      throw new Error('phải ném lỗi');
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      const body = (e as BadRequestException).getResponse() as { code: string; zones: string[]; message: string };
      expect(body.code).toBe('ZONE_HCM_ONLY');
      expect(body.zones).toEqual(['food']);
      expect(body.message).toContain('tạm chưa nhận đơn');
    }
  });
  it('giỏ không có hàng khu: không xét; công tắc hcm_only tắt: không xét; mặc định (không truyền chính sách) cũng đóng', () => {
    expect(() => assertZoneHcmOnly([{}], HCM, OPEN)).not.toThrow();
    expect(() => assertZoneHcmOnly([{ foodLine: true }], HCM, { ...OPEN, enabled: false })).not.toThrow();
    expect(() => assertZoneHcmOnly([{ foodLine: true }], HCM)).toThrow(BadRequestException);
  });
});

describe('foodCutoffCountdown (đếm ngược giờ chốt 21:00 theo giờ Việt Nam)', () => {
  const at = (iso: string, cutoff?: string) => foodCutoffCountdown(new Date(iso), cutoff);

  it('còn 2 giờ 15 phút: nói "2h15p", giao ngày mai kèm ngày', () => {
    // 18:45 giờ VN ngày 09/12 = 11:45 UTC
    const c = at('2026-12-09T11:45:00Z');
    expect(c).toMatchObject({ open: true, minutesLeft: 135, cutoff: '21:00', date: '2026-12-10' });
    expect(c.text).toBe('Đặt trong 2h15p nữa để giao ngày mai (10/12) · chốt 21:00');
  });

  it('dưới 1 giờ nói số phút; còn vài giây vẫn là "1 phút", không bao giờ "0 phút" khi còn đặt được', () => {
    expect(at('2026-12-09T13:15:00Z').text).toContain('Đặt trong 45 phút nữa');
    expect(at('2026-12-09T13:59:30Z')).toMatchObject({ open: true, minutesLeft: 1 });
    expect(at('2026-12-09T13:59:30Z').text).toContain('1 phút');
  });

  it('đúng 21:00:00 và sau đó: đã chốt, tự chuyển sang ngày kia (D+2)', () => {
    const c = at('2026-12-09T14:00:00Z');
    expect(c).toMatchObject({ open: false, minutesLeft: 0, date: '2026-12-11' });
    expect(c.text).toBe('Đã quá giờ chốt 21:00 · đơn đặt bây giờ giao ngày kia (11/12)');
    expect(at('2026-12-09T16:59:59Z').date).toBe('2026-12-11');
  });

  it('qua nửa đêm giờ VN: ngày mới, lại còn mở (00:00 VN = 17:00 UTC hôm trước)', () => {
    const c = at('2026-12-09T17:00:00Z');
    expect(c).toMatchObject({ open: true, minutesLeft: 21 * 60, date: '2026-12-11' });
    expect(c.text).toContain('Đặt trong 21h00p nữa');
  });

  it('không phụ thuộc múi giờ máy chạy test: cùng một thời điểm UTC ra cùng kết quả', () => {
    const original = process.env.TZ;
    try {
      for (const tz of ['UTC', 'America/Los_Angeles', 'Asia/Tokyo']) {
        process.env.TZ = tz;
        expect(at('2026-12-09T11:45:00Z').text).toBe('Đặt trong 2h15p nữa để giao ngày mai (10/12) · chốt 21:00');
      }
    } finally {
      process.env.TZ = original;
    }
  });

  it('giờ chốt cấu hình và qua cuối năm', () => {
    expect(at('2026-12-31T02:00:00Z', '10:30').text).toBe('Đặt trong 1h30p nữa để giao ngày mai (01/01) · chốt 10:30');
    expect(at('2026-12-31T15:00:00Z').date).toBe('2027-01-02');
  });

  it('zoneDeliveryNotes dùng chữ đếm ngược khi có `now`', () => {
    expect(zoneDeliveryNotes(['food'], { now: new Date('2026-12-09T11:45:00Z') })[1]).toBe('Thực phẩm: Đặt trong 2h15p nữa để giao ngày mai (10/12) · chốt 21:00');
  });
});

describe('món đặt trước (Mua hộ, SKU CDL-MH-): không hứa ngày mai', () => {
  const noon = new Date('2026-12-09T05:00:00Z');

  it('productZoneFlags: mọi phân loại là Mua hộ thì có preorderLine; hàng thường, thiếu SKU, hay lẫn hai loại thì không', () => {
    expect(productZoneFlags({ slug: 'cdl-x', skus: ['CDL-MH-cm1'] })).toEqual({ foodLine: true, preorderLine: true });
    expect(productZoneFlags({ slug: 'cdl-x', skus: ['CDL-cm1'] })).toEqual({ foodLine: true });
    expect(productZoneFlags({ slug: 'cdl-x' })).toEqual({ foodLine: true });
    expect(productZoneFlags({ slug: 'cdl-x', skus: ['CDL-MH-cm1', 'CDL-cm2'] })).toEqual({ foodLine: true });
  });

  it('foodScheduleOf: không có thực phẩm, chỉ hàng thường, chỉ đặt trước, lẫn hai loại', () => {
    expect(foodScheduleOf([{}, { flowerLine: true }])).toBe('none');
    expect(foodScheduleOf([{ foodLine: true }, {}])).toBe('next_day');
    expect(foodScheduleOf([{ foodLine: true, preorderLine: true }])).toBe('preorder');
    expect(foodScheduleOf([{ foodLine: true, preorderLine: true }, { foodLine: true }])).toBe('mixed');
  });

  it('ghi chú trang món đặt trước: chỉ còn phạm vi giao, có hay không có giờ hiện tại', () => {
    expect(zoneDeliveryNotes(['food'], { now: noon, preorder: true })).toEqual(['Chỉ giao TP.HCM']);
    expect(zoneDeliveryNotes(['food'], { preorder: true })).toEqual(['Chỉ giao TP.HCM']);
    expect(zoneDeliveryNotes(['food'], { now: noon, preorder: false })[1]).toContain('giao ngày mai');
  });
});

describe('zoneScopeNote', () => {
  it('khu tắt (không có khu nào) thì không có dòng nào: không lộ tên khu đang tắt', () => {
    expect(zoneScopeNote([])).toBeNull();
  });

  it('nêu đúng khu bật, ranh giới TP.HCM cũ gồm TP. Thủ Đức, không kể quận nào khác', () => {
    expect(zoneScopeNote(['food'])).toBe('Thực phẩm Chợ Deli chỉ giao TP.HCM (địa giới cũ, gồm TP. Thủ Đức).');
    expect(zoneScopeNote(['food', 'flower'])).toBe('Thực phẩm Chợ Deli và Hoa tươi La Vie Est Belle chỉ giao TP.HCM (địa giới cũ, gồm TP. Thủ Đức).');
    expect(zoneScopeNote(['flower'])).not.toMatch(/Quận|Q\.\d|Huyện|Bình Dương/);
  });
});
