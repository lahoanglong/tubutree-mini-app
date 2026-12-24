import { Test, type TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { GameService } from '../../src/modules/game/game.service';
import { createUser, setConfig, summarize, warmPool } from './helpers';

/**
 * C-043: trần lượt quay/ngày (game.spin_buy_daily_limit) dưới N request đồng thời trên Postgres thật.
 * Giải thưởng chỉ có NONE để số dư cuối tất định (chỉ trừ phí quay).
 */
describe('GameService.spin daily limit race (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let game: GameService;

  const LIMIT = 3;
  const COST = 10;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [SystemConfigService, AnalyticsEventsService, LoyaltyService, GameService],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    game = moduleRef.get(GameService);

    // Config PHẢI có trước lần get() đầu (SystemConfigService cache 60s).
    await setConfig(prisma, 'game.spin_buy_cost_points', COST);
    await setConfig(prisma, 'game.spin_buy_daily_limit', LIMIT);
    await setConfig(prisma, 'game.spin_prizes', [
      { id: 'none', name: 'Chúc may mắn', weight: 1, rewardType: 'NONE', value: 0 },
      { id: 'none-2', name: 'Hẹn lần sau', weight: 1, rewardType: 'NONE', value: 0 },
    ]);
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  it('10 lượt quay song song của 1 user, trần 3/ngày → đúng 3 lượt, trừ đúng 3 lần phí, 7 lỗi 400', async () => {
    const user = await createUser(prisma, { pointsBalance: 1000 });

    const results = await Promise.allSettled(Array.from({ length: 10 }, () => game.spin(user.id)));
    const s = summarize(results);

    const spins = await prisma.gameSpin.count({ where: { userId: user.id } });
    const costRows = await prisma.pointsTransaction.findMany({ where: { userId: user.id, reason: 'GAME_SPIN_COST' } });
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });

    console.log('[spin-limit] fulfilled=%d rejected=%d spins=%d errors=%j', s.fulfilled.length, s.rejected.length, spins, [...new Set(s.errors)]);

    expect(s.fulfilled).toHaveLength(LIMIT);
    expect(s.rejected).toHaveLength(10 - LIMIT);
    for (const r of s.rejected) expect(r.reason).toBeInstanceOf(BadRequestException);
    expect(spins).toBe(LIMIT);
    expect(costRows).toHaveLength(LIMIT);
    expect(after.pointsBalance).toBe(1000 - LIMIT * COST);
  });

  it('1 lượt quay tặng, 3 lượt quay song song → đúng 1 lượt miễn phí, 2 lượt trừ phí, số lượt tặng về 0 chứ không âm', async () => {
    const user = await createUser(prisma, { pointsBalance: 1000 });
    await prisma.gameProfile.create({ data: { userId: user.id, bonusSpins: 1, ecoImpact: {} } });

    const s = summarize(await Promise.allSettled(Array.from({ length: LIMIT }, () => game.spin(user.id))));

    expect(s.errors).toEqual([]);
    expect(await prisma.pointsTransaction.count({ where: { userId: user.id, reason: 'GAME_SPIN_COST' } })).toBe(LIMIT - 1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).pointsBalance).toBe(1000 - (LIMIT - 1) * COST);
    expect((await prisma.gameProfile.findUniqueOrThrow({ where: { userId: user.id } })).bonusSpins).toBe(0);
  });

  it('lượt quay của hôm qua (giờ VN) không tính vào trần hôm nay', async () => {
    const user = await createUser(prisma, { pointsBalance: 1000 });
    const yesterday = new Date(Date.now() - 36 * 3600 * 1000);
    await prisma.gameSpin.createMany({
      data: Array.from({ length: LIMIT }, () => ({
        userId: user.id,
        prizeId: 'none',
        prizeName: 'cũ',
        rewardType: 'NONE',
        spunAt: yesterday,
      })),
    });

    const results = await Promise.allSettled(Array.from({ length: LIMIT + 2 }, () => game.spin(user.id)));
    const s = summarize(results);
    expect(s.fulfilled).toHaveLength(LIMIT);
    expect(s.rejected).toHaveLength(2);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.pointsBalance).toBe(1000 - LIMIT * COST);
  });

  const ledger = async (userId: string) => ({
    spins: await prisma.gameSpin.count({ where: { userId } }),
    costs: await prisma.pointsTransaction.count({ where: { userId, reason: 'GAME_SPIN_COST' } }),
    balance: (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).pointsBalance,
  });

  it('mất phản hồi rồi gửi lại cùng Idempotency-Key: chỉ trừ điểm một lần, trả lại giải cũ; khoá khác mới trừ tiếp', async () => {
    const user = await createUser(prisma, { pointsBalance: 1000 });
    // Lần gửi lại mà bốc giải mới thì ra 'none-2', khác giải đầu.
    const random = jest.spyOn(Math, 'random').mockReturnValue(0.1);
    const first = await game.spin(user.id, 'web-spin-key-A');
    random.mockReturnValue(0.9);
    const again = await game.spin(user.id, 'web-spin-key-A');
    random.mockRestore();
    expect(first.prize.id).toBe('none');
    expect(again).toEqual({ ...first, replayed: true });
    expect(await ledger(user.id)).toEqual({ spins: 1, costs: 1, balance: 1000 - COST });

    await game.spin(user.id, 'web-spin-key-B');
    expect(await ledger(user.id)).toEqual({ spins: 2, costs: 2, balance: 1000 - 2 * COST });
  });

  it('5 yêu cầu song song cùng Idempotency-Key (lần đầu còn đang xử lý): một lượt quay thật, một lần trừ', async () => {
    const user = await createUser(prisma, { pointsBalance: 1000 });
    const results = await Promise.all(Array.from({ length: 5 }, () => game.spin(user.id, 'web-spin-key-C')));
    expect(results.filter((r) => !('replayed' in r))).toHaveLength(1);
    expect(await ledger(user.id)).toEqual({ spins: 1, costs: 1, balance: 1000 - COST });
  });
});
