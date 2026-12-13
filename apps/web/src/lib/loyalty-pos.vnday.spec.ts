import { describe, expect, it } from 'vitest';
import { vnDayKey } from './loyalty-pos';

describe('vnDayKey (khớp pos_point_credits.dayKey ở API)', () => {
  it('tính theo giờ Việt Nam: 17:00 UTC đã là ngày hôm sau', () => {
    expect(vnDayKey(new Date('2026-12-12T16:59:59Z'))).toBe('2026-12-12');
    expect(vnDayKey(new Date('2026-12-12T17:00:00Z'))).toBe('2026-12-13');
  });
  it('qua năm', () => {
    expect(vnDayKey(new Date('2026-12-31T17:30:00Z'))).toBe('2027-01-01');
  });
});
