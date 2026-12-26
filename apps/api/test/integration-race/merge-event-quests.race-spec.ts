import type { SeasonalEvent, SeasonalEventQuest } from '@prisma/client';
import { lockMergeRows, retireSource } from '../../src/modules/auth/account-merge-core';
import { moveEventWheelRows } from '../../src/modules/auth/account-merge-event-wheel';
import { ECO_QUIZ_BANK } from '../../src/modules/event-quests/eco-quiz-bank';
import { EventQuestsService, QM } from '../../src/modules/event-quests/event-quests.service';
import { runItems } from '../../src/modules/event-quests/sort-game';
import type { ZaloOaMessageClient } from '../../src/modules/integrations/zalo-oa/zalo-oa-message.client';
import type { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { createRealUser, deleteItData, randCode, sleep, warmPool } from './helpers';

/**
 * Khoá chống trùng của nhiệm vụ, đố vui và trò chơi mang id khách lúc nhận; gộp tài khoản chỉ đổi `userId` của dòng sổ lượt. Phần đã nhận
 * phải đi theo `userId` của dòng, không theo id nằm trong khoá, kẻo gộp xong nhận lại được.
 */
describe('Gộp tài khoản và nhiệm vụ vòng quay (real Postgres)', () => {
  let prisma: PrismaService;
  let svc: EventQuestsService;
  let event: SeasonalEvent;
  let once: SeasonalEventQuest;
  let daily: SeasonalEventQuest;
  let thrice: SeasonalEventQuest;
  let clockOffset = 0;
  const userIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    svc = new EventQuestsService(
      prisma,
      { get: async () => true } as unknown as SystemConfigService,
      { followerStatus: async () => 'UNKNOWN' } as unknown as ZaloOaMessageClient,
    );
    // Neo giờ trưa VN: phần tua đồng hồ của trò chơi không được bước qua nửa đêm.
    const noon = Math.floor((Date.now() + 7 * 3_600_000) / 86_400_000) * 86_400_000 + 5 * 3_600_000;
    svc.now = () => new Date(noon + clockOffset);
    event = await prisma.seasonalEvent.create({
      data: {
        slug: `it-meq-${randCode(8).toLowerCase()}`,
        title: 'Vòng quay IT',
        startsAt: new Date(noon - 3 * 86_400_000),
        endsAt: new Date(noon + 3 * 86_400_000),
        isActive: true,
        freeshipThresholdVnd: 0,
      },
    });
    // Trần ngày rộng để thứ chặn nhận lại chỉ có thể là phần đã nhận.
    await prisma.seasonalEventQuestSettings.create({
      data: { eventId: event.id, dailyBonusCap: 50, unverifiedDailyCap: 50 },
    });
    const quest = (title: string, period: string, maxPerPeriod: number) =>
      prisma.seasonalEventQuest.create({
        data: { eventId: event.id, kind: 'SOCIAL', platform: 'tiktok', title, url: 'https://example.com/x', ticketsReward: 1, period, maxPerPeriod },
      });
    once = await quest('Một lần', 'ONCE', 1);
    daily = await quest('Mỗi ngày', 'DAILY', 1);
    thrice = await quest('Ba lần', 'ONCE', 3);
  });

  beforeEach(() => {
    clockOffset = 0;
  });

  afterAll(async () => {
    if (!prisma) return;
    if (event) {
      const where = { eventId: event.id };
      await prisma.seasonalEventTicketLedger.deleteMany({ where });
      await prisma.seasonalEventQuestOpen.deleteMany({ where });
      await prisma.seasonalEventQuizAttempt.deleteMany({ where });
      await prisma.seasonalEventGameRun.deleteMany({ where });
      await prisma.seasonalEventQuest.deleteMany({ where });
      await prisma.seasonalEventQuestSettings.deleteMany({ where });
      await prisma.seasonalEvent.delete({ where: { id: event.id } });
    }
    await prisma.user.updateMany({ where: { id: { in: userIds } }, data: { mergedIntoId: null } });
    await deleteItData(prisma, { userIds });
    await prisma.$disconnect();
  });

  async function pair() {
    const source = await createRealUser(prisma);
    const target = await createRealUser(prisma);
    userIds.push(source.id, target.id);
    return { source: source.id, target: target.id };
  }

  /** Đúng thứ tự của lần gộp thật: khoá, chuyển sổ, đóng tài khoản nguồn. `hold` giữ transaction mở sau khi đã khoá. */
  function merge(source: string, target: string, hold?: { locked: (pid: number) => void; gate: Promise<void> }) {
    return prisma.$transaction(
      async (tx) => {
        await lockMergeRows(tx, source, target);
        if (hold) {
          const [row] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS "pid"`;
          hold.locked(row!.pid);
          await hold.gate;
        }
        await moveEventWheelRows(tx, source, target);
        await retireSource(tx, source, target, {});
      },
      { timeout: 30_000 },
    );
  }

  /** Giữ lần gộp ở chỗ đã khoá cho tới khi `run` xếp hàng sau nó, rồi thả. */
  async function whileMerging<T>(source: string, target: string, run: () => Promise<T>) {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let merging!: Promise<void>;
    const pid = await new Promise<number>((locked, fail) => {
      merging = merge(source, target, { locked, gate });
      merging.catch(fail);
    });
    const waiting = run().then(
      (value) => ({ value, error: null }),
      (error: Error) => ({ value: null, error }),
    );
    try {
      for (let i = 0; ; i++) {
        const [row] = await prisma.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS "n" FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids("pid"))`;
        if (row!.n > 0) break;
        if (i > 200) throw new Error('yêu cầu nhận không tới chỗ chờ khoá của lần gộp');
        await sleep(25);
      }
    } finally {
      release();
      await merging;
    }
    return waiting;
  }

  const open = async (userId: string, quest: SeasonalEventQuest) => {
    await svc.openQuest(event.slug, quest.id, userId);
    await prisma.seasonalEventQuestOpen.updateMany({
      where: { userId, questId: quest.id },
      data: { createdAt: new Date(svc.now().getTime() - 60_000) },
    });
  };
  const claim = (userId: string, quest: SeasonalEventQuest) => svc.claimQuest(event.slug, quest.id, userId);
  const openAndClaim = async (userId: string, quest: SeasonalEventQuest) => {
    await open(userId, quest);
    await claim(userId, quest);
  };
  const tickets = async (userId: string) =>
    (await prisma.seasonalEventTicketLedger.aggregate({ where: { eventId: event.id, userId }, _sum: { delta: true } }))._sum.delta ?? 0;
  async function screen(userId: string) {
    const v = await svc.view(event.slug, userId);
    if (!v.enabled || !v.me) throw new Error('màn nhiệm vụ không mở');
    return { done: (q: SeasonalEventQuest) => v.quests.find((x) => x.id === q.id)!.done, me: v.me };
  }

  async function passQuiz(userId: string) {
    const quiz = await svc.quiz(event.slug, userId);
    if (quiz.done) return quiz;
    const answers = quiz.questions.map((q) => {
      const bank = ECO_QUIZ_BANK.find((b) => `${b.id}~x` === q.id)!;
      return q.options.indexOf(bank.options[bank.correct]!);
    });
    return svc.submitQuiz(event.slug, userId, answers, quiz.questions.map((q) => q.id));
  }

  async function startedRun(userId: string) {
    const run = await svc.startGame(event.slug, userId);
    const { seed } = await prisma.seasonalEventGameRun.findUniqueOrThrow({ where: { id: run.runId } });
    clockOffset += 40_000;
    return () => svc.finishGame(event.slug, userId, run.runId, runItems(seed).slice(0, 20).map((i) => i.bin));
  }
  const winGame = async (userId: string) => (await startedRun(userId))();

  it('nguồn đã nhận nhiệm vụ một lần và nhiệm vụ ngày: đích thấy đã nhận và không nhận lại được', async () => {
    const { source, target } = await pair();
    await openAndClaim(source, once);
    await openAndClaim(source, daily);
    await merge(source, target);
    await open(target, once);
    await open(target, daily);
    const s = await screen(target);
    const again = await Promise.allSettled([claim(target, once), claim(target, daily)]);
    expect(await tickets(target)).toBe(2);
    expect(again.map((r) => (r.status === 'rejected' ? (r.reason as Error).message : 'nhận được'))).toEqual([QM.done, QM.done]);
    expect([s.done(once), s.done(daily)]).toEqual([1, 1]);
  });

  it('nguồn đã nhận lượt đố vui hôm nay: đích thấy bài đã làm và không được cấp lượt lần nữa', async () => {
    const { source, target } = await pair();
    expect(await passQuiz(source)).toMatchObject({ passed: true, ticketsGranted: 1 });
    await merge(source, target);
    const s = await screen(target);
    const quiz = await svc.quiz(event.slug, target);
    await passQuiz(target);
    await svc.submitQuiz(event.slug, target, [0, 0, 0, 0, 0]);
    expect(await tickets(target)).toBe(1);
    expect(s.me.quizToday).toMatchObject({ passed: true, ticketsGranted: 1 });
    expect(quiz).toMatchObject({ done: true, passed: true, ticketsGranted: 1 });
  });

  it('đích làm đố vui chưa đạt, nguồn đã đạt: màn hiện bài đã nhận lượt', async () => {
    const { source, target } = await pair();
    await passQuiz(source);
    await svc.submitQuiz(event.slug, target, [null, null, null, null, null]);
    await merge(source, target);
    expect((await screen(target)).me.quizToday).toMatchObject({ passed: true, ticketsGranted: 1 });
    expect(await tickets(target)).toBe(1);
  });

  it('nguồn đã thắng Phân loại rác hôm nay: đích thấy đã thắng, thắng nữa không có lượt', async () => {
    const { source, target } = await pair();
    expect(await winGame(source)).toMatchObject({ passed: true, ticketsGranted: 1 });
    await merge(source, target);
    const s = await screen(target);
    const again = await winGame(target);
    expect(await tickets(target)).toBe(1);
    expect(again).toMatchObject({ passed: true, ticketsGranted: 0 });
    expect(s.me.gameWonToday).toBe(true);
  });

  it('hai bên cùng đã nhận: gộp không lỗi trùng khoá, giữ đủ lượt đã có, màn không hiện quá số lần cho phép', async () => {
    const { source, target } = await pair();
    for (const u of [source, target]) {
      await openAndClaim(u, once);
      await openAndClaim(u, daily);
      await passQuiz(u);
      await winGame(u);
    }
    await merge(source, target);
    expect(await tickets(target)).toBe(8);
    expect(await tickets(source)).toBe(0);
    await expect(claim(target, once)).rejects.toThrow(QM.done);
    const s = await screen(target);
    expect([s.done(once), s.done(daily)]).toEqual([1, 1]);
  });

  it('nhiệm vụ nhiều lần: sau gộp chỉ nhận nốt phần còn lại', async () => {
    const { source, target } = await pair();
    const row = (userId: string) => ({
      eventId: event.id,
      userId,
      delta: 1,
      reason: `X:Q:${thrice.id}:u`,
      idempotencyKey: `xq:${event.id}:${userId}:${thrice.id}:ONCE:1`,
      createdAt: svc.now(),
    });
    await prisma.seasonalEventTicketLedger.createMany({ data: [row(source), row(target)] });
    await merge(source, target);
    await open(target, thrice);
    await claim(target, thrice);
    expect(await tickets(target)).toBe(3);
    await expect(claim(target, thrice)).rejects.toThrow(QM.done);
  });

  it('gộp nối tiếp A vào B rồi B vào C: C vẫn mang phần A đã nhận', async () => {
    const { source: a, target: b } = await pair();
    const { target: c } = await pair();
    await openAndClaim(a, once);
    await passQuiz(a);
    await merge(a, b);
    await merge(b, c);
    await open(c, once);
    await expect(claim(c, once)).rejects.toThrow(QM.done);
    expect((await screen(c)).me.quizToday).toMatchObject({ passed: true });
    expect(await tickets(c)).toBe(2);
  });

  it('đích bấm nhận đúng lúc đang gộp nguồn đã nhận: chờ gộp xong rồi báo đã nhận', async () => {
    const { source, target } = await pair();
    await openAndClaim(source, once);
    await open(target, once);
    const r = await whileMerging(source, target, () => claim(target, once));
    expect(await tickets(target)).toBe(1);
    expect(r.error?.message).toBe(QM.done);
  });

  it('đích nộp đố vui đúng lúc đang gộp nguồn đã đạt: trả bài đã nhận, không cấp thêm', async () => {
    const { source, target } = await pair();
    await passQuiz(source);
    const r = await whileMerging(source, target, () => passQuiz(target));
    expect(await tickets(target)).toBe(1);
    expect(r.value).toMatchObject({ done: true, passed: true, ticketsGranted: 1 });
  });

  it('nguồn bấm nhận đúng lúc đang bị gộp: không ghi lượt vào tài khoản đã đóng, đích nhận đúng một lần', async () => {
    const { source, target } = await pair();
    await open(source, once);
    await open(target, once);
    const r = await whileMerging(source, target, () => claim(source, once));
    expect(await tickets(source)).toBe(0);
    expect(r.error?.message).toBe(QM.needPhone);
    await claim(target, once);
    await expect(claim(target, once)).rejects.toThrow(QM.done);
    expect(await tickets(target)).toBe(1);
  });

  it('nguồn nộp đố vui và nộp ván đúng lúc đang bị gộp: không ghi lượt vào tài khoản đã đóng', async () => {
    const quiz = await pair();
    const q = await whileMerging(quiz.source, quiz.target, () => passQuiz(quiz.source));
    const game = await pair();
    const g = await whileMerging(game.source, game.target, await startedRun(game.source));
    expect([await tickets(quiz.source), await tickets(game.source)]).toEqual([0, 0]);
    expect([q.error?.message, g.error?.message]).toEqual([QM.needPhone, QM.needPhone]);
  });
});
