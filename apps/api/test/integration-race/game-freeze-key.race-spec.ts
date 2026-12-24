import { PrismaService } from '../../src/prisma/prisma.service';
import { GameEconomyService } from '../../src/modules/game/game-economy.service';
import type { SeasonPassService } from '../../src/modules/game/season-pass.service';
import type { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { createUser, warmPool } from './helpers';

/** Vé giữ lửa: gửi lại cùng Idempotency-Key (web và Mini App giữ khoá khi mất phản hồi) chỉ trừ giọt nước một lần, trên Postgres thật. */
describe('GameEconomyService.buyStreakFreeze: Idempotency-Key (real Postgres)', () => {
  const COST = 40;
  let prisma: PrismaService;
  let economy: GameEconomyService;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    const config = {
      get: async (key: string, fallback: unknown) => (key === 'game.streak_freeze_cost' ? COST : fallback),
    } as unknown as SystemConfigService;
    economy = new GameEconomyService(prisma, config, {} as SeasonPassService, {} as AnalyticsEventsService);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  const player = async (totalSeeds: number) => {
    const user = await createUser(prisma);
    await prisma.gameProfile.create({ data: { userId: user.id, totalSeeds, streakFreezes: 0 } });
    return user.id;
  };
  const ledger = async (userId: string) => {
    const p = await prisma.gameProfile.findUniqueOrThrow({ where: { userId } });
    return { seeds: p.totalSeeds, freezes: p.streakFreezes, keys: await prisma.gameActionKey.count({ where: { userId, action: 'streak-freeze' } }) };
  };

  it('5 yêu cầu song song cùng khoá: một vé, trừ một lần, cả năm nhận cùng kết quả', async () => {
    const id = await player(1000);
    const results = await Promise.all(Array.from({ length: 5 }, () => economy.buyStreakFreeze(id, 'web-freeze-key-A')));
    expect(results.filter((r) => !('replayed' in r))).toHaveLength(1);
    for (const r of results) expect(r).toMatchObject({ streakFreezes: 1, totalSeeds: 1000 - COST });
    expect(await ledger(id)).toEqual({ seeds: 1000 - COST, freezes: 1, keys: 1 });
  });

  it('gửi lại khi số dư chỉ đủ một vé: trả kết quả cũ, không báo thiếu nước; khoá khác là lần mua mới', async () => {
    const id = await player(COST);
    await economy.buyStreakFreeze(id, 'web-freeze-key-B');
    expect(await economy.buyStreakFreeze(id, 'web-freeze-key-B')).toEqual({ streakFreezes: 1, totalSeeds: 0, replayed: true });
    await expect(economy.buyStreakFreeze(id, 'web-freeze-key-C')).rejects.toThrow(`Cần ${COST}`);
    expect(await ledger(id)).toEqual({ seeds: 0, freezes: 1, keys: 1 });
  });
});
