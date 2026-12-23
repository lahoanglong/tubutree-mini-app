import { describe, expect, it } from 'vitest';
import {
  checkZoneDelivery,
  flowerDateHint,
  flowerExpressCountdown,
  flowerPromise,
  flowerSlotAvailable,
  foodCutoffCountdown,
  foodDeliveryFor,
  isDayOff,
  nextOpenDay,
  parseZoneDaysOff,
  pickFlowerSlotForDate,
  validateFlowerOrder,
  zoneDeliveryNotes,
} from '@tubutree/shared-types';
import { parcelHeadView } from './commerce/parcel-badges';
import { pdpQuickSpecs } from './commerce/pdp-quick-specs';

const vn = (s: string) => new Date(`${s}+07:00`);
const NEW_YEAR = { dates: ['2027-01-01'], weekdays: [] };
const SUNDAY = { dates: [], weekdays: [0] };

/** Luật trước khi có ngày nghỉ (origin/main 75b1653797), chép nguyên để so từng giờ. */
function before(now: Date, cutoff?: string | null) {
  const cut = /^([01]\d|2[0-3]):[0-5]\d$/.test(cutoff ?? '') ? (cutoff as string) : '21:00';
  const [h, m] = cut.split(':').map(Number) as [number, number];
  const t = new Date(now.getTime() + 7 * 3_600_000);
  const afterCutoff = t.getUTCHours() * 60 + t.getUTCMinutes() >= h * 60 + m;
  const day = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + (afterCutoff ? 2 : 1)));
  return { date: day.toISOString().slice(0, 10), cutoff: cut, afterCutoff };
}
const hours = Array.from({ length: 14 * 24 }, (_, i) => new Date(vn('2026-12-23T00:00:00').getTime() + i * 3_600_000));

describe('cấu hình ngày nghỉ rỗng: y hệt trước', () => {
  it('từng giờ trong 14 ngày, ba kiểu giờ chốt, bốn kiểu "rỗng"', () => {
    for (const now of hours)
      for (const cutoff of [undefined, '15:00', 'sai'])
        for (const off of [undefined, null, { dates: [], weekdays: [] }, parseZoneDaysOff({}).food]) {
          const old = before(now, cutoff);
          expect(foodDeliveryFor(now, cutoff, off)).toEqual(old);
          expect(foodCutoffCountdown(now, cutoff, off).text).toContain(
            `${old.afterCutoff ? 'giao ngày kia' : 'giao ngày mai'} (${old.date.slice(8)}/${old.date.slice(5, 7)})`,
          );
          expect(zoneDeliveryNotes(['food', 'flower'], { now, cutoff, daysOff: {} })).toEqual(zoneDeliveryNotes(['food', 'flower'], { now, cutoff }));
        }
  });
});

describe('nhảy qua ngày nghỉ', () => {
  it('đặt trước giờ chốt 31/12, nghỉ 01/01: giao 02/01; sau giờ chốt vốn giao 02/01 thì giữ nguyên', () => {
    expect(foodDeliveryFor(vn('2026-12-31T10:00:00'), '21:00', NEW_YEAR)).toEqual({ date: '2027-01-02', cutoff: '21:00', afterCutoff: false });
    expect(foodDeliveryFor(vn('2026-12-31T22:00:00'), '21:00', NEW_YEAR)).toEqual({ date: '2027-01-02', cutoff: '21:00', afterCutoff: true });
  });

  it('nghỉ Chủ nhật hằng tuần: đặt thứ Bảy trước giờ chốt và thứ Sáu sau giờ chốt đều giao thứ Hai', () => {
    expect(foodDeliveryFor(vn('2026-12-26T10:00:00'), null, SUNDAY).date).toBe('2026-12-28');
    expect(foodDeliveryFor(vn('2026-12-25T22:00:00'), null, SUNDAY).date).toBe('2026-12-28');
  });

  it('chuỗi nghỉ dài qua Tết, nối với hai Chủ nhật 07/02 và 14/02: ra ngày mở đầu tiên', () => {
    const tet = { dates: ['05', '06', '08', '09', '10', '11', '12', '13'].map((d) => `2027-02-${d}`), weekdays: [0] };
    expect(foodDeliveryFor(vn('2027-02-04T09:00:00'), null, tet).date).toBe('2027-02-15');
  });

  it('ngày giao không bao giờ rơi vào ngày nghỉ, từng giờ trong 14 ngày', () => {
    const off = { dates: ['2026-12-25', '2027-01-01', '2027-01-02'], weekdays: [0, 3] };
    for (const now of hours) {
      const d = foodDeliveryFor(now, null, off).date;
      expect(isDayOff(d, off)).toBe(false);
      expect(d >= before(now).date).toBe(true);
    }
  });

  it('ngày nào cũng nghỉ (cấu hình hỏng lọt tới đây): trả ngày gốc, không treo', () => {
    expect(nextOpenDay('2026-12-24', { dates: [], weekdays: [0, 1, 2, 3, 4, 5, 6] })).toBe('2026-12-24');
  });
});

describe('parseZoneDaysOff: cấu hình hỏng', () => {
  it('không phải object, thiếu khu, sai kiểu: không có ngày nghỉ', () => {
    for (const v of [null, undefined, '', 'x', 3, [], { food: 'x' }, { food: null }, { food: { dates: 'x', weekdays: 1 } }, { food: { dates: [], weekdays: [] } }])
      expect(parseZoneDaysOff(v)).toEqual({});
  });

  it('phần tử sai bị bỏ riêng, phần đúng vẫn áp; cả tuần nghỉ thì bỏ phần thứ', () => {
    expect(parseZoneDaysOff({ food: { dates: ['2027-01-01', '01/01/2027', '2027-02-30', 5, '2027-01-01'], weekdays: [0, 7, -1, '1', 0, 1.5] }, other: 1 })).toEqual({
      food: { dates: ['2027-01-01'], weekdays: [0] },
    });
    expect(parseZoneDaysOff({ flower: { dates: ['2027-01-01'], weekdays: [0, 1, 2, 3, 4, 5, 6] } })).toEqual({ flower: { dates: ['2027-01-01'], weekdays: [] } });
  });
});

describe('chữ khi ngày giao bị dời', () => {
  const food = { now: vn('2026-12-31T10:00:00'), daysOff: { food: NEW_YEAR } };
  const rau = { slug: 'cdl-rau', name: 'Rau', variations: [] };

  it('dải giờ chốt và lịch giao nói đúng ngày, không đếm ngược tới "ngày mai"', () => {
    expect(foodCutoffCountdown(food.now, null, NEW_YEAR).text).toBe('Ngày mai nghỉ giao · đơn đặt bây giờ giao ngày 02/01');
    expect(foodCutoffCountdown(vn('2026-12-30T22:00:00'), null, NEW_YEAR).text).toBe('Đã quá giờ chốt 21:00 · đơn đặt bây giờ giao ngày 02/01');
    expect(zoneDeliveryNotes(['food'], food)[1]).toBe('Thực phẩm: Ngày mai nghỉ giao · đơn đặt bây giờ giao ngày 02/01');
  });

  it('chưa biết giờ mà khu có ngày nghỉ: không hứa "mai giao"', () => {
    expect(zoneDeliveryNotes(['food'], { daysOff: { food: SUNDAY } })[1]).toBe('Thực phẩm: chốt đơn 21:00 mỗi ngày');
  });

  it('trang món, nhãn kiện, máy kiểm tra phường và đơn lưu cùng một ngày', () => {
    const saved = foodDeliveryFor(food.now, null, NEW_YEAR).date;
    const dm = `${saved.slice(8)}/${saved.slice(5, 7)}`;
    const head = parcelHeadView({ kind: 'MERCHANT', name: 'Chợ Deli' }, [{ foodLine: true }], { cartHasZone: true, ...food });
    expect(head.badges[0]!.text).toBe(`Giao ngày ${dm}`);
    const pdp = pdpQuickSpecs({ product: rau, originView: null, fulfillerKind: 'MERCHANT', ...food });
    expect(pdp.promise!.text).toBe(`Thực phẩm tươi · Giao ngày ${dm}`);
    expect(pdp.specs.find((s) => s.key === 'delivery')!.value).toBe(`Giao ngày ${dm} · TP.HCM`);
    expect(checkZoneDelivery({ provinceCode: '84_VN129', wardCode: '84_VN12911', now: food.now, daysOff: food.daysOff }).food!.date).toBe(saved);
  });

  it('sau giờ chốt mà ngày mai nghỉ: trang món không quay lại hứa "mai giao", cùng ngày với giỏ và đơn', () => {
    const sat = { now: vn('2026-12-26T21:01:00'), daysOff: { food: SUNDAY } };
    expect(foodDeliveryFor(sat.now, null, SUNDAY).date).toBe('2026-12-28');
    const pdp = pdpQuickSpecs({ product: rau, originView: null, fulfillerKind: 'MERCHANT', ...sat });
    expect(pdp.promise!.text).toBe('Thực phẩm tươi · Giao ngày 28/12');
    const head = parcelHeadView({ kind: 'MERCHANT', name: 'Chợ Deli' }, [{ foodLine: true }], { cartHasZone: true, ...sat });
    expect(head.badges[0]!.text).toBe('Giao ngày 28/12');
  });

  it('nhãn kiện khi chưa biết giờ: khu có ngày nghỉ thì không hứa "Mai giao", khu không có thì như cũ', () => {
    const badges = (daysOff?: object) => parcelHeadView({ kind: 'MERCHANT', name: 'Chợ Deli' }, [{ foodLine: true }], { cartHasZone: true, now: null, ...(daysOff ? { daysOff } : {}) }).badges.map((b) => b.text);
    expect(badges()).toEqual(['Mai giao · chốt 21:00', 'Chỉ TP.HCM']);
    expect(badges({ food: SUNDAY })).toEqual(['Chỉ TP.HCM']);
  });

  it('ngày thường của khu có ngày nghỉ: trang món vẫn nói "mai giao"', () => {
    const pdp = pdpQuickSpecs({ product: rau, originView: null, fulfillerKind: 'MERCHANT', now: vn('2026-12-29T10:00:00'), daysOff: { food: NEW_YEAR } });
    expect(pdp.promise!.text).toContain('mai giao');
  });
});

describe('Hoa: ngày nghỉ', () => {
  const now = vn('2026-12-31T09:00:00');
  const input = { recipientName: 'Lan', recipientPhone: '0901234567', deliverySlot: '12:00-14:00' };

  it('ngày khách chọn rơi vào ngày nghỉ: lỗi ở ô ngày, mọi khung bị khoá', () => {
    expect(validateFlowerOrder({ ...input, deliveryDate: '2027-01-01' }, now, NEW_YEAR)).toEqual({
      ok: false,
      errors: { deliveryDate: 'Ngày 01/01 nghỉ giao hoa. Bạn chọn ngày khác nhé.' },
    });
    expect(flowerSlotAvailable('2027-01-01', '12:00-14:00', now, NEW_YEAR)).toBe(false);
    expect(pickFlowerSlotForDate('2027-01-01', '12:00-14:00', now, NEW_YEAR)).toBe('');
    expect(validateFlowerOrder({ ...input, deliveryDate: '2027-01-02' }, now, NEW_YEAR).ok).toBe(true);
    expect(validateFlowerOrder({ ...input, deliveryDate: '2027-01-01' }, now).ok).toBe(true);
  });

  it('hôm nay nghỉ: không hứa hoả tốc ở đâu cả', () => {
    const today = { dates: ['2026-12-31'], weekdays: [] };
    expect(flowerExpressCountdown(now, today).open).toBe(false);
    expect(flowerPromise('short', now, today)).toBe('Chọn giờ giao');
    expect(zoneDeliveryNotes(['flower'], { now, daysOff: { flower: today } })[1]).toBe('Hoa tươi: hôm nay nghỉ giao, chọn ngày, giờ tặng');
    expect(checkZoneDelivery({ provinceCode: '84_VN129', wardCode: '84_VN12911', now, daysOff: { flower: today } }).flower).toMatchObject({ expressOpen: false, dayOff: true });
  });

  it('dòng nhắc dưới khung giờ: ngày nghỉ, hết khung, mai cũng nghỉ', () => {
    expect(flowerDateHint('2027-01-01', now, NEW_YEAR)).toBe('Ngày 01/01 nghỉ giao hoa. Bạn chọn ngày khác nhé.');
    expect(flowerDateHint('2026-12-31', now)).toBe(flowerExpressCountdown(now).text);
    expect(flowerDateHint('2026-12-31', vn('2026-12-31T19:00:00'))).toBe('Hôm nay đã hết khung hoả tốc. Bạn chọn ngày mai nhé.');
    expect(flowerDateHint('2026-12-31', vn('2026-12-31T19:00:00'), NEW_YEAR)).toBe('Hôm nay đã hết khung hoả tốc. Bạn chọn ngày khác nhé.');
    expect(flowerDateHint('2027-01-02', now, NEW_YEAR)).toBeNull();
  });
});
