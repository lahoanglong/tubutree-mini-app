import {
  endOfVnDay,
  formatVnDate,
  formatVnDateTime,
  startOfNextVnMonth,
  startOfVnDay,
  startOfVnMonth,
  vnDateKey,
  vnDateParts,
  vnDaysBetween,
} from './vn-time';

/**
 * W264: mốc 0h giờ VN quanh sale 12.12. 00:00 VN = 17:00 UTC.
 *   11→12/12 = 2026-12-11T17:00:00Z, 12→13/12 = 2026-12-12T17:00:00Z.
 * Mọi hàm tính bằng số học UTC nên kết quả không đổi theo TZ của process (chạy lại spec với TZ=UTC / Asia/Ho_Chi_Minh / America/Los_Angeles).
 */
const MS_BEFORE_1212 = new Date('2026-12-11T16:59:59.999Z');
const OPEN_1212 = new Date('2026-12-11T17:00:00.000Z');
const LAST_MS_1212 = new Date('2026-12-12T16:59:59.999Z');
const OPEN_1312 = new Date('2026-12-12T17:00:00.000Z');

describe('W264 vn-time quanh 0h VN 12/12 và 13/12', () => {
  it('vnDateParts/vnDateKey: 16:59:59.999Z còn là 11/12, 17:00:00Z đã là 12/12', () => {
    expect(vnDateParts(MS_BEFORE_1212)).toEqual({ year: 2026, month: 12, day: 11 });
    expect(vnDateKey(MS_BEFORE_1212)).toBe('2026-12-11');
    expect(vnDateParts(OPEN_1212)).toEqual({ year: 2026, month: 12, day: 12 });
    expect(vnDateKey(OPEN_1212)).toBe('2026-12-12');
    expect(vnDateKey(LAST_MS_1212)).toBe('2026-12-12');
    expect(vnDateKey(OPEN_1312)).toBe('2026-12-13');
  });

  it('startOfVnDay: ngày 12/12 VN bắt đầu đúng 2026-12-11T17:00:00.000Z, mọi thời điểm trong ngày cho cùng một mốc', () => {
    expect(startOfVnDay(OPEN_1212).toISOString()).toBe('2026-12-11T17:00:00.000Z');
    expect(startOfVnDay(new Date('2026-12-12T05:00:00.000Z')).toISOString()).toBe('2026-12-11T17:00:00.000Z');
    expect(startOfVnDay(LAST_MS_1212).toISOString()).toBe('2026-12-11T17:00:00.000Z');
    expect(startOfVnDay(MS_BEFORE_1212).toISOString()).toBe('2026-12-10T17:00:00.000Z');
    expect(startOfVnDay(OPEN_1312).toISOString()).toBe('2026-12-12T17:00:00.000Z');
  });

  it('endOfVnDay: hết ngày 12/12 VN = 2026-12-12T16:59:59.999Z; +1 ms đã sang 13/12', () => {
    expect(endOfVnDay(OPEN_1212).toISOString()).toBe('2026-12-12T16:59:59.999Z');
    expect(endOfVnDay(LAST_MS_1212).toISOString()).toBe('2026-12-12T16:59:59.999Z');
    expect(endOfVnDay(OPEN_1312).toISOString()).toBe('2026-12-13T16:59:59.999Z');
    expect(formatVnDate(endOfVnDay(OPEN_1212))).toBe('12/12/2026');
    expect(formatVnDate(new Date(endOfVnDay(OPEN_1212).getTime() + 1))).toBe('13/12/2026');
  });

  it('formatVnDate/formatVnDateTime: ngày in cho khách theo giờ VN, đủ hai chữ số', () => {
    expect(formatVnDate(MS_BEFORE_1212)).toBe('11/12/2026');
    expect(formatVnDate(OPEN_1212)).toBe('12/12/2026');
    expect(formatVnDate(LAST_MS_1212)).toBe('12/12/2026');
    expect(formatVnDate(OPEN_1312)).toBe('13/12/2026');
    expect(formatVnDateTime(OPEN_1212)).toBe('00:00 12/12/2026');
    expect(formatVnDateTime(LAST_MS_1212)).toBe('23:59 12/12/2026');
  });

  it('vnDaysBetween: đếm ngày LỊCH VN, không đếm theo 24 giờ: 23:59:59.999 VN 11/12 → 00:00 VN 12/12 là 1 ngày', () => {
    expect(vnDaysBetween(MS_BEFORE_1212, OPEN_1212)).toBe(1);
    expect(vnDaysBetween(OPEN_1212, LAST_MS_1212)).toBe(0);
    expect(vnDaysBetween(OPEN_1212, OPEN_1312)).toBe(1);
    expect(vnDaysBetween(new Date('2026-12-10T02:30:00.000Z'), LAST_MS_1212)).toBe(2);
  });

  it('mốc tháng: 00:00 VN 1/12 = 2026-11-30T17:00:00Z, 00:00 VN 1/1/2027 = 2026-12-31T17:00:00Z', () => {
    expect(startOfVnMonth(new Date('2026-11-30T16:59:59.999Z')).toISOString()).toBe('2026-10-31T17:00:00.000Z');
    expect(startOfVnMonth(new Date('2026-11-30T17:00:00.000Z')).toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(startOfNextVnMonth(OPEN_1212).toISOString()).toBe('2026-12-31T17:00:00.000Z');
    expect(startOfNextVnMonth(new Date('2026-12-31T16:59:59.999Z')).toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });

  it('đồng hồ giả: dùng được với hàm mặc định `new Date()` đúng tại mốc', () => {
    jest.useFakeTimers().setSystemTime(OPEN_1212);
    try {
      expect(vnDateKey()).toBe('2026-12-12');
      expect(startOfVnDay().toISOString()).toBe('2026-12-11T17:00:00.000Z');
      jest.setSystemTime(MS_BEFORE_1212);
      expect(vnDateKey()).toBe('2026-12-11');
    } finally {
      jest.useRealTimers();
    }
  });
});
