import { isNearVnMidnight, runExpiryBackfill } from './expiry-backfill';

describe('expiry backfill: quiet window around 00:00 VN', () => {
  // 00:00 VN = 17:00Z of the previous UTC day.
  it.each([
    ['2026-12-05T16:49:59.999Z', false], // 23:49:59.999 VN
    ['2026-12-05T16:50:00.000Z', true], // 23:50 VN
    ['2026-12-05T17:00:30.000Z', true], // 00:00:30 VN: the cron's own minute
    ['2026-12-05T17:09:59.999Z', true], // 00:09:59.999 VN
    ['2026-12-05T17:10:00.000Z', false], // 00:10 VN
    ['2026-12-05T03:00:00.000Z', false], // 10:00 VN
  ])('%s -> %s', (iso, expected) => {
    expect(isNearVnMidnight(new Date(iso))).toBe(expected);
  });

  it('--apply is refused inside the window before touching the database; dry-run is not', async () => {
    const prisma = { $transaction: jest.fn(async () => ({ applied: false, now: new Date(), tables: [] })) };
    const inWindow = new Date('2026-12-05T17:00:30.000Z');
    await expect(runExpiryBackfill(prisma as never, { apply: true, now: inWindow })).rejects.toThrow(/Refusing --apply/);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    await runExpiryBackfill(prisma as never, { now: inWindow });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
