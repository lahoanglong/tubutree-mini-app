import { endOfVnDayAfterDays, endOfVnDayAfterMonths, formatVnDate, formatVnDateTime, startOfVnDay, startOfNextVnMonth, startOfVnMonth, startOfVnWeek, startOfNextVnWeek, vnDateParts, vnMonthKey } from './vn-time';

// Jest chạy với TZ=UTC (test/jest-global-utc.js) nên các phép tính dưới đây chỉ đúng nếu helper
// thật sự tính theo lịch VN chứ không theo giờ local.
describe('vn-time (lịch giờ VN, độc lập TZ host)', () => {
  it('host đang chạy UTC (điều kiện của test)', () => {
    expect(new Date('2026-03-09T18:30:00Z').getDate()).toBe(9);
  });

  it('startOfVnDay: 01:30 ngày 10/3 giờ VN → 00:00 ngày 10/3 VN', () => {
    expect(startOfVnDay(new Date('2026-03-09T18:30:00Z')).toISOString()).toBe('2026-03-09T17:00:00.000Z');
    expect(startOfVnDay(new Date('2026-03-09T16:59:00Z')).toISOString()).toBe('2026-03-08T17:00:00.000Z');
  });

  it('startOfVnMonth, vnMonthKey, vnDateParts qua ranh giới tháng theo giờ VN', () => {
    const d = new Date('2026-09-30T20:00:00Z'); // 03:00 ngày 1/10 giờ VN
    expect(startOfVnMonth(d).toISOString()).toBe('2026-09-30T17:00:00.000Z');
    expect(vnMonthKey(d)).toBe('2026-10');
    expect(vnDateParts(d)).toEqual({ year: 2026, month: 10, day: 1 });
  });

  it('startOfNextVnMonth: đầu tháng VN kế tiếp, qua ranh giới tháng và năm', () => {
    expect(startOfNextVnMonth(new Date('2026-10-15T00:00:00Z')).toISOString()).toBe('2026-10-31T17:00:00.000Z');
    expect(startOfNextVnMonth(new Date('2026-09-30T20:00:00Z')).toISOString()).toBe('2026-10-31T17:00:00.000Z'); // 03:00 1/10 VN
    expect(startOfNextVnMonth(new Date('2026-09-30T16:59:00Z')).toISOString()).toBe('2026-09-30T17:00:00.000Z'); // 23:59 30/9 VN
    expect(startOfNextVnMonth(new Date('2026-12-31T16:59:00Z')).toISOString()).toBe('2026-12-31T17:00:00.000Z');
    expect(startOfNextVnMonth(new Date('2026-12-31T17:00:00Z')).toISOString()).toBe('2027-01-31T17:00:00.000Z'); // 00:00 1/1/2027 VN
    expect(startOfNextVnMonth(new Date('2026-12-10T00:00:00Z')).toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });

  it('startOfVnWeek / startOfNextVnWeek: thứ Hai 00:00 VN, Chủ nhật 23:59 vẫn thuộc tuần cũ', () => {
    expect(startOfVnWeek(new Date('2026-10-25T16:59:59Z')).toISOString()).toBe('2026-10-18T17:00:00.000Z'); // CN 23:59:59 VN
    expect(startOfVnWeek(new Date('2026-10-25T17:00:00Z')).toISOString()).toBe('2026-10-25T17:00:00.000Z'); // T2 00:00 VN
    expect(startOfVnWeek(new Date('2026-10-28T05:00:00Z')).toISOString()).toBe('2026-10-25T17:00:00.000Z'); // T4
    expect(startOfNextVnWeek(new Date('2026-10-25T16:59:59Z')).toISOString()).toBe('2026-10-25T17:00:00.000Z');
    expect(startOfVnWeek(new Date('2026-12-31T20:00:00Z')).toISOString()).toBe('2026-12-27T17:00:00.000Z'); // qua năm
  });

  it('formatVnDate: hạn 00:00 ngày 10/10 VN hiển thị 10/10/2026, không lùi về 9/10', () => {
    expect(formatVnDate(new Date('2026-10-09T17:00:00Z'))).toBe('10/10/2026');
  });

  it('formatVnDate: ngày/tháng một chữ số vẫn đủ hai chữ số (01/12/2026), cùng dạng formatVnDateTime', () => {
    expect(formatVnDate(new Date('2026-11-30T17:00:00Z'))).toBe('01/12/2026');
    expect(formatVnDate(new Date('2026-01-04T16:59:59Z'))).toBe('04/01/2026');
  });

  it('formatVnDateTime: hạn thanh toán "HH:mm dd/MM/yyyy" theo giờ VN', () => {
    expect(formatVnDateTime(new Date('2026-10-13T17:05:00Z'))).toBe('00:05 14/10/2026');
    expect(formatVnDateTime(new Date('2026-01-02T03:04:00Z'))).toBe('10:04 02/01/2026');
  });

  describe('hạn "hết ngày VN": dùng được tới 23:59:59 của ngày ghi trong tin', () => {
    it('endOfVnDayAfterDays: cấp 10:00 VN ngày 05/12 + 30 ngày → hết 23:59:59.999 VN ngày 04/01', () => {
      const end = endOfVnDayAfterDays(new Date('2026-12-05T03:00:00Z'), 30);
      expect(end.toISOString()).toBe('2027-01-04T16:59:59.999Z');
      expect(formatVnDate(end)).toBe('04/01/2027');
    });

    it('endOfVnDayAfterDays: biên 23:59:59 VN còn hạn, 00:00:00 VN ngày sau hết hạn', () => {
      const end = endOfVnDayAfterDays(new Date('2026-12-05T03:00:00Z'), 30);
      expect(new Date('2027-01-04T16:59:59.000Z').getTime()).toBeLessThanOrEqual(end.getTime());
      expect(new Date('2027-01-04T17:00:00.000Z').getTime()).toBeGreaterThan(end.getTime());
    });

    it('endOfVnDayAfterDays: cấp lúc 00:30 VN (17:30Z hôm trước) tính theo ngày VN, không theo ngày UTC', () => {
      const end = endOfVnDayAfterDays(new Date('2026-12-04T17:30:00Z'), 30);
      expect(formatVnDate(end)).toBe('04/01/2027');
    });

    it('endOfVnDayAfterMonths: cấp 10:00 VN 11/10/2026 + 12 tháng → hết ngày 11/10/2027 VN', () => {
      const end = endOfVnDayAfterMonths(new Date('2026-10-11T03:00:00Z'), 12);
      expect(end.toISOString()).toBe('2027-10-11T16:59:59.999Z');
      expect(formatVnDate(end)).toBe('11/10/2027');
    });

    it('endOfVnDayAfterMonths: cuối tháng tràn theo setMonth như công thức cũ (31/08 + 6 tháng → 03/03; 31/01 + 1 tháng → 03/03)', () => {
      expect(formatVnDate(endOfVnDayAfterMonths(new Date('2026-08-31T03:00:00Z'), 6))).toBe('03/03/2027');
      expect(formatVnDate(endOfVnDayAfterMonths(new Date('2027-01-31T03:00:00Z'), 1))).toBe('03/03/2027');
      expect(endOfVnDayAfterMonths(new Date('2026-08-31T03:00:00Z'), 6).toISOString()).toBe('2027-03-03T16:59:59.999Z');
    });

    it('endOfVnDayAfterMonths: 29/02/2028 + 12 tháng → 01/03/2029; + 48 tháng → 29/02/2032 (năm nhuận giữ ngày); 00:30 VN 29/02 tính theo ngày VN, không theo ngày UTC', () => {
      expect(formatVnDate(endOfVnDayAfterMonths(new Date('2028-02-29T03:00:00Z'), 12))).toBe('01/03/2029');
      expect(formatVnDate(endOfVnDayAfterMonths(new Date('2028-02-29T03:00:00Z'), 48))).toBe('29/02/2032');
      // 17:30Z ngày 28/02 = 00:30 VN ngày 29/02.
      expect(formatVnDate(endOfVnDayAfterMonths(new Date('2028-02-28T17:30:00Z'), 12))).toBe('01/03/2029');
      expect(endOfVnDayAfterMonths(new Date('2028-02-28T17:30:00Z'), 48).toISOString()).toBe('2032-02-29T16:59:59.999Z');
    });

    it('endOfVnDayAfterMonths: 23:59 VN và 00:01 VN cùng ngày VN cho cùng hạn; sang ngày VN kế thì lệch 1 ngày', () => {
      const a = endOfVnDayAfterMonths(new Date('2026-10-11T16:59:00Z'), 6); // 23:59 VN 11/10
      const b = endOfVnDayAfterMonths(new Date('2026-10-10T17:01:00Z'), 6); // 00:01 VN 11/10
      const c = endOfVnDayAfterMonths(new Date('2026-10-11T17:01:00Z'), 6); // 00:01 VN 12/10
      expect(a.getTime()).toBe(b.getTime());
      expect(formatVnDate(a)).toBe('11/04/2027');
      expect(formatVnDate(c)).toBe('12/04/2027');
    });
  });
});
