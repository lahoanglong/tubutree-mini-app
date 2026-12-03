import { isCalendarDateOrMinute } from '../../common/calendar-date';
import { buildAdminOrderWhere, vnDayRange } from './admin-order-filter';

const iso = (d: unknown) => (d as Date).toISOString();

describe('lọc đơn theo khung giờ (tubu-w127)', () => {
  it('ngày trơn giữ nguyên nghĩa cũ: [00:00 từ, 24:00 đến) giờ VN', () => {
    const r = vnDayRange('2026-12-12', '2026-12-12')!;
    expect(iso(r.gte)).toBe('2026-12-11T17:00:00.000Z');
    expect(iso(r.lt)).toBe('2026-12-12T17:00:00.000Z');
  });

  it('có giờ: từ đầu phút đến hết phút (20:00 → 22:00 lấy trọn phút 22:00)', () => {
    const r = vnDayRange('2026-12-12T20:00', '2026-12-12T22:00')!;
    expect(iso(r.gte)).toBe('2026-12-12T13:00:00.000Z');
    expect(iso(r.lt)).toBe('2026-12-12T15:01:00.000Z');
  });

  it('trộn ngày và giờ, thiếu một đầu thì để mở, qua nửa đêm đúng múi giờ', () => {
    expect(iso(vnDayRange('2026-12-12T00:00', undefined)!.gte)).toBe('2026-12-11T17:00:00.000Z');
    expect(vnDayRange('2026-12-12T00:00', undefined)!.lt).toBeUndefined();
    expect(iso(vnDayRange(undefined, '2026-12-12T23:59')!.lt)).toBe('2026-12-12T17:00:00.000Z');
    expect(vnDayRange(undefined, undefined)).toBeUndefined();
  });

  it('buildAdminOrderWhere áp khoảng có giờ lên createdAt', () => {
    const w = buildAdminOrderWhere({ from: '2026-12-12T20:00', to: '2026-12-12T21:30' });
    expect(JSON.stringify(w)).toContain('2026-12-12T13:00:00.000Z');
    expect(JSON.stringify(w)).toContain('2026-12-12T14:31:00.000Z');
  });

  it('kiểm đầu vào: nhận ngày hoặc ngày+giờ có thật, từ chối phần còn lại', () => {
    for (const ok of ['2026-12-12', '2026-12-12T00:00', '2026-12-12T23:59']) expect(isCalendarDateOrMinute(ok)).toBe(true);
    for (const bad of ['2026-12-12T24:00', '2026-12-12T20:60', '2026-12-12T9:00', '2026-02-31T10:00', '2026-12-12T20:00:00', '2026-12-12 20:00', '', 5, null]) {
      expect(isCalendarDateOrMinute(bad)).toBe(false);
    }
  });
});
