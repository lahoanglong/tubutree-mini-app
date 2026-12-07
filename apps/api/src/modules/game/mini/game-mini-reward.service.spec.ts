import 'reflect-metadata';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { GameMiniRewardService, MATCHER_ROUND_GAME, MINI_DAILY_BONUS_POINTS_REASON, MINI_DAILY_MISSION_WATER_REASON, miniPointsReason, miniWaterReason } from './game-mini-reward.service';
import { applyPointsDelta } from '../../loyalty/points-ledger';

jest.mock('../../loyalty/points-ledger', () => ({ applyPointsDelta: jest.fn(async () => ({ applied: true })) }));

/**
 * P-T-TG-GAME-MINI-REWARD: phần tính trần và bất biến của GameMiniRewardService với tx giả có trạng thái. Đã phủ ở nơi khác: tranh chấp song song
 * và sổ thật (test/integration-race/game-mini, game-matcher, engagement-daily .race-spec), allowlist ghi sổ điểm (game-mint-allowlist.spec),
 * dịch vụ game-mini dùng reward giả. Chưa có: mọi nhánh trần/bất biến của `credit`. Fixture tự dựng, không dữ liệu khách thật.
 */
const NOW = new Date('2026-12-07T05:00:00.000Z');
const DAY = '2026-12-07';
const SETTINGS = { waterCap: 40, pointsCap: 45, accountsPerDevice: 2, globalBudget: 1000, tankCapacity: 100 };

interface State {
  profile: { totalSeeds: number }[];
  ledger: { waterFromGames: number; pointsFromGames: number };
  global: { pointsMinted: number };
  seen: { userId: string }[];
  claimed: number;
  slot: number | null;
  submittedAt: Date | null;
  ledgerUpdateCount: number;
  globalUpdateCount: number;
  waterCreateCount: number;
  pointsApplied: boolean;
  matcherTaken: boolean;
  missionCreate: number[]; // count mỗi lần createMany missionProgress
  dayDone: number;
}
const base = (): State => ({
  profile: [{ totalSeeds: 0 }], ledger: { waterFromGames: 0, pointsFromGames: 0 }, global: { pointsMinted: 0 }, seen: [], claimed: 1, slot: 1, submittedAt: null,
  ledgerUpdateCount: 1, globalUpdateCount: 1, waterCreateCount: 1, pointsApplied: true, matcherTaken: false, missionCreate: [1], dayDone: 3,
});

function setup(over: Partial<State> = {}) {
  const st = { ...base(), ...over };
  const calls: string[] = [];
  const raw = (strings: TemplateStringsArray) => {
    const sql = strings.join('?');
    if (sql.includes('FROM "users"')) { calls.push('lock-user'); return []; }
    if (sql.includes('FROM "game_profiles"')) { calls.push('profile'); return st.profile; }
    if (sql.includes('FROM "game_daily_ledger"')) { calls.push('ledger'); return [st.ledger]; }
    if (sql.includes('FROM "game_global_daily"')) { calls.push('global'); return [st.global]; }
    return [];
  };
  const missionCreates = [...st.missionCreate];
  const tx = {
    $queryRaw: jest.fn(async (s: TemplateStringsArray) => raw(s)),
    $executeRaw: jest.fn(async () => { calls.push('device-lock'); return 1; }),
    gamePlayRound: {
      updateMany: jest.fn(async () => ({ count: st.claimed })),
      findUnique: jest.fn(async () => ({ submittedAt: st.submittedAt })),
      findUniqueOrThrow: jest.fn(async () => ({ slot: st.slot })),
      findFirst: jest.fn(async () => (st.matcherTaken ? { id: 'r0' } : null)),
      create: jest.fn(async () => ({ id: 'r-new' })),
      update: jest.fn(async () => ({})),
    },
    gameDailyLedger: { createMany: jest.fn(async () => ({ count: 1 })), updateMany: jest.fn(async () => ({ count: st.ledgerUpdateCount })) },
    gameGlobalDaily: { createMany: jest.fn(async () => ({ count: 1 })), updateMany: jest.fn(async () => ({ count: st.globalUpdateCount })) },
    gameDeviceDaily: { findMany: jest.fn(async () => st.seen), createMany: jest.fn(async () => ({ count: 1 })) },
    gameWaterEvent: { createMany: jest.fn(async () => ({ count: st.waterCreateCount })) },
    gameProfile: { update: jest.fn(async ({ data }: { data: { totalSeeds: { increment: number } } }) => ({ totalSeeds: st.profile[0]!.totalSeeds + data.totalSeeds.increment })) },
    missionProgress: {
      createMany: jest.fn(async () => ({ count: missionCreates.shift() ?? 1 })),
      findUniqueOrThrow: jest.fn(async ({ where }: { where: { userId_missionId_cycleKey: { missionId: string } } }) => ({ id: `mp-${where.userId_missionId_cycleKey.missionId}` })),
      count: jest.fn(async () => st.dayDone),
    },
  };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  (applyPointsDelta as jest.Mock).mockReset().mockImplementation(async () => ({ applied: st.pointsApplied }));
  return { svc: new GameMiniRewardService(prisma as never), tx, st, calls, prisma };
}

const settleInput = (over: Record<string, unknown> = {}) => ({
  roundId: 'r1', userId: 'u1', game: 'quiz' as never, dayKey: DAY, now: NOW, correct: 3, total: 3, correctIds: ['a'], base: { water: 10, points: 10 },
  deviceHash: 'dev-hash', settings: SETTINGS, pointsExpiresAt: new Date('2027-06-01'), ...over,
});

describe('tên lý do', () => {
  it('nước viết hoa theo game; điểm theo refType GAME_MINI', () => {
    expect(miniWaterReason('quiz' as never)).toBe('MINI_QUIZ');
    expect(miniPointsReason('quiz' as never)).toBe('GAME_MINI:quiz');
    expect(MINI_DAILY_MISSION_WATER_REASON).toBe('MINI_DAILY_MISSION');
    expect(MINI_DAILY_BONUS_POINTS_REASON).toBe('GAME_MINI:daily_missions');
  });
});

describe('settle — chốt ván', () => {
  it('khoá users trước mọi thứ; UPDATE ván có điều kiện chưa nộp, chưa hết hạn, đúng chủ', async () => {
    const t = setup();
    await t.svc.settle(settleInput() as never);
    expect(t.calls[0]).toBe('lock-user');
    expect(t.tx.gamePlayRound.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'r1', userId: 'u1', submittedAt: null, expiresAt: { gt: NOW } } }));
  });

  it('đã nộp rồi: 409 ROUND_SUBMITTED; hết hạn (chưa nộp): 400 ROUND_EXPIRED; không cộng gì', async () => {
    const a = setup({ claimed: 0, submittedAt: NOW });
    const e1 = await a.svc.settle(settleInput() as never).catch((e) => e);
    expect(e1).toBeInstanceOf(ConflictException);
    expect((e1 as ConflictException).getResponse()).toMatchObject({ code: 'ROUND_SUBMITTED' });
    const b = setup({ claimed: 0, submittedAt: null });
    const e2 = await b.svc.settle(settleInput() as never).catch((e) => e);
    expect(e2).toBeInstanceOf(BadRequestException);
    expect((e2 as BadRequestException).getResponse()).toMatchObject({ code: 'ROUND_EXPIRED' });
    for (const t of [a, b]) {
      expect(t.tx.gameWaterEvent.createMany).not.toHaveBeenCalled();
      expect(applyPointsDelta).not.toHaveBeenCalled();
    }
  });

  it('ván không có ô thưởng (slot null) hoặc thưởng gốc 0: chỉ đánh dấu đã nộp, không cộng, không đọc sổ', async () => {
    for (const patch of [{ slot: null }, { slot: 1 }]) {
      const t = setup(patch);
      const input = patch.slot === null ? settleInput() : settleInput({ base: { water: 0, points: 0 } });
      const out = await t.svc.settle(input as never);
      expect(out).toEqual({ slot: patch.slot, water: 0, points: 0, capped: [], totalSeeds: null });
      expect(t.calls).not.toContain('profile');
      expect(t.tx.gameWaterEvent.createMany).not.toHaveBeenCalled();
    }
  });

  it('thưởng đủ: cộng 💧 và Điểm Xanh, ghi kết quả vào ván (không cappedBy), refId là id ván, hạn lô điểm truyền xuống', async () => {
    const t = setup({ profile: [{ totalSeeds: 20 }] });
    const out = await t.svc.settle(settleInput() as never);
    expect(out).toEqual({ slot: 1, water: 10, points: 10, capped: [], totalSeeds: 30 });
    expect(t.tx.gameWaterEvent.createMany).toHaveBeenCalledWith({ data: [{ userId: 'u1', delta: 10, reason: 'MINI_QUIZ', refId: 'r1', createdAt: NOW }], skipDuplicates: true });
    expect(applyPointsDelta).toHaveBeenCalledWith(t.tx, expect.objectContaining({ userId: 'u1', delta: 10, lot: 'STANDARD', reason: 'GAME_MINI:quiz', refType: 'GAME_MINI', refId: 'r1', expiresAt: new Date('2027-06-01'), skipDuplicates: true }));
    expect(t.tx.gamePlayRound.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { waterAwarded: 10, pointsAwarded: 10, cappedBy: null } });
    expect(t.tx.gameDailyLedger.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { waterFromGames: { increment: 10 }, pointsFromGames: { increment: 10 }, rewardedRounds: { increment: 1 } } }));
  });
});

describe('credit — trần (qua settle)', () => {
  it('trần tài khoản trong ngày: nước còn 40-35=5, điểm còn 45-44=1; cappedBy ghi cả hai', async () => {
    const t = setup({ ledger: { waterFromGames: 35, pointsFromGames: 44 } });
    const out = await t.svc.settle(settleInput() as never);
    expect(out).toMatchObject({ water: 5, points: 1, capped: ['account_water', 'account_points'] });
    expect(t.tx.gamePlayRound.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cappedBy: 'account_water,account_points' }) }));
  });

  it('đã đạt trần: không ghi gì (không dòng nước, không điểm, không cập nhật sổ), totalSeeds null', async () => {
    const t = setup({ ledger: { waterFromGames: 40, pointsFromGames: 45 } });
    const out = await t.svc.settle(settleInput() as never);
    expect(out).toMatchObject({ water: 0, points: 0, totalSeeds: null });
    expect(t.tx.gameWaterEvent.createMany).not.toHaveBeenCalled();
    expect(t.tx.gameDailyLedger.updateMany).not.toHaveBeenCalled();
    expect(applyPointsDelta).not.toHaveBeenCalled();
  });

  it('sổ đã vượt trần (admin hạ trần sau khi đã phát): phần còn lại là 0, không ra số âm; không cộng gì', async () => {
    const t = setup({ ledger: { waterFromGames: 50, pointsFromGames: 60 } });
    const out = await t.svc.settle(settleInput() as never);
    expect(out).toMatchObject({ water: 0, points: 0, capped: ['account_water', 'account_points'] });
    expect(t.tx.gameWaterEvent.createMany).not.toHaveBeenCalled();
    expect(applyPointsDelta).not.toHaveBeenCalled();
  });

  it('trần ở đúng biên: còn đủ chính xác thì không bị coi là chạm trần', async () => {
    const t = setup({ ledger: { waterFromGames: 30, pointsFromGames: 35 } });
    const out = await t.svc.settle(settleInput() as never);
    expect(out).toMatchObject({ water: 10, points: 10, capped: [] });
  });

  it('bình đầy: 💧 bị kẹp theo chỗ trống còn lại và ghi cờ tank; bình đã đầy thì 0 nước vẫn cộng điểm', async () => {
    const t = setup({ profile: [{ totalSeeds: 95 }] });
    expect(await t.svc.settle(settleInput() as never)).toMatchObject({ water: 5, points: 10, capped: ['tank'] });
    const full = setup({ profile: [{ totalSeeds: 100 }] });
    const out = await full.svc.settle(settleInput() as never);
    expect(out).toMatchObject({ water: 0, points: 10, capped: ['tank'] });
    expect(full.tx.gameWaterEvent.createMany).not.toHaveBeenCalled();
  });

  it('ngân sách toàn hệ thống: điểm bị kẹp theo phần còn lại, hết ngân sách thì 0 điểm; có điểm mới đụng bảng ngân sách', async () => {
    const t = setup({ global: { pointsMinted: 995 } });
    expect(await t.svc.settle(settleInput() as never)).toMatchObject({ points: 5, capped: ['global'] });
    const out = setup({ global: { pointsMinted: 1000 } });
    expect(await out.svc.settle(settleInput() as never)).toMatchObject({ points: 0, capped: ['global'] });
    expect(out.tx.gameGlobalDaily.updateMany).not.toHaveBeenCalled();
    const waterOnly = setup();
    await waterOnly.svc.settle(settleInput({ base: { water: 10, points: 0 } }) as never);
    expect(waterOnly.calls).not.toContain('global');
    expect(waterOnly.tx.gameGlobalDaily.createMany).not.toHaveBeenCalled();
  });

  it('UPDATE ngân sách giữ điều kiện pointsMinted <= ngân sách - điểm và tăng đúng số điểm', async () => {
    const t = setup({ global: { pointsMinted: 100 } });
    await t.svc.settle(settleInput() as never);
    expect(t.tx.gameGlobalDaily.updateMany).toHaveBeenCalledWith({ where: { dayKey: DAY, pointsMinted: { lte: 990 } }, data: { pointsMinted: { increment: 10 } } });
  });
});

describe('credit — thiết bị', () => {
  it('không gửi mã thiết bị: không thưởng (bỏ trống không phải cách né trần), cờ device, không khoá thiết bị', async () => {
    for (const deviceHash of [null, '']) {
      const t = setup();
      const out = await t.svc.settle(settleInput({ deviceHash }) as never);
      expect(out).toMatchObject({ water: 0, points: 0, capped: ['device'] });
      expect(t.calls).not.toContain('device-lock');
    }
  });

  it('khoá tư vấn theo (thiết bị, ngày) trước khi đếm; thiết bị đã thưởng đủ tài khoản khác: 0 thưởng, cờ device', async () => {
    const t = setup({ seen: [{ userId: 'x1' }, { userId: 'x2' }] });
    const out = await t.svc.settle(settleInput() as never);
    expect(out).toMatchObject({ water: 0, points: 0, capped: ['device'] });
    expect(t.calls.indexOf('device-lock')).toBeGreaterThan(-1);
    expect(t.tx.gameDeviceDaily.createMany).not.toHaveBeenCalled();
  });

  it('chính tài khoản này đã có trên thiết bị: vẫn được thưởng và không ghi thêm dòng thiết bị; tài khoản mới còn chỗ: ghi dòng thiết bị', async () => {
    const again = setup({ seen: [{ userId: 'x1' }, { userId: 'u1' }] });
    expect(await again.svc.settle(settleInput() as never)).toMatchObject({ water: 10, points: 10 });
    expect(again.tx.gameDeviceDaily.createMany).not.toHaveBeenCalled();
    const fresh = setup({ seen: [{ userId: 'x1' }] });
    await fresh.svc.settle(settleInput() as never);
    expect(fresh.tx.gameDeviceDaily.createMany).toHaveBeenCalledWith({ data: [{ deviceHash: 'dev-hash', dayKey: DAY, userId: 'u1' }], skipDuplicates: true });
  });

  it('trần thiết bị đã chặn thì không ghi dòng thiết bị cho tài khoản bị chặn', async () => {
    const t = setup({ seen: [{ userId: 'x1' }, { userId: 'x2' }] });
    await t.svc.settle(settleInput() as never);
    expect(t.tx.gameDeviceDaily.createMany).not.toHaveBeenCalled();
  });
});

describe('credit — bất biến (ném lỗi, rollback toàn giao dịch)', () => {
  it('thiếu hồ sơ game: 409 "thử lại", không cộng', async () => {
    const t = setup({ profile: [] });
    await expect(t.svc.settle(settleInput() as never)).rejects.toBeInstanceOf(ConflictException);
    expect(t.tx.gameWaterEvent.createMany).not.toHaveBeenCalled();
  });

  it('UPDATE sổ ngày hoặc ngân sách không đúng 1 dòng; dòng nước hoặc điểm đã tồn tại: ném Error (không nuốt)', async () => {
    await expect(setup({ ledgerUpdateCount: 0 }).svc.settle(settleInput() as never)).rejects.toThrow(/sổ ngày/);
    await expect(setup({ globalUpdateCount: 0 }).svc.settle(settleInput() as never)).rejects.toThrow(/ngân sách điểm/);
    await expect(setup({ waterCreateCount: 0 }).svc.settle(settleInput() as never)).rejects.toThrow(/đã có dòng nước/);
    await expect(setup({ pointsApplied: false }).svc.settle(settleInput() as never)).rejects.toThrow(/đã có dòng Điểm Xanh/);
  });

  it('UPDATE sổ ngày giữ điều kiện trần cho đúng loại đang cộng (chỉ nước thì không điều kiện điểm)', async () => {
    const t = setup();
    await t.svc.settle(settleInput({ base: { water: 10, points: 0 } }) as never);
    expect(t.tx.gameDailyLedger.updateMany).toHaveBeenCalledWith({
      where: { userId: 'u1', dayKey: DAY, waterFromGames: { lte: 30 } },
      data: { waterFromGames: { increment: 10 }, pointsFromGames: { increment: 0 }, rewardedRounds: { increment: 1 } },
    });
  });
});

describe('settleMatcher — Chọn Chuẩn Xanh', () => {
  const input = (over: Record<string, unknown> = {}) => ({ userId: 'u1', dayKey: DAY, now: NOW, outcomeId: 'oc1', water: 5, deviceHash: 'dev-hash', settings: SETTINGS, ...over });

  it('đã có lượt có thưởng hôm nay: rewarded false, không tạo ván, không cộng', async () => {
    const t = setup({ matcherTaken: true });
    expect(await t.svc.settleMatcher(input() as never)).toEqual({ rewarded: false, water: 0, points: 0, capped: [], totalSeeds: null });
    expect(t.tx.gamePlayRound.create).not.toHaveBeenCalled();
  });

  it('lượt đầu: ván slot 1 game matcher, submittedAt để trống, chỉ 💧 (không điểm), ghi waterAwarded', async () => {
    const t = setup({ profile: [{ totalSeeds: 10 }] });
    const out = await t.svc.settleMatcher(input() as never);
    expect(out).toMatchObject({ rewarded: true, water: 5, points: 0, totalSeeds: 15 });
    const data = (t.tx.gamePlayRound.create.mock.calls as unknown as { data: Record<string, unknown> }[][])[0]![0]!;
    expect(data.data).toMatchObject({ userId: 'u1', game: MATCHER_ROUND_GAME, dayKey: DAY, slot: 1, contentIds: ['oc1'] });
    expect(data.data).not.toHaveProperty('submittedAt');
    expect(applyPointsDelta).not.toHaveBeenCalled();
    expect(t.tx.gamePlayRound.update).toHaveBeenCalledWith({ where: { id: 'r-new' }, data: { waterAwarded: 5, cappedBy: null } });
  });

  it('💧 gốc 0: vẫn là lượt có thưởng của ngày (rewarded true), không đụng sổ/hồ sơ', async () => {
    const t = setup();
    const out = await t.svc.settleMatcher(input({ water: 0 }) as never);
    expect(out).toEqual({ rewarded: true, water: 0, points: 0, capped: [], totalSeeds: null });
    expect(t.calls).not.toContain('profile');
    expect(t.tx.gamePlayRound.create).toHaveBeenCalled();
  });

  it('chạm trần ngày: ghi cappedBy vào ván', async () => {
    const t = setup({ ledger: { waterFromGames: 38, pointsFromGames: 0 } });
    const out = await t.svc.settleMatcher(input({ water: 5 }) as never);
    expect(out).toMatchObject({ water: 2, capped: ['account_water'] });
    expect(t.tx.gamePlayRound.update).toHaveBeenCalledWith({ where: { id: 'r-new' }, data: { waterAwarded: 2, cappedBy: 'account_water' } });
  });
});

describe('settleDailyMission — nhiệm vụ hằng ngày', () => {
  const input = (over: Record<string, unknown> = {}) => ({
    userId: 'u1', dayKey: DAY, now: NOW, missionId: 'm1', bonusMissionId: 'bonus', dayMissionIds: ['m1', 'm2', 'm3'], water: 5, bonusPoints: 10, deviceHash: 'dev-hash',
    settings: SETTINGS, pointsExpiresAt: new Date('2027-06-01'), ...over,
  });

  it('đã nhận nhiệm vụ này hôm nay (createMany count 0): 409 DAILY_CLAIMED, không cộng', async () => {
    const t = setup({ missionCreate: [0] });
    const err = await t.svc.settleDailyMission(input() as never).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({ code: 'DAILY_CLAIMED' });
    expect(t.tx.gameWaterEvent.createMany).not.toHaveBeenCalled();
  });

  it('chưa đủ nhiệm vụ trong ngày: chỉ 💧, không thưởng ngày, không điểm; refId nước là dòng nhận nhiệm vụ; countsAsRound false', async () => {
    const t = setup({ dayDone: 2 });
    const out = await t.svc.settleDailyMission(input() as never);
    expect(out).toMatchObject({ water: 5, points: 0, bonus: false });
    expect(t.tx.gameWaterEvent.createMany).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ reason: 'MINI_DAILY_MISSION', refId: 'mp-m1' })] }));
    expect(applyPointsDelta).not.toHaveBeenCalled();
    expect(t.tx.gameDailyLedger.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ rewardedRounds: { increment: 0 } }) }));
    expect(t.tx.missionProgress.createMany).toHaveBeenCalledTimes(1);
  });

  it('đủ nhiệm vụ: ghi dòng thưởng ngày một lần, cộng điểm với lý do daily_missions và refId của dòng thưởng ngày', async () => {
    const t = setup({ dayDone: 3, missionCreate: [1, 1] });
    const out = await t.svc.settleDailyMission(input() as never);
    expect(out).toMatchObject({ water: 5, points: 10, bonus: true });
    expect(applyPointsDelta).toHaveBeenCalledWith(t.tx, expect.objectContaining({ delta: 10, reason: 'GAME_MINI:daily_missions', refType: 'GAME_MINI', refId: 'mp-bonus' }));
  });

  it('thưởng ngày đã có (createMany bonus count 0, lần nhận song song khác ghi trước): không cộng điểm thưởng ngày lần hai', async () => {
    const t = setup({ dayDone: 3, missionCreate: [1, 0] });
    const out = await t.svc.settleDailyMission(input() as never);
    expect(out).toMatchObject({ points: 0, bonus: false });
    expect(applyPointsDelta).not.toHaveBeenCalled();
  });

  it('không có nhiệm vụ nào được giao (danh sách rỗng): không xét thưởng ngày; nước và điểm gốc 0 thì không cộng gì', async () => {
    const t = setup();
    const out = await t.svc.settleDailyMission(input({ dayMissionIds: [], water: 0 }) as never);
    expect(out).toEqual({ water: 0, points: 0, capped: [], totalSeeds: null, bonus: false });
    expect(t.tx.missionProgress.count).not.toHaveBeenCalled();
    expect(t.calls).not.toContain('profile');
  });
});
