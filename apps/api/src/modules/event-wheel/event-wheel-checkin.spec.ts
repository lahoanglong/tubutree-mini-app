import { EventWheelService } from './event-wheel.service';

type Row = Record<string, unknown>;

/** Điểm danh là việc mỗi ngày: xong phần hôm nay thì `done` để màn ẩn dòng, sang ngày lại hiện. */
function world(dayKeys: string[], granted: number) {
  const slug = 'tet';
  const event = {
    id: 'e1', slug, title: 'Tết', themeKey: 'tet', bannerImage: null, isActive: true, startsAt: new Date('2026-12-20T00:00:00Z'), endsAt: new Date('2027-02-20T00:00:00Z'),
    freeshipThresholdVnd: 199_000, giftClaimExpireDays: 7, maxPhysicalGiftsPerUser: 1, configJson: {}, prizes: [],
    missions: [{ code: 'DAILY_CHECKIN', title: 'Điểm danh mỗi ngày', url: null, targetCount: 1, ticketsReward: 1, maxCompletions: 43, sortOrder: 1, isActive: true }],
  };
  const ledger: Row[] = Array.from({ length: granted }, () => ({ reason: 'M:DAILY_CHECKIN', delta: 1, createdAt: new Date() }));
  const db = {
    user: { findUnique: async () => ({ phone: null, zaloId: 'z-1' }) },
    seasonalEvent: { findUnique: async () => event },
    seasonalEventSpin: { findMany: async () => [], aggregate: async () => ({ _sum: { pointsAmount: 0 } }) },
    seasonalEventGiftClaim: { findMany: async () => [] },
    seasonalEventTicketLedger: { findMany: async () => ledger },
    loyaltyCheckIn: { count: async ({ where }: { where: { dayKey?: string } }) => dayKeys.filter((d) => !where.dayKey || d === where.dayKey).length },
  };
  const config = { get: async (k: string, d: unknown) => (k === 'event_wheel.enabled' ? true : d) };
  const svc = new EventWheelService(db as never, config as never, {} as never, { get: () => 'secret' } as never, {} as never);
  return async () => (await svc.view(slug, 'u1')).me!.groups.flatMap((g) => g.items)[0]!.kind;
}

describe('Nhiệm vụ điểm danh trên trang quay', () => {
  // 0 giờ 30 ngày 29/12 giờ Việt Nam, còn là 28/12 theo UTC.
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-28T17:30:00Z') }));
  afterEach(() => jest.useRealTimers());

  it.each<[string, string[], number, string]>([
    ['đã điểm danh hôm nay và đã nhận lượt', ['2026-12-29'], 1, 'done'],
    ['đã điểm danh hôm nay, chưa nhận lượt', ['2026-12-29'], 0, 'claim'],
    ['mới điểm danh hôm qua, đã nhận: hôm nay hiện lại', ['2026-12-28'], 1, 'go'],
    ['chưa điểm danh lần nào', [], 0, 'go'],
  ])('%s', async (_n, days, granted, kind) => {
    expect(await world(days, granted)()).toBe(kind);
  });
});
