import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, SeasonalEvent, SeasonalEventQuest } from '@prisma/client';
import { isRealUser, isZaloAccountId } from '../../common/real-user';
import { PrismaService } from '../../prisma/prisma.service';
import { EVENT_WHEEL_ENABLED_KEY, assertZaloAccount, parseEventConfig } from '../event-wheel/event-wheel.rules';
import { ZaloOaMessageClient } from '../integrations/zalo-oa/zalo-oa-message.client';
import { SystemConfigService } from '../system-config/system-config.service';
import { bankAnswers, dailyQuestions, publicQuestions, scoreQuiz, shownQuestionId } from './eco-quiz';
import {
  BONUS_REASON_PREFIX,
  DEFAULT_QUEST_SETTINGS,
  EVENT_QUESTS_ENABLED_KEY,
  GAME_REASON,
  OPEN_MIN_WAIT_MS,
  QUIZ_REASON,
  bonusRoom,
  claimsOf,
  periodKeyOf,
  questReason,
  usageOf,
  vnDayKey,
  vnDayRange,
  type QuestSettingsView,
} from './event-quests.rules';
import { judgeRun, publicItem, runItems } from './sort-game';

type Tx = Prisma.TransactionClient;

/** Một ngày một khách chơi tối đa chừng này ván Phân loại rác (chặn gọi phát ván liên tục). */
export const GAME_RUNS_PER_DAY = 10;

export const QM = {
  closed: 'Sự kiện chưa mở hoặc đã kết thúc.',
  notFound: 'Không tìm thấy nhiệm vụ này.',
  needPhone: 'Bạn đăng nhập bằng Zalo để nhận lượt nhé.',
  openFirst: 'Bấm mở link trước, rồi quay lại nhận lượt.',
  tooFast: 'Chờ vài giây sau khi mở link rồi bấm nhận.',
  done: 'Bạn đã nhận lượt của nhiệm vụ này rồi.',
  capToday: 'Hôm nay bạn đã nhận đủ lượt thêm. Mai quay lại nhận tiếp nhé.',
  notFollower: 'Bạn chưa quan tâm Zalo OA của shop. Bấm Quan tâm rồi thử lại.',
  needSpin: 'Quay ít nhất một lần rồi chia sẻ thẻ trúng thưởng để nhận lượt.',
  noFriend: 'Chưa có bạn nào được tính: bạn mới cần đăng ký và quay ít nhất một lần.',
  quizOff: 'Đố vui chưa mở.',
  quizStale: 'Bộ câu hỏi hôm nay đã đổi. Bạn tải lại trang để làm bộ mới.',
  gameOff: 'Trò chơi chưa mở.',
  tooManyRuns: 'Hôm nay bạn đã chơi đủ số ván. Mai chơi tiếp nhé.',
  runDone: 'Ván này đã nộp rồi.',
} as const;

const RUN_FAIL_TEXT: Record<string, string> = {
  too_early: 'Ván chưa hết giờ nên chưa chấm.',
  too_late: 'Ván đã quá giờ nộp. Chơi ván mới nhé.',
  too_fast: 'Ván không hợp lệ.',
  too_many: 'Ván không hợp lệ.',
  bad_bin: 'Ván không hợp lệ.',
};

export type QuestVerify = 'zalo' | 'link' | 'share' | 'invite';

const verifyOf = (kind: string): QuestVerify =>
  kind === 'ZALO_OA' ? 'zalo' : kind === 'SHARE_WIN' ? 'share' : kind === 'INVITE' ? 'invite' : 'link';

@Injectable()
export class EventQuestsService {
  /** Đồng hồ thay được trong test. */
  now: () => Date = () => new Date();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: SystemConfigService,
    private readonly oa: ZaloOaMessageClient,
  ) {}

  private async enabled(): Promise<boolean> {
    const [wheel, quests] = await Promise.all([
      this.config.get<unknown>(EVENT_WHEEL_ENABLED_KEY, false),
      this.config.get<unknown>(EVENT_QUESTS_ENABLED_KEY, false),
    ]);
    return wheel === true && quests === true;
  }

  private async event(slug: string): Promise<SeasonalEvent | null> {
    if (!(await this.enabled())) return null;
    const event = await this.prisma.seasonalEvent.findUnique({ where: { slug } });
    return event && event.isActive ? event : null;
  }

  private async openEvent(slug: string): Promise<SeasonalEvent> {
    const event = await this.event(slug);
    if (!event) throw new NotFoundException(QM.closed);
    const now = this.now();
    if (!(event.startsAt <= now && now < event.endsAt)) throw new BadRequestException(QM.closed);
    return event;
  }

  async settings(eventId: string): Promise<QuestSettingsView> {
    const row = await this.prisma.seasonalEventQuestSettings.findUnique({ where: { eventId } });
    if (!row) return { ...DEFAULT_QUEST_SETTINGS };
    const { eventId: _e, updatedAt: _u, ...rest } = row;
    return rest;
  }

  private quests(eventId: string): Promise<SeasonalEventQuest[]> {
    return this.prisma.seasonalEventQuest.findMany({
      where: { eventId, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
  }

  private async participant(event: SeasonalEvent, userId: string): Promise<{ zaloId: string | null }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true, phoneVerifiedAt: true, zaloId: true, isBlocked: true },
    });
    // Zalo trước SĐT: màn nhận ra NEED_ZALO và hiện nút nối, còn lỗi tài khoản chưa đủ điều kiện chỉ là câu chữ.
    if (user && !user.isBlocked) assertZaloAccount(parseEventConfig(event.configJson).requireZalo, user.zaloId);
    if (!user || user.isBlocked || !isRealUser(user)) throw new BadRequestException(QM.needPhone);
    return { zaloId: user.zaloId };
  }

  /** Dòng sổ lượt của module này trong ngày (giờ VN) chứa `at`. */
  private todayRows(db: Tx | PrismaService, eventId: string, userId: string, at: Date) {
    const { start, end } = vnDayRange(at);
    return db.seasonalEventTicketLedger.findMany({
      where: { eventId, userId, reason: { startsWith: BONUS_REASON_PREFIX }, createdAt: { gte: start, lt: end } },
      select: { delta: true, reason: true },
    });
  }

  /**
   * Cấp lượt trong transaction đang giữ khoá người dùng của vòng quay: cắt theo trần ngày, khoá idempotency chặn cấp hai lần.
   * Trả số lượt đã cấp (0 khi hết trần hoặc khoá đã có).
   */
  private async grant(
    tx: Tx,
    event: SeasonalEvent,
    caps: QuestSettingsView,
    userId: string,
    g: { reason: string; key: string; tickets: number; verified: boolean },
  ): Promise<number> {
    const usage = usageOf(await this.todayRows(tx, event.id, userId, this.now()));
    const give = Math.min(g.tickets, bonusRoom(usage, caps, g.verified));
    if (give <= 0) return 0;
    const { count } = await tx.seasonalEventTicketLedger.createMany({
      // createdAt theo cùng đồng hồ đã dùng để tính trần ngày: dòng cấp lúc 23:59:59 không rơi sang ngày sau.
      data: [{ eventId: event.id, userId, delta: give, reason: g.reason, idempotencyKey: g.key, createdAt: this.now() }],
      skipDuplicates: true,
    });
    return count === 1 ? give : 0;
  }

  /**
   * Cùng khoá với quay, nhận nhiệm vụ và trả đơn của module vòng quay: số dư và trần ngày đọc dưới khoá này.
   * Gộp tài khoản cũng giữ khoá này, nên yêu cầu xếp hàng sau lần gộp phải xem lại: lượt ghi vào tài khoản đã đóng không tới tay khách
   * và đích không biết là đã nhận.
   */
  private async lock(tx: Tx, userId: string): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`event-wheel:user:${userId}`}, 0))`;
    const user = await tx.user.findUnique({ where: { id: userId }, select: { mergedIntoId: true } });
    if (!user || user.mergedIntoId) throw new BadRequestException(QM.needPhone);
  }

  /** Mọi phần đã nhận trong sự kiện, kể cả phần theo từ tài khoản đã gộp vào khách này. Đi index (eventId, userId). */
  private async claims(db: Tx | PrismaService, eventId: string, userId: string) {
    return claimsOf(
      await db.seasonalEventTicketLedger.findMany({
        where: { eventId, userId, reason: { startsWith: BONUS_REASON_PREFIX } },
        select: { idempotencyKey: true },
      }),
    );
  }

  /** Bài đố trong ngày: của chính khách, trừ khi lượt hôm nay đến từ bài của tài khoản đã gộp vào khách này. */
  private async quizAttempt(db: Tx | PrismaService, eventId: string, userId: string, day: string) {
    const of = (id: string) =>
      db.seasonalEventQuizAttempt.findUnique({ where: { eventId_userId_dayKey: { eventId, userId: id, dayKey: day } } });
    const own = await of(userId);
    if (own && own.ticketsGranted > 0) return own;
    const owner = (await this.claims(db, eventId, userId)).quizOwner(day);
    return owner && owner !== userId ? ((await of(owner)) ?? own) : own;
  }

  // ---------- màn khách ----------

  async view(slug: string, userId: string | null) {
    const event = await this.event(slug);
    if (!event) return { enabled: false as const };
    const now = this.now();
    const [cfg, quests] = await Promise.all([this.settings(event.id), this.quests(event.id)]);
    const base = {
      enabled: true as const,
      open: event.startsAt <= now && now < event.endsAt,
      dailyBonusCap: cfg.dailyBonusCap,
      quiz: { enabled: cfg.quizEnabled, perDay: cfg.quizPerDay, passScore: cfg.quizPassScore, tickets: cfg.quizTickets },
      game: { enabled: cfg.gameEnabled, seconds: cfg.gameSeconds, passScore: cfg.gamePassScore, tickets: cfg.gameTickets },
    };
    const list = quests.map((q) => ({
      id: q.id,
      kind: q.kind,
      platform: q.platform,
      title: q.title,
      url: q.url,
      reward: q.ticketsReward,
      period: q.period,
      max: q.maxPerPeriod,
      verify: verifyOf(q.kind),
    }));
    if (!userId) return { ...base, quests: list.map((q) => ({ ...q, done: 0, openedAt: null, waitMs: null })), me: null };
    const day = vnDayKey(now);
    const [rows, opens, claims, attempt] = await Promise.all([
      this.todayRows(this.prisma, event.id, userId, now),
      this.prisma.seasonalEventQuestOpen.findMany({
        where: { eventId: event.id, userId, periodKey: { in: ['ONCE', day] } },
        select: { questId: true, periodKey: true, createdAt: true },
      }),
      this.claims(this.prisma, event.id, userId),
      this.quizAttempt(this.prisma, event.id, userId, day),
    ]);
    const usage = usageOf(rows);
    return {
      ...base,
      quests: list.map((q) => {
        const pk = periodKeyOf(q.period, now);
        const opened = opens.find((o) => o.questId === q.id && o.periodKey === pk);
        return {
          ...q,
          // Hai tài khoản cùng nhận rồi gộp thì tổng vượt mức: màn không hiện "2/1".
          done: Math.min(q.max, claims.questTimes(q.id, pk)),
          openedAt: opened ? opened.createdAt.toISOString() : null,
          waitMs: opened ? Math.max(0, opened.createdAt.getTime() + OPEN_MIN_WAIT_MS - now.getTime()) : null,
        };
      }),
      me: {
        usedToday: usage.usedToday,
        roomToday: bonusRoom(usage, cfg, true),
        quizToday: attempt && { score: attempt.score, passed: attempt.passed, ticketsGranted: attempt.ticketsGranted },
        gameWonToday: claims.gameWon(day),
      },
    };
  }

  async openQuest(slug: string, questId: string, userId: string) {
    const event = await this.openEvent(slug);
    const quest = await this.prisma.seasonalEventQuest.findFirst({ where: { id: questId, eventId: event.id, isActive: true } });
    if (!quest || !quest.url) throw new NotFoundException(QM.notFound);
    await this.participant(event, userId);
    // skipDuplicates: bấm lại trong cùng kỳ không dời mốc bắt đầu.
    await this.prisma.seasonalEventQuestOpen.createMany({
      data: [{ eventId: event.id, userId, questId, periodKey: periodKeyOf(quest.period, this.now()), createdAt: this.now() }],
      skipDuplicates: true,
    });
    return this.view(slug, userId);
  }

  /** FOLLOWER/NOT_FOLLOWER khi máy chủ đọc được trạng thái thật; UNKNOWN khi không biết id OA của khách hay API không trả rõ. */
  private async oaFollow(zaloId: string | null): Promise<'FOLLOWER' | 'NOT_FOLLOWER' | 'UNKNOWN'> {
    if (!isZaloAccountId(zaloId)) return 'UNKNOWN';
    const hook = await this.prisma.zaloOaFollower.findUnique({ where: { appUserId: zaloId } });
    let oaUserId = hook?.oaUserId ?? null;
    if (!oaUserId) {
      const msg = await this.prisma.oaInboundMessage.findFirst({
        where: { rawPayload: { path: ['user_id_by_app'], equals: zaloId } },
        orderBy: { createdAt: 'desc' },
        select: { zaloUserId: true },
      });
      oaUserId = msg?.zaloUserId ?? null;
    }
    if (!oaUserId) return 'UNKNOWN';
    const live = await this.oa.followerStatus(oaUserId);
    if (live !== 'UNKNOWN') return live;
    // API không trả rõ (chưa có token, lỗi mạng): tin webhook follow, nhưng webhook unfollow thì không coi là đã xác minh.
    return hook?.followed ? 'FOLLOWER' : 'UNKNOWN';
  }

  async claimQuest(slug: string, questId: string, userId: string) {
    const event = await this.openEvent(slug);
    const quest = await this.prisma.seasonalEventQuest.findFirst({ where: { id: questId, eventId: event.id, isActive: true } });
    if (!quest) throw new NotFoundException(QM.notFound);
    const { zaloId } = await this.participant(event, userId);
    const cfg = await this.settings(event.id);
    const now = this.now();
    const pk = periodKeyOf(quest.period, now);
    // Gọi API OA ngoài transaction: không giữ khoá người dùng trong lúc chờ mạng.
    const follow = quest.kind === 'ZALO_OA' ? await this.oaFollow(zaloId) : 'UNKNOWN';
    if (follow === 'NOT_FOLLOWER') throw new BadRequestException(QM.notFollower);

    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, userId);
      let verified: boolean;
      let allowed = quest.maxPerPeriod;
      if (quest.kind === 'INVITE') {
        verified = true;
        allowed = Math.min(allowed, await this.qualifiedFriends(tx, event, userId));
        if (allowed < 1) throw new BadRequestException(QM.noFriend);
      } else if (quest.kind === 'SHARE_WIN') {
        verified = false;
        const spun = await tx.seasonalEventSpin.count({ where: { eventId: event.id, userId } });
        if (spun < 1) throw new BadRequestException(QM.needSpin);
      } else if (quest.kind === 'ZALO_OA' && follow === 'FOLLOWER') {
        verified = true;
      } else {
        verified = false;
        const opened = await tx.seasonalEventQuestOpen.findFirst({
          where: { eventId: event.id, userId, questId, periodKey: pk },
          select: { createdAt: true },
        });
        if (!opened) throw new BadRequestException(QM.openFirst);
        if (now.getTime() - opened.createdAt.getTime() < OPEN_MIN_WAIT_MS) throw new BadRequestException(QM.tooFast);
      }
      const prefix = `xq:${event.id}:${userId}:${questId}:${pk}:`;
      // Tổng gồm cả phần theo từ tài khoản đã gộp, luôn ≥ số thứ tự lớn nhất trong khoá của chính khách: khoá lần kế không trùng khoá cũ.
      const done = (await this.claims(tx, event.id, userId)).questTimes(questId, pk);
      if (done >= allowed) throw new BadRequestException(QM.done);
      const reason = questReason(questId, verified);
      let granted = 0;
      // Khoá theo số thứ tự lần nhận trong kỳ: bấm đúp chỉ chèn được một dòng cho mỗi lần.
      for (let n = done + 1; n <= allowed; n++) {
        const got = await this.grant(tx, event, cfg, userId, { reason, key: `${prefix}${n}`, tickets: quest.ticketsReward, verified });
        if (got === 0) break;
        granted += got;
      }
      if (granted === 0) throw new BadRequestException(QM.capToday);
    });
    return this.view(slug, userId);
  }

  /** Bạn được mời: đăng ký trong mùa, là người dùng thật và đã quay ít nhất một lần trong sự kiện này. */
  private async qualifiedFriends(tx: Tx, event: SeasonalEvent, userId: string): Promise<number> {
    const friends = await tx.user.findMany({
      where: { referredById: userId, createdAt: { gte: event.startsAt, lt: event.endsAt } },
      select: { id: true, phone: true, zaloId: true, phoneVerifiedAt: true, isBlocked: true },
    });
    const real = friends.filter((f) => !f.isBlocked && isRealUser(f)).map((f) => f.id);
    if (real.length === 0) return 0;
    const spun = await tx.seasonalEventSpin.findMany({
      where: { eventId: event.id, userId: { in: real } },
      select: { userId: true },
    });
    return new Set(spun.map((s) => s.userId)).size;
  }

  // ---------- đố vui ----------

  private quizSeed(eventId: string, userId: string, day: string): string {
    return `${eventId}:${userId}:${day}`;
  }

  private async quizQuestionIds(event: SeasonalEvent, userId: string, day: string, perDay: number): Promise<string[]> {
    const past = await this.prisma.seasonalEventQuizAttempt.findMany({
      where: { eventId: event.id, userId, dayKey: { not: day } },
      select: { questionIds: true },
    });
    const seen = new Set(past.flatMap((p) => p.questionIds));
    return dailyQuestions(this.quizSeed(event.id, userId, day), perDay, seen).map((q) => q.id);
  }

  async quiz(slug: string, userId: string) {
    const event = await this.openEvent(slug);
    const cfg = await this.settings(event.id);
    if (!cfg.quizEnabled) throw new BadRequestException(QM.quizOff);
    await this.participant(event, userId);
    const day = vnDayKey(this.now());
    const attempt = await this.quizAttempt(this.prisma, event.id, userId, day);
    if (attempt) return this.quizResult(attempt, cfg);
    const ids = await this.quizQuestionIds(event, userId, day, cfg.quizPerDay);
    return {
      done: false as const,
      passScore: cfg.quizPassScore,
      tickets: cfg.quizTickets,
      questions: publicQuestions(ids, this.quizSeed(event.id, userId, day)),
    };
  }

  private quizResult(
    a: {
      eventId: string;
      userId: string;
      dayKey: string;
      questionIds: string[];
      answers: number[];
      score: number;
      passed: boolean;
      ticketsGranted: number;
    },
    cfg: QuestSettingsView,
  ) {
    const { review } = scoreQuiz(a.questionIds, a.answers, this.quizSeed(a.eventId, a.userId, a.dayKey));
    return {
      done: true as const,
      passScore: cfg.quizPassScore,
      score: a.score,
      passed: a.passed,
      ticketsGranted: a.ticketsGranted,
      questions: undefined,
      review,
    };
  }

  async submitQuiz(slug: string, userId: string, answers: (number | null)[], questionIds?: string[]) {
    const event = await this.openEvent(slug);
    const cfg = await this.settings(event.id);
    if (!cfg.quizEnabled) throw new BadRequestException(QM.quizOff);
    await this.participant(event, userId);
    const day = vnDayKey(this.now());
    const ids = await this.quizQuestionIds(event, userId, day, cfg.quizPerDay);
    // Bộ câu hay thứ tự đáp án đổi giữa lúc tải và lúc nộp (qua nửa đêm, admin đổi số câu, trang mở từ bản chưa xáo): không chấm theo
    // thứ khách chưa thấy.
    if (questionIds && questionIds.join('|') !== ids.map(shownQuestionId).join('|')) throw new ConflictException(QM.quizStale);
    const seed = this.quizSeed(event.id, userId, day);
    const picked = bankAnswers(ids, answers, seed);
    const { score } = scoreQuiz(ids, picked, seed);
    const passed = score >= cfg.quizPassScore;
    const saved = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, userId);
      const prior = await this.quizAttempt(tx, event.id, userId, day);
      // Nộp lại trả bài đã chấm: không chấm lại, không cấp thêm.
      if (prior) return prior;
      const ticketsGranted = passed
        ? await this.grant(tx, event, cfg, userId, {
            reason: QUIZ_REASON,
            key: `xquiz:${event.id}:${userId}:${day}`,
            tickets: cfg.quizTickets,
            verified: true,
          })
        : 0;
      return tx.seasonalEventQuizAttempt.create({
        data: {
          eventId: event.id,
          userId,
          dayKey: day,
          questionIds: ids,
          answers: picked,
          score,
          passed,
          ticketsGranted,
        },
      });
    });
    return this.quizResult(saved, cfg);
  }

  // ---------- Phân loại rác ----------

  async startGame(slug: string, userId: string) {
    const event = await this.openEvent(slug);
    const cfg = await this.settings(event.id);
    if (!cfg.gameEnabled) throw new BadRequestException(QM.gameOff);
    await this.participant(event, userId);
    const day = vnDayKey(this.now());
    const run = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, userId);
      const played = await tx.seasonalEventGameRun.count({ where: { eventId: event.id, userId, dayKey: day } });
      if (played >= GAME_RUNS_PER_DAY) throw new BadRequestException(QM.tooManyRuns);
      return tx.seasonalEventGameRun.create({
        data: { eventId: event.id, userId, dayKey: day, seed: randomUUID(), startedAt: this.now() },
      });
    });
    return {
      runId: run.id,
      seconds: cfg.gameSeconds,
      passScore: cfg.gamePassScore,
      items: runItems(run.seed).map(publicItem),
    };
  }

  async finishGame(slug: string, userId: string, runId: string, answers: string[]) {
    const event = await this.openEvent(slug);
    const cfg = await this.settings(event.id);
    if (!cfg.gameEnabled) throw new BadRequestException(QM.gameOff);
    await this.participant(event, userId);
    const run = await this.prisma.seasonalEventGameRun.findFirst({ where: { id: runId, eventId: event.id, userId } });
    if (!run) throw new NotFoundException(QM.notFound);
    if (run.finishedAt) throw new BadRequestException(QM.runDone);
    const now = this.now();
    const verdict = judgeRun(run.seed, answers, now.getTime() - run.startedAt.getTime(), cfg.gameSeconds);
    const passed = verdict.ok && verdict.score >= cfg.gamePassScore;
    const day = vnDayKey(now);
    const ticketsGranted = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, userId);
      // Chỉ một lần nộp mỗi ván: điều kiện finishedAt null nằm trong câu UPDATE.
      const { count } = await tx.seasonalEventGameRun.updateMany({
        where: { id: run.id, finishedAt: null },
        data: { finishedAt: now, score: verdict.ok ? verdict.score : null, passed },
      });
      if (count !== 1) throw new BadRequestException(QM.runDone);
      if (!passed || (await this.claims(tx, event.id, userId)).gameWon(day)) return 0;
      const got = await this.grant(tx, event, cfg, userId, {
        reason: GAME_REASON,
        key: `xgame:${event.id}:${userId}:${day}`,
        tickets: cfg.gameTickets,
        verified: true,
      });
      if (got > 0) await tx.seasonalEventGameRun.updateMany({ where: { id: run.id }, data: { ticketsGranted: got } });
      return got;
    });
    if (!verdict.ok) return { passed: false, score: 0, ticketsGranted: 0, message: RUN_FAIL_TEXT[verdict.reason]!, review: [] };
    return {
      passed,
      score: verdict.score,
      correct: verdict.correct,
      wrong: verdict.wrong,
      passScore: cfg.gamePassScore,
      ticketsGranted,
      message: '',
      review: verdict.review,
    };
  }
}
