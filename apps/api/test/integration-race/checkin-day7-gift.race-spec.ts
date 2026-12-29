import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { GameEconomyService } from '../../src/modules/game/game-economy.service';
import type { SeasonPassService } from '../../src/modules/game/season-pass.service';
import { DailyCheckInService } from '../../src/modules/daily-check-in/daily-check-in.service';
import { CHECKIN_DAY7_GIFT, CHECKIN_DAY7_REASON } from '../../src/modules/event-wheel/checkin-day7';
import { EVENT_WHEEL_ENABLED_KEY } from '../../src/modules/event-wheel/event-wheel.rules';
import { createRealUser, createUser, pinVnNoon, randCode, setConfig, warmPool } from './helpers';

/**
 * Quà Ngày 7 trên Postgres thật: ô Ngày 7 cộng thêm 200 Điểm Xanh và 1 lượt Vòng quay cho mỗi sự kiện đang mở.
 * Bấm đúp song song chỉ ghi một dòng lượt; sự kiện đã đóng hay còn nháp không nhận lượt; khách vãng lai không nhận gì.
 */
describe('Điểm danh Ngày 7: 200 Điểm Xanh + 1 lượt quay (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: DailyCheckInService;
  let loyalty: LoyaltyService;
  let hadFlag: boolean;
  const TABLE = [1000, 1000, 1000, 1000, 1000, 1000, 2000];
  const DAY = 864e5;
  const eventIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [SystemConfigService, AnalyticsEventsService, LoyaltyService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    const config = moduleRef.get(SystemConfigService);
    loyalty = moduleRef.get(LoyaltyService);
    const seasonPass = { addXp: async () => undefined } as unknown as SeasonPassService;
    const economy = new GameEconomyService(prisma, config, seasonPass, moduleRef.get(AnalyticsEventsService));
    svc = new DailyCheckInService(prisma, config, loyalty, economy);

    hadFlag = (await prisma.systemConfig.findUnique({ where: { key: EVENT_WHEEL_ENABLED_KEY } })) !== null;
    // Config PHẢI có trước lần get() đầu (SystemConfigService cache 60s).
    await setConfig(prisma, 'loyalty.checkin_points', TABLE);
    await setConfig(prisma, EVENT_WHEEL_ENABLED_KEY, true);
    await setConfig(prisma, 'game.tank_capacity', 1000);

    const now = Date.now();
    const mk = (isActive: boolean, startsAt: number, endsAt: number) =>
      prisma.seasonalEvent.create({
        data: { slug: `d7-${randCode(8).toLowerCase()}`, title: 'Ngày 7 IT', isActive, startsAt: new Date(startsAt), endsAt: new Date(endsAt) },
      });
    const open = await mk(true, now - DAY, now + 7 * DAY);
    const ended = await mk(true, now - 10 * DAY, now - DAY);
    const draft = await mk(false, now - DAY, now + 7 * DAY);
    eventIds.push(open.id, ended.id, draft.id);
  });

  beforeEach(() => pinVnNoon());
  afterEach(() => jest.useRealTimers());

  afterAll(async () => {
    if (prisma) {
      await prisma.seasonalEventTicketLedger.deleteMany({ where: { eventId: { in: eventIds } } });
      await prisma.seasonalEvent.deleteMany({ where: { id: { in: eventIds } } });
      if (hadFlag) await setConfig(prisma, EVENT_WHEEL_ENABLED_KEY, false);
      else await prisma.systemConfig.deleteMany({ where: { key: EVENT_WHEEL_ENABLED_KEY } });
    }
    await moduleRef?.close();
  });

  /** Hồ sơ Vườn đã điểm danh `day - 1` ngày liền tới hôm qua: lần bấm hôm nay là Ngày `day`. */
  async function onDay(day: number, userId: string) {
    await prisma.gameProfile.create({
      data: { userId, streakDays: day - 1, lastCheckInAt: new Date(Date.now() - DAY), totalSeeds: 0 },
    });
  }

  const randDigits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');
  const ledger = (userId: string) =>
    prisma.seasonalEventTicketLedger.findMany({ where: { userId, eventId: { in: eventIds } }, orderBy: { createdAt: 'asc' } });

  it.each([1, 5])('%d lời bấm đồng thời ở Ngày 7: +2.200 Điểm Xanh một lần, đúng 1 lượt quay ở sự kiện đang mở', async (n) => {
    const user = await createRealUser(prisma, { pointsBalance: 0, phone: `09${randDigits(8)}` });
    await onDay(7, user.id);
    const status = await svc.status(user.id);
    expect(status.streakDay).toBe(7);
    expect(status.todayPoints).toBe(TABLE[6]! + CHECKIN_DAY7_GIFT.points);
    expect(status.rewards[6]).toMatchObject({ day: 7, points: TABLE[6]! + CHECKIN_DAY7_GIFT.points });
    expect(status.rewards[0]).toMatchObject({ day: 1, points: TABLE[0] });

    const results = await Promise.allSettled(Array.from({ length: n }, () => svc.run(user.id)));
    for (const r of results) expect(r.status).toBe('fulfilled');
    const winners = results
      .map((r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof svc.run>>>).value.points)
      .filter((p) => p !== null);
    expect(winners).toHaveLength(1);
    expect(winners[0]).toMatchObject({ cycleDay: 7, pointsEarned: 2200, wheelSpins: 1 });
    expect(winners[0]!.message).toBe('Điểm danh Ngày 7 thành công! Nhận +2.200 Điểm Xanh và 1 lượt quay Vòng quay sự kiện.');

    const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(u.pointsBalance).toBe(2200);
    const rows = await ledger(user.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ eventId: eventIds[0], delta: 1, reason: CHECKIN_DAY7_REASON });

    // Gọi lại trong ngày: không thêm điểm, không thêm lượt.
    expect(await svc.run(user.id)).toMatchObject({ alreadyDone: true });
    expect(await ledger(user.id)).toHaveLength(1);
  });

  it('Ngày 6 không có lượt quay và không cộng quà', async () => {
    const user = await createRealUser(prisma, { pointsBalance: 0 });
    await onDay(6, user.id);
    const r = await loyalty.dailyCheckIn(user.id);
    expect(r).toMatchObject({ cycleDay: 6, pointsEarned: 1000 });
    expect(r).not.toHaveProperty('wheelSpins');
    expect(await ledger(user.id)).toHaveLength(0);
  });

  it('khách vãng lai ở Ngày 7: 0 Điểm Xanh, không lượt quay', async () => {
    const guest = await createUser(prisma, { zaloId: `guest_it_${randCode(10)}`, pointsBalance: 0 });
    await onDay(7, guest.id);
    const r = await loyalty.dailyCheckIn(guest.id);
    expect(r).toMatchObject({ cycleDay: 7, pointsEarned: 0, pointsBlocked: 'GUEST' });
    expect(await ledger(guest.id)).toHaveLength(0);
  });
});
