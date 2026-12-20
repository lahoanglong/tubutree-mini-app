import { describe, expect, it } from 'vitest';
import { flowerExpressCountdown, zoneDeliveryNotes } from '@tubutree/shared-types';
import { FLOWER_DELIVERY_SLOTS, flowerSlotAvailable, pickFlowerSlotForDate } from './flower-zone';

const TODAY = '2026-12-20';
const at = (hhmmss: string) => new Date(`${TODAY}T${hhmmss}+07:00`);

describe('flowerExpressCountdown (giờ Việt Nam, cùng luật với flowerSlotAvailable của máy chủ)', () => {
  it('07:00: khung sớm nhất 10:00, hạn đặt đúng 08:00 nên còn 1h00p', () => {
    const c = flowerExpressCountdown(at('07:00:00'));
    expect(c).toMatchObject({ open: true, slot: '10:00-12:00', slotStart: '10:00', minutesLeft: 60 });
    expect(c.text).toBe('Đặt trong 1h00p nữa để giao hoả tốc khung 10:00 hôm nay');
  });

  it('nửa đêm còn kịp khung 08:00; 06:30 không kịp 120 phút nên mời khung 10:00', () => {
    expect(flowerExpressCountdown(at('00:30:00')).text).toBe('Đặt trong 5h30p nữa để giao hoả tốc khung 08:00 hôm nay');
    expect(flowerExpressCountdown(at('06:30:00')).slot).toBe('10:00-12:00');
  });

  it('dưới một giờ thì nói "X phút"; còn vài giây vẫn nói 1 phút, không nói 0 phút; tới đúng hạn thì mời khung sau', () => {
    expect(flowerExpressCountdown(at('09:15:00')).text).toBe('Đặt trong 45 phút nữa để giao hoả tốc khung 12:00 hôm nay');
    expect(flowerExpressCountdown(at('09:59:59'))).toMatchObject({ open: true, slotStart: '12:00', minutesLeft: 1 });
    expect(flowerExpressCountdown(at('10:00:00')).slotStart).toBe('14:00');
  });

  it('trước 16:00 còn khung cuối 18:00; từ 16:00 hết khung hoả tốc hôm nay, không có chữ', () => {
    expect(flowerExpressCountdown(at('15:59:30'))).toMatchObject({ open: true, slotStart: '18:00', minutesLeft: 1 });
    for (const t of ['16:00:00', '19:00:00', '23:59:59']) expect(flowerExpressCountdown(at(t))).toEqual({ open: false, minutesLeft: 0, slot: null, slotStart: null, text: null });
  });

  it('khung được mời máy chủ vẫn còn nhận sau 1 phút nữa (biên cho khách bấm đặt), mỗi phút trong ngày', () => {
    for (let m = 0; m < 24 * 60; m += 1) {
      const now = new Date(Date.parse(`${TODAY}T00:00:30+07:00`) + m * 60_000);
      const later = new Date(now.getTime() + 60_000);
      const first = FLOWER_DELIVERY_SLOTS.find((s) => flowerSlotAvailable(TODAY, s, later)) ?? null;
      expect(flowerExpressCountdown(now).slot).toBe(m === 24 * 60 - 1 ? null : first);
    }
  });

  it('không phụ thuộc múi giờ máy: cùng một thời điểm UTC ra cùng kết quả', () => {
    expect(flowerExpressCountdown(new Date('2026-12-20T00:00:00Z')).slotStart).toBe('10:00'); // 07:00 giờ VN
  });
});

describe('zoneDeliveryNotes: dòng Hoa đếm ngược khi biết giờ', () => {
  it('còn khung: một dòng "Hoa tươi: Đặt trong … khung HH:MM hôm nay"', () => {
    const now = at('09:15:00');
    expect(zoneDeliveryNotes(['flower'], { now, vnMinutes: 555 })).toEqual(['Chỉ giao TP.HCM', 'Hoa tươi: Đặt trong 45 phút nữa để giao hoả tốc khung 12:00 hôm nay']);
  });
  it('hết khung: giữ câu mời chọn ngày, giờ tặng', () => {
    expect(zoneDeliveryNotes(['flower'], { now: at('17:00:00'), vnMinutes: 1020 })[1]).toBe('Hoa tươi: hôm nay đã hết khung hoả tốc, chọn ngày, giờ tặng');
  });
  it('chưa biết giờ (HTML máy chủ): vẫn không hứa hoả tốc', () => {
    expect(zoneDeliveryNotes(['flower']).join(' ')).not.toMatch(/hoả tốc|Đặt trong/i);
  });
});

describe('pickFlowerSlotForDate (chọn khung thông minh khi đổi ngày)', () => {
  it('chọn hôm nay mà chưa có khung hoặc khung đã qua: lấy khung hoả tốc sớm nhất', () => {
    const now = at('09:15:00');
    expect(pickFlowerSlotForDate(TODAY, '', now)).toBe('12:00-14:00');
    expect(pickFlowerSlotForDate(TODAY, '08:00-10:00', now)).toBe('12:00-14:00');
  });
  it('khung khách đã chọn còn giao được thì giữ nguyên', () => {
    expect(pickFlowerSlotForDate(TODAY, '16:00-18:00', at('09:15:00'))).toBe('16:00-18:00');
    expect(pickFlowerSlotForDate('2026-12-21', '08:00-10:00', at('09:15:00'))).toBe('08:00-10:00');
  });
  it('ngày khác hôm nay mà chưa chọn khung: không tự chọn (khách tự hẹn giờ tặng)', () => {
    expect(pickFlowerSlotForDate('2026-12-21', '', at('09:15:00'))).toBe('');
  });
  it('hôm nay hết khung: bỏ khung đã qua để khách chọn ngày khác', () => {
    expect(pickFlowerSlotForDate(TODAY, '18:00-20:00', at('17:00:00'))).toBe('');
  });
});
