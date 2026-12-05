import { pointsExpiryFrom } from './points-expiry-date';

/**
 * W264 + W487: hạn điểm = HẾT NGÀY (23:59:59.999 VN) của ngày lúc cộng + N THÁNG LỊCH VN. Máy PROD và test chạy TZ=UTC, nên cộng tháng bằng getMonth()/setMonth() của Date tính theo
 * lịch UTC: điểm cộng trong khung 00:00–07:00 VN (17:00–24:00Z hôm trước) mang "ngày UTC" của hôm trước, và khi ngày đó là 29–31 mà tháng đích
 * ngắn hơn thì JS tràn sang tháng sau, lệch hạn vài ngày so với lịch khách thấy.
 */
describe('W264 pointsExpiryFrom: cộng tháng theo lịch VN, không theo giờ máy', () => {
  it('00:30 VN ngày 01/09/2026 + 6 tháng → hết ngày 01/03/2027 VN (không tràn sang 04/03)', () => {
    const from = new Date('2026-08-31T17:30:00.000Z');
    expect(pointsExpiryFrom(from, 6).toISOString()).toBe('2027-03-01T16:59:59.999Z');
  });

  it('00:30 VN ngày 01/12/2026 + 6 tháng → hết ngày 01/06/2027 VN (không lùi về 31/05)', () => {
    const from = new Date('2026-11-30T17:30:00.000Z');
    expect(pointsExpiryFrom(from, 6).toISOString()).toBe('2027-06-01T16:59:59.999Z');
  });

  it('00:30 VN ngày 12/12/2026 + 12 tháng → hết ngày 12/12/2027 VN (23:59:59.999, không giữ giờ trong ngày)', () => {
    expect(pointsExpiryFrom(new Date('2026-12-11T17:30:00.000Z'), 12).toISOString()).toBe('2027-12-12T16:59:59.999Z');
  });

  it('ngày 31 VN + 1 tháng: tháng đích ngắn hơn thì tràn như lịch JS (31/01 → 03/03 năm không nhuận), tính theo ngày VN', () => {
    // 10:00 VN 31/01/2027 + 1 tháng: 31/02 không có → hết ngày 03/03/2027 VN.
    expect(pointsExpiryFrom(new Date('2027-01-31T03:00:00.000Z'), 1).toISOString()).toBe('2027-03-03T16:59:59.999Z');
  });

  it('cấu hình hỏng (0, âm, NaN) rơi về 12 tháng', () => {
    const from = new Date('2026-12-11T17:30:00.000Z');
    for (const bad of [0, -3, Number.NaN, 'abc', undefined]) {
      expect(pointsExpiryFrom(from, bad).toISOString()).toBe('2027-12-12T16:59:59.999Z');
    }
  });
});
