import { describe, expect, it } from 'vitest';
import { SHOP_COPY } from './shop-copy';
import { foodZonePageOf, b2bPackGrams, FOOD_PARTNER_BADGE, fulfillmentPartnerOfSkus, imageHygiene, isChodeliMuaHoSku, isChodeliProduct, isChodeliSku, retailPacks, stripB2bWords } from './food-zone';

describe('đối tác giao', () => {
  it('nhãn đúng chữ PO chốt', () => expect(FOOD_PARTNER_BADGE).toBe('Giao bởi Chợ Deli'));
  it('nhận SKU CDL-', () => {
    expect(isChodeliSku('CDL-CA-CHUA')).toBe(true);
    for (const s of ['CDL-', 'ABC-1', '', null, undefined]) expect(isChodeliSku(s)).toBe(false);
  });
  it('nhãn chỉ đi với sản phẩm Chợ Deli: thương hiệu Chodeli hoặc SKU CDL-', () => {
    expect(isChodeliProduct({ brand: 'Chodeli' })).toBe(true);
    expect(isChodeliProduct({ brand: ' chodeli ' })).toBe(true);
    expect(isChodeliProduct({ brand: 'Tubu', sku: 'CDL-CA-CHUA' })).toBe(true);
    expect(isChodeliProduct({ brand: 'Mật ong Linh', sku: 'ML-01' })).toBe(false);
    expect(isChodeliProduct({ brand: null, sku: null })).toBe(false);
    expect(isChodeliProduct({})).toBe(false);
  });
  it('đơn toàn Chợ Deli → CHODELI, lẫn → MIXED, không có → null', () => {
    expect(fulfillmentPartnerOfSkus(['CDL-1', 'CDL-2'])).toBe('CHODELI');
    expect(fulfillmentPartnerOfSkus(['CDL-1', 'TUBU-9'])).toBe('MIXED');
    expect(fulfillmentPartnerOfSkus(['TUBU-9'])).toBeNull();
    expect(fulfillmentPartnerOfSkus([])).toBeNull();
    expect(fulfillmentPartnerOfSkus(['CDL-1', null])).toBe('MIXED');
  });
});

describe('gói sỉ sang gói lẻ', () => {
  it('đọc khối lượng gói sỉ', () => {
    expect(b2bPackGrams('Cà chua thùng 10kg')).toBe(10000);
    expect(b2bPackGrams('Hành lá 2,5 kg')).toBe(2500);
    expect(b2bPackGrams('Tỏi 800g')).toBe(800);
    expect(b2bPackGrams('Rau muống')).toBeNull();
  });
  it('thùng 10kg giá 150.000đ → gói 500g và 1kg, +25%, làm tròn lên 500đ', () => {
    // 150.000 / 10.000g = 15đ/g → 500g = 7.500 ×1,25 = 9.375 → 9.500; 1kg = 15.000 ×1,25 = 18.750 → 19.000
    expect(retailPacks('Cà chua thùng 10kg', 150_000, 'thùng')).toEqual([
      { grams: 500, label: '500g', price: 9_500 },
      { grams: 1000, label: '1kg', price: 19_000 },
    ]);
  });
  it('gói lẻ to hơn gói sỉ bị bỏ; không đọc được khối lượng hoặc giá sai → rỗng', () => {
    expect(retailPacks('Gừng 800g', 40_000, 'túi').map((p) => p.label)).toEqual(['500g']);
    expect(retailPacks('Rau muống', 40_000, 'thùng')).toEqual([]);
    expect(retailPacks('Cà chua 10kg', 0, 'thùng')).toEqual([]);
    expect(retailPacks('Cà chua 10kg', 12_500.5, 'thùng')).toEqual([]);
  });
  it('làm tròn bằng số nguyên: 161.000đ cho 2,5kg ra gói 1kg 80.500đ, không bị trôi lên 81.000đ', () => {
    expect(retailPacks('Hành lá 2,5kg', 161_000, 'túi').map((p) => p.price)).toEqual([40_500, 80_500]);
    expect(retailPacks('Hành lá 2,5kg', 322_000, 'túi').map((p) => p.price)).toEqual([80_500, 161_000]);
    expect(retailPacks('Hành lá 2,5kg', 161_000, 'túi', { packsG: [1000], markupPct: 0.25, roundTo: 2_500, minPackVnd: 1001 }).map((p) => p.price)).toEqual([80_000 + 2_500]);
  });
  it('chỉ đổi khi đơn vị bán là thùng/bao/túi: đơn vị kg (giá theo ký) hoặc thiếu đơn vị thì không đoán', () => {
    expect(retailPacks('Cà chua thùng 10kg', 150_000, 'kg')).toEqual([]);
    expect(retailPacks('Cà chua thùng 10kg', 150_000, '')).toEqual([]);
    expect(retailPacks('Cà chua thùng 10kg', 150_000, null)).toEqual([]);
    expect(retailPacks('Cà chua thùng 10kg', 150_000, 'Thùng').length).toBe(2);
  });
  it('tên có hai khối lượng hoặc số lượng nhân (x N, N túi) bị từ chối', () => {
    expect(retailPacks('Hành tím 1kg - thùng 20kg', 300_000, 'thùng')).toEqual([]);
    expect(retailPacks('Thịt bò 2kg x 5 túi', 900_000, 'thùng')).toEqual([]);
    expect(retailPacks('Thịt bò 5 túi 2kg', 900_000, 'thùng')).toEqual([]);
    expect(b2bPackGrams('Hành tím 1kg - thùng 20kg')).toBeNull();
  });
  it('"2 gói", "3 gốc" không bị đọc thành gam (biên chữ Unicode, không phải \\b)', () => {
    expect(b2bPackGrams('Rau thơm 2 gói')).toBeNull();
    expect(b2bPackGrams('Sả 3 gốc')).toBeNull();
    expect(b2bPackGrams('Tỏi 800g')).toBe(800);
    expect(b2bPackGrams('Tỏi 800 g.')).toBe(800);
  });
  it('gói rẻ hơn mức tối thiểu bị bỏ', () => {
    expect(retailPacks('Muối 10kg', 5_000, 'bao', { packsG: [500], markupPct: 0, roundTo: 1, minPackVnd: 1001 })).toEqual([]);
  });
  it('bỏ chữ sỉ khỏi tên', () => {
    expect(stripB2bWords('Cà chua thùng 10kg')).toBe('Cà chua');
    expect(stripB2bWords('Hành lá (bao 5kg)')).toBe('Hành lá');
    expect(stripB2bWords('Bao tử cá sim 2kg')).toBe('Bao tử cá sim');
  });
});

describe('vệ sinh ảnh', () => {
  it('thiếu ảnh', () => expect(imageHygiene([{ url: '' }, { url: null }])).toEqual({ ok: false, usable: [], issues: [{ url: null, issue: 'MISSING' }] }));
  it('http và ảnh thấp nét bị gắn lỗi, ảnh tốt vẫn dùng được nhưng ok=false khi còn lỗi', () => {
    const r = imageHygiene([{ url: 'http://x.vn/a.jpg' }, { url: 'https://cdn.x.vn/b.jpg', width: 300, height: 900 }, { url: 'https://cdn.x.vn/c.jpg', width: 1200, height: 1200 }]);
    expect(r.usable).toEqual(['https://cdn.x.vn/c.jpg']);
    expect(r.issues.map((i) => i.issue)).toEqual(['NOT_HTTPS', 'LOW_RES']);
    expect(r.ok).toBe(false);
  });
  it('đủ nét + ở R2 → ok; ngoài R2 → NOT_R2', () => {
    const good = { url: 'https://img.tubutree.com/a.jpg', width: 1000, height: 1000 };
    expect(imageHygiene([good], { r2Hosts: ['tubutree.com'] }).ok).toBe(true);
    const r = imageHygiene([{ url: 'https://chodeli.vn/a.jpg', width: 1000, height: 1000 }], { r2Hosts: ['tubutree.com'] });
    expect(r.ok).toBe(false);
    expect(r.issues).toEqual([{ url: 'https://chodeli.vn/a.jpg', issue: 'NOT_R2' }]);
  });
});

describe('chữ đầu khu thực phẩm', () => {
  it('trung tính: không hứa gói lẻ, độ tươi, hạn dùng hay khối lượng khi gói lẻ chưa nối vào sản phẩm thật', () => {
    const keys = ['zone.freshTitle', 'zone.freshSub', 'zone.freshChip1', 'zone.freshChip2'] as const;
    for (const k of keys) expect(SHOP_COPY[k], k).not.toMatch(/gói lẻ|tươi|sạch|hạn dùng|\d\s?(?:g|kg)\b/iu);
  });
});

describe('foodZonePageOf', () => {
  const ON = { foodZone: { partner: 'CHODELI', badge: 'Giao bởi Chợ Deli' }, zoneCards: [{ key: 'gifts', slug: 'qua' }, { key: 'food', slug: 'an-ngon' }], zoneCutoff: '10:00' };
  it('đủ foodZone + thẻ food: trả slug, nhãn, giờ chốt', () => expect(foodZonePageOf(ON)).toEqual({ slug: 'an-ngon', badge: 'Giao bởi Chợ Deli', cutoff: '10:00' }));
  it('thiếu foodZone (cờ tắt), thiếu thẻ food, hoặc sai dạng: null', () => {
    expect(foodZonePageOf({ ...ON, foodZone: undefined })).toBeNull();
    expect(foodZonePageOf({ ...ON, foodZone: { partner: 'KHAC', badge: 'x' } })).toBeNull();
    expect(foodZonePageOf({ ...ON, zoneCards: [{ key: 'gifts', slug: 'qua' }] })).toBeNull();
    expect(foodZonePageOf({ ...ON, zoneCards: [{ key: 'food', slug: '' }] })).toBeNull();
    for (const v of [null, undefined, 'x', 3, []]) expect(foodZonePageOf(v)).toBeNull();
  });
  it('giờ chốt sai dạng thì bỏ; nhãn rỗng thì dùng nhãn chuẩn', () => {
    expect(foodZonePageOf({ ...ON, zoneCutoff: '25:00' })?.cutoff).toBeNull();
    expect(foodZonePageOf({ ...ON, foodZone: { partner: 'CHODELI', badge: ' ' } })?.badge).toBe('Giao bởi Chợ Deli');
  });
});

describe('isChodeliMuaHoSku', () => {
  it('SKU CDL-MH… là Mua hộ, hàng tươi CDL-… và SKU lạ thì không', () => {
    expect(isChodeliMuaHoSku('CDL-MH001')).toBe(true);
    expect(isChodeliMuaHoSku('CDL-mh-so-02')).toBe(true);
    for (const s of ['CDL-CA-CHUA', 'CDL-', 'MH001', '', null, undefined]) expect(isChodeliMuaHoSku(s)).toBe(false);
  });
});
