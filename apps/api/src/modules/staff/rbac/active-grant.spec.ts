import { activeGrantWhere } from './active-grant';

describe('activeGrantWhere: grant còn hiệu lực', () => {
  it('chưa thu hồi VÀ (không hạn HOẶC hạn còn sau thời điểm xét)', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    expect(activeGrantWhere(now)).toEqual({ revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });
  });

  it('hạn đúng bằng thời điểm xét coi là đã hết (gt, không phải gte)', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const where = activeGrantWhere(now) as { OR: { expiresAt: unknown }[] };
    expect(where.OR[1]).toEqual({ expiresAt: { gt: now } });
  });

  it('không truyền giờ: lấy giờ hiện tại', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-02T03:00:00Z'));
    try {
      const where = activeGrantWhere() as { OR: { expiresAt: { gt?: Date } | null }[] };
      expect((where.OR[1]!.expiresAt as { gt: Date }).gt.toISOString()).toBe('2026-12-02T03:00:00.000Z');
    } finally {
      jest.useRealTimers();
    }
  });
});
