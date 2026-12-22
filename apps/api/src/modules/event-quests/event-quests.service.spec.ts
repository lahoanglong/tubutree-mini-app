import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EVENT_WHEEL_MESSAGES } from '../event-wheel/event-wheel.service';
import { ECO_QUIZ_BANK } from './eco-quiz-bank';
import { EventQuestsService } from './event-quests.service';
import { runItems } from './sort-game';

/** Bảng giả: where hỗ trợ bằng nhau, in, startsWith, gte/lt, not — đủ cho các câu truy vấn của module. */
function table<T extends Record<string, any>>(rows: T[] = [], unique?: (r: T) => string) {
  const match = (row: any, where: any = {}): boolean =>
    Object.entries(where).every(([k, v]: [string, any]) => {
      if (v && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)) {
        if ('in' in v && !v.in.includes(row[k])) return false;
        if ('startsWith' in v && !(typeof row[k] === 'string' && row[k].startsWith(v.startsWith))) return false;
        if ('gte' in v && !(row[k] >= v.gte)) return false;
        if ('lt' in v && !(row[k] < v.lt)) return false;
        if ('not' in v && row[k] === v.not) return false;
        return true;
      }
      return (row[k] ?? null) === v;
    });
  let seq = 0;
  const api = {
    rows,
    findMany: async (a: any = {}) => rows.filter((r) => match(r, a.where)).map((r) => ({ ...r })),
    findFirst: async (a: any = {}) => rows.find((r) => match(r, a.where)) ?? null,
    findUnique: async (a: any) => {
      const w = a.where;
      const vals = Object.values(w);
      const flat = vals.length === 1 && vals[0] && typeof vals[0] === 'object' && !(vals[0] instanceof Date) ? vals[0] : w;
      return rows.find((r) => match(r, flat)) ?? null;
    },
    count: async (a: any = {}) => rows.filter((r) => match(r, a.where)).length,
    create: async (a: any) => {
      const row = { id: `id${++seq}`, createdAt: new Date(), ...a.data };
      if (unique && rows.some((r) => unique(r) === unique(row))) {
        const e: any = new Error('dup');
        e.code = 'P2002';
        throw e;
      }
      rows.push(row);
      return { ...row };
    },
    createMany: async (a: any) => {
      let count = 0;
      for (const d of a.data) {
        const row = { id: `id${++seq}`, createdAt: new Date(), ...d };
        if (unique && rows.some((r) => unique(r) === unique(row))) continue;
        rows.push(row);
        count++;
      }
      return { count };
    },
    updateMany: async (a: any) => {
      const hit = rows.filter((r) => match(r, a.where));
      hit.forEach((r) => Object.assign(r, a.data));
      return { count: hit.length };
    },
    upsert: async (a: any) => {
      const found = rows.find((r) => match(r, a.where));
      if (found) return Object.assign(found, a.update);
      const row = { ...a.create };
      rows.push(row);
      return row;
    },
    deleteMany: async (a: any = {}) => {
      const keep = rows.filter((r) => !match(r, a.where));
      const n = rows.length - keep.length;
      rows.splice(0, rows.length, ...keep);
      return { count: n };
    },
  };
  return api;
}

const DAY = 86_400_000;

function world(opts: { flags?: Partial<Record<string, boolean>>; quests?: any[]; settings?: any; zaloId?: string | null; phone?: string | null; config?: object } = {}) {
  let now = new Date('2026-12-22T03:00:00.000Z'); // 10:00 giờ VN
  const event = {
    id: 'e1',
    slug: 'noel-2026',
    isActive: true,
    startsAt: new Date('2026-12-21T17:00:00.000Z'),
    endsAt: new Date('2026-12-27T17:00:00.000Z'),
    configJson: opts.config ?? {},
  };
  const quests = (opts.quests ?? []).map((q, i) => ({
    id: `q${i + 1}`,
    eventId: 'e1',
    platform: 'other',
    url: 'https://example.com/x',
    ticketsReward: 1,
    period: 'ONCE',
    maxPerPeriod: 1,
    sortOrder: i,
    isActive: true,
    title: `Q${i + 1}`,
    ...q,
  }));
  const db: any = {
    seasonalEvent: table([event]),
    seasonalEventQuest: table(quests),
    seasonalEventQuestSettings: table(opts.settings ? [{ eventId: 'e1', ...opts.settings }] : []),
    seasonalEventQuestOpen: table<any>([], (r) => `${r.eventId}|${r.userId}|${r.questId}|${r.periodKey}`),
    seasonalEventTicketLedger: table<any>([], (r) => r.idempotencyKey),
    seasonalEventSpin: table<any>([]),
    seasonalEventQuizAttempt: table<any>([], (r) => `${r.eventId}|${r.userId}|${r.dayKey}`),
    seasonalEventGameRun: table<any>([]),
    zaloOaFollower: table<any>([]),
    oaInboundMessage: table<any>([]),
    user: table<any>([
      { id: 'u1', phone: opts.phone === undefined ? '0901234567' : opts.phone, isBlocked: false, zaloId: opts.zaloId === undefined ? 'zapp1' : opts.zaloId, referredById: null, createdAt: new Date('2026-01-01') },
    ]),
    $executeRaw: async () => 0,
  };
  db.$transaction = async (fn: any) => fn(db);
  const flags: Record<string, boolean> = { 'event_wheel.enabled': true, 'event_quests.enabled': true, ...opts.flags };
  const config = { get: async (k: string, fb: unknown) => (k in flags ? flags[k] : fb) };
  const oa = { followerStatus: jest.fn(async (_id: string) => 'UNKNOWN' as 'FOLLOWER' | 'NOT_FOLLOWER' | 'UNKNOWN') };
  const svc = new EventQuestsService(db, config as any, oa as any);
  svc.now = () => now;
  const tickets = () => db.seasonalEventTicketLedger.rows.reduce((s: number, r: any) => s + r.delta, 0);
  return {
    db,
    svc,
    oa,
    tickets,
    advance: (ms: number) => (now = new Date(now.getTime() + ms)),
  };
}

const rightAnswers = (ids: string[]) => ids.map((id) => ECO_QUIZ_BANK.find((q) => q.id === id)!.correct as number);

describe('EventQuestsService', () => {
  it('cờ event_quests.enabled tắt: màn trả enabled false, nhận lượt báo không có', async () => {
    const w = world({ flags: { 'event_quests.enabled': false }, quests: [{ kind: 'SOCIAL' }] });
    await expect(w.svc.view('noel-2026', 'u1')).resolves.toEqual({ enabled: false });
    await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('cờ vòng quay tắt thì nhiệm vụ cũng tắt', async () => {
    const w = world({ flags: { 'event_wheel.enabled': false }, quests: [{ kind: 'SOCIAL' }] });
    await expect(w.svc.view('noel-2026', null)).resolves.toEqual({ enabled: false });
  });

  it('SOCIAL: phải mở link và chờ 5 giây; lượt ghi là chưa xác minh; một lần mỗi mùa', async () => {
    const w = world({ quests: [{ kind: 'SOCIAL', platform: 'tiktok' }] });
    await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toBeInstanceOf(BadRequestException);
    await w.svc.openQuest('noel-2026', 'q1', 'u1');
    await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toThrow(/chờ/i);
    w.advance(5_000);
    await w.svc.claimQuest('noel-2026', 'q1', 'u1');
    expect(w.tickets()).toBe(1);
    expect(w.db.seasonalEventTicketLedger.rows[0].reason).toBe('X:Q:q1:u');
    await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toBeInstanceOf(BadRequestException);
    w.advance(DAY);
    await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toBeInstanceOf(BadRequestException);
    expect(w.tickets()).toBe(1);
  });

  it('DAILY: sang ngày mới (giờ VN) nhận lại được sau khi mở link lại', async () => {
    const w = world({ quests: [{ kind: 'SOCIAL', period: 'DAILY' }] });
    await w.svc.openQuest('noel-2026', 'q1', 'u1');
    w.advance(6_000);
    await w.svc.claimQuest('noel-2026', 'q1', 'u1');
    w.advance(DAY);
    await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toBeInstanceOf(BadRequestException);
    await w.svc.openQuest('noel-2026', 'q1', 'u1');
    w.advance(6_000);
    await w.svc.claimQuest('noel-2026', 'q1', 'u1');
    expect(w.tickets()).toBe(2);
  });

  it('trần chưa xác minh/ngày chặn nhiệm vụ mở link, trần tổng/ngày chặn cả đố vui; ngày sau nhận tiếp', async () => {
    const w = world({
      settings: { dailyBonusCap: 3, unverifiedDailyCap: 2, quizEnabled: true, quizPerDay: 5, quizPassScore: 4, quizTickets: 2, gameEnabled: false, gameTickets: 1, gamePassScore: 12, gameSeconds: 40 },
      quests: [{ kind: 'SOCIAL' }, { kind: 'SOCIAL' }, { kind: 'SOCIAL' }],
    });
    for (const id of ['q1', 'q2', 'q3']) await w.svc.openQuest('noel-2026', id, 'u1');
    w.advance(6_000);
    await w.svc.claimQuest('noel-2026', 'q1', 'u1');
    await w.svc.claimQuest('noel-2026', 'q2', 'u1');
    await expect(w.svc.claimQuest('noel-2026', 'q3', 'u1')).rejects.toThrow(/hôm nay/i);
    expect(w.tickets()).toBe(2);
    const quiz = await w.svc.quiz('noel-2026', 'u1');
    const res = await w.svc.submitQuiz('noel-2026', 'u1', rightAnswers(quiz.questions!.map((q) => q.id)));
    expect(res.passed).toBe(true);
    expect(res.ticketsGranted).toBe(1); // còn 1 chỗ trong trần tổng 3
    expect(w.tickets()).toBe(3);
    w.advance(DAY);
    await w.svc.openQuest('noel-2026', 'q3', 'u1');
    w.advance(6_000);
    await w.svc.claimQuest('noel-2026', 'q3', 'u1');
    expect(w.tickets()).toBe(4);
  });

  it('ZALO_OA: API OA trả FOLLOWER thì nhận ngay, lượt ghi là đã xác minh', async () => {
    const w = world({ quests: [{ kind: 'ZALO_OA', platform: 'zalo' }] });
    w.db.zaloOaFollower.rows.push({ appUserId: 'zapp1', oaUserId: 'oa1', followed: true });
    w.oa.followerStatus.mockResolvedValue('FOLLOWER');
    await w.svc.claimQuest('noel-2026', 'q1', 'u1');
    expect(w.oa.followerStatus).toHaveBeenCalledWith('oa1');
    expect(w.db.seasonalEventTicketLedger.rows[0].reason).toBe('X:Q:q1:v');
  });

  it('ZALO_OA: API OA trả NOT_FOLLOWER thì không nhận dù đã mở link', async () => {
    const w = world({ quests: [{ kind: 'ZALO_OA', platform: 'zalo' }] });
    w.db.oaInboundMessage.rows.push({ zaloUserId: 'oa1', rawPayload: { user_id_by_app: 'zapp1' }, createdAt: new Date('2026-11-01') });
    w.oa.followerStatus.mockResolvedValue('NOT_FOLLOWER');
    await w.svc.openQuest('noel-2026', 'q1', 'u1');
    w.advance(6_000);
    await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toThrow(/chưa quan tâm/i);
    expect(w.tickets()).toBe(0);
  });

  it('ZALO_OA: không biết id OA (khách web) thì như mở link, ghi chưa xác minh', async () => {
    const w = world({ quests: [{ kind: 'ZALO_OA', platform: 'zalo' }], zaloId: null });
    await w.svc.openQuest('noel-2026', 'q1', 'u1');
    w.advance(6_000);
    await w.svc.claimQuest('noel-2026', 'q1', 'u1');
    expect(w.oa.followerStatus).not.toHaveBeenCalled();
    expect(w.db.seasonalEventTicketLedger.rows[0].reason).toBe('X:Q:q1:u');
  });

  it('ZALO_OA: webhook báo đã bỏ quan tâm và API không trả lời rõ thì phải mở link như kênh thường', async () => {
    const w = world({ quests: [{ kind: 'ZALO_OA', platform: 'zalo' }] });
    w.db.zaloOaFollower.rows.push({ appUserId: 'zapp1', oaUserId: 'oa1', followed: false });
    await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toBeInstanceOf(BadRequestException);
    expect(w.tickets()).toBe(0);
  });

  it('SHARE_WIN: chỉ nhận khi đã quay ít nhất một lần', async () => {
    const w = world({ quests: [{ kind: 'SHARE_WIN', url: null, period: 'DAILY' }] });
    await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toThrow(/quay/i);
    w.db.seasonalEventSpin.rows.push({ eventId: 'e1', userId: 'u1', milestoneAt: null });
    await w.svc.claimQuest('noel-2026', 'q1', 'u1');
    expect(w.db.seasonalEventTicketLedger.rows[0].reason).toBe('X:Q:q1:u');
  });

  it('INVITE: mỗi bạn mới đăng ký trong mùa và đã quay được một lần nhận, tối đa maxPerPeriod', async () => {
    const w = world({ quests: [{ kind: 'INVITE', url: null, maxPerPeriod: 2 }] });
    const friend = (id: string, spun: boolean) => {
      w.db.user.rows.push({ id, phone: `09${id}`, isBlocked: false, zaloId: null, referredById: 'u1', createdAt: new Date('2026-12-22T01:00:00.000Z') });
      if (spun) w.db.seasonalEventSpin.rows.push({ eventId: 'e1', userId: id, milestoneAt: null });
    };
    friend('f1', false);
    await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toBeInstanceOf(BadRequestException);
    friend('f2', true);
    friend('f3', true);
    friend('f4', true);
    await w.svc.claimQuest('noel-2026', 'q1', 'u1');
    expect(w.tickets()).toBe(2);
    expect(w.db.seasonalEventTicketLedger.rows.every((r: any) => r.reason === 'X:Q:q1:v')).toBe(true);
    await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('bấm nhận hai lần song song chỉ cấp một lượt', async () => {
    const w = world({ quests: [{ kind: 'SOCIAL' }] });
    await w.svc.openQuest('noel-2026', 'q1', 'u1');
    w.advance(6_000);
    await Promise.allSettled([w.svc.claimQuest('noel-2026', 'q1', 'u1'), w.svc.claimQuest('noel-2026', 'q1', 'u1')]);
    expect(w.tickets()).toBe(1);
  });

  it('sự kiện chưa mở (trước 22/12) thì không nhận được', async () => {
    const w = world({ quests: [{ kind: 'SOCIAL' }] });
    w.advance(-2 * DAY);
    await expect(w.svc.openQuest('noel-2026', 'q1', 'u1')).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('đố vui', () => {
    it('câu hỏi không lộ đáp án, cố định trong ngày', async () => {
      const w = world();
      const a = await w.svc.quiz('noel-2026', 'u1');
      expect(a.questions).toHaveLength(5);
      expect(JSON.stringify(a)).not.toMatch(/"correct"|explanation/);
      const b = await w.svc.quiz('noel-2026', 'u1');
      expect(b.questions!.map((q) => q.id)).toEqual(a.questions!.map((q) => q.id));
    });

    it('đúng 4/5 được +1 lượt; nộp lại không chấm lại, không cấp thêm', async () => {
      const w = world();
      const ids = (await w.svc.quiz('noel-2026', 'u1')).questions!.map((q) => q.id);
      const answers = rightAnswers(ids);
      answers[0] = (answers[0]! + 1) % 4;
      const r = await w.svc.submitQuiz('noel-2026', 'u1', answers);
      expect(r).toMatchObject({ score: 4, passed: true, ticketsGranted: 1 });
      expect(r.review![0]).toMatchObject({ correct: rightAnswers(ids)[0] });
      const again = await w.svc.submitQuiz('noel-2026', 'u1', rightAnswers(ids));
      expect(again).toMatchObject({ score: 4, ticketsGranted: 1 });
      expect(w.tickets()).toBe(1);
      const after = await w.svc.quiz('noel-2026', 'u1');
      expect(after.done).toBe(true);
    });

    it('đúng 3/5 không được lượt', async () => {
      const w = world();
      const ids = (await w.svc.quiz('noel-2026', 'u1')).questions!.map((q) => q.id);
      const answers = rightAnswers(ids).map((a, i) => (i < 2 ? (a + 1) % 4 : a));
      const r = await w.svc.submitQuiz('noel-2026', 'u1', answers);
      expect(r).toMatchObject({ score: 3, passed: false, ticketsGranted: 0 });
      expect(w.tickets()).toBe(0);
    });

    it('tải câu 23:59, nộp sau nửa đêm: báo tải lại, không chấm theo bộ câu ngày mới, không ghi bài', async () => {
      const w = world();
      w.advance(13 * 3_600_000 + 59 * 60_000); // 23:59 giờ VN
      const ids = (await w.svc.quiz('noel-2026', 'u1')).questions!.map((q) => q.id);
      w.advance(2 * 60_000);
      await expect(w.svc.submitQuiz('noel-2026', 'u1', rightAnswers(ids), ids)).rejects.toBeInstanceOf(ConflictException);
      expect(w.db.seasonalEventQuizAttempt.rows).toHaveLength(0);
      const fresh = (await w.svc.quiz('noel-2026', 'u1')).questions!.map((q) => q.id);
      const r = await w.svc.submitQuiz('noel-2026', 'u1', rightAnswers(fresh), fresh);
      expect(r).toMatchObject({ passed: true, ticketsGranted: 1 });
    });

    it('câu bỏ trống gửi -1, tính là sai', async () => {
      const w = world();
      const ids = (await w.svc.quiz('noel-2026', 'u1')).questions!.map((q) => q.id);
      const answers = rightAnswers(ids);
      answers[4] = -1;
      await expect(w.svc.submitQuiz('noel-2026', 'u1', answers, ids)).resolves.toMatchObject({ score: 4 });
    });

    it('ngày sau ra câu khác câu hôm trước', async () => {
      const w = world();
      const ids = (await w.svc.quiz('noel-2026', 'u1')).questions!.map((q) => q.id);
      await w.svc.submitQuiz('noel-2026', 'u1', rightAnswers(ids));
      w.advance(DAY);
      const next = (await w.svc.quiz('noel-2026', 'u1')).questions!.map((q) => q.id);
      expect(next.some((id) => ids.includes(id))).toBe(false);
    });
  });

  describe('Phân loại rác', () => {
    it('nộp trước khi hết giờ bị từ chối; đủ điểm sau 40 giây được +1 lượt, ván thứ hai trong ngày không cấp thêm', async () => {
      const w = world();
      const run = await w.svc.startGame('noel-2026', 'u1');
      expect(run.items.length).toBeGreaterThan(20);
      const seed = w.db.seasonalEventGameRun.rows[0].seed;
      const answers = runItems(seed).slice(0, 20).map((i) => i.bin);
      w.advance(10_000);
      const early = await w.svc.finishGame('noel-2026', 'u1', run.runId, answers);
      expect(early).toMatchObject({ passed: false, ticketsGranted: 0 });
      const run2 = await w.svc.startGame('noel-2026', 'u1');
      const seed2 = w.db.seasonalEventGameRun.rows[1].seed;
      w.advance(40_000);
      const ok = await w.svc.finishGame('noel-2026', 'u1', run2.runId, runItems(seed2).slice(0, 20).map((i) => i.bin));
      expect(ok).toMatchObject({ passed: true, score: 20, ticketsGranted: 1 });
      await expect(w.svc.finishGame('noel-2026', 'u1', run2.runId, [])).rejects.toBeInstanceOf(BadRequestException);
      const run3 = await w.svc.startGame('noel-2026', 'u1');
      const seed3 = w.db.seasonalEventGameRun.rows[2].seed;
      w.advance(40_000);
      const again = await w.svc.finishGame('noel-2026', 'u1', run3.runId, runItems(seed3).slice(0, 20).map((i) => i.bin));
      expect(again).toMatchObject({ passed: true, ticketsGranted: 0 });
      expect(w.tickets()).toBe(1);
    });

    it('chạm bừa: đúng trừ sai dưới ngưỡng thì không có lượt', async () => {
      const w = world();
      const run = await w.svc.startGame('noel-2026', 'u1');
      const seed = w.db.seasonalEventGameRun.rows[0].seed;
      const items = runItems(seed).slice(0, 30);
      const answers = items.map((i, n) => (n % 2 === 0 ? i.bin : i.bin === 'food' ? 'other' : 'food'));
      w.advance(40_000);
      const r = await w.svc.finishGame('noel-2026', 'u1', run.runId, answers);
      expect(r).toMatchObject({ passed: false, score: 0, ticketsGranted: 0 });
    });

    it('ván của người khác không nộp được', async () => {
      const w = world();
      w.db.user.rows.push({ id: 'u2', phone: '0907654321', isBlocked: false, zaloId: null });
      const run = await w.svc.startGame('noel-2026', 'u1');
      w.advance(40_000);
      await expect(w.svc.finishGame('noel-2026', 'u2', run.runId, [])).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  it('màn khách: liệt kê nhiệm vụ, phần trần còn lại hôm nay và cách xác minh', async () => {
    const w = world({ quests: [{ kind: 'SOCIAL', platform: 'tiktok' }, { kind: 'ZALO_OA', platform: 'zalo' }] });
    const v: any = await w.svc.view('noel-2026', 'u1');
    expect(v.enabled).toBe(true);
    expect(v.quests.map((q: any) => [q.id, q.verify])).toEqual([
      ['q1', 'link'],
      ['q2', 'zalo'],
    ]);
    expect(v.me).toMatchObject({ usedToday: 0, roomToday: 3 });
    expect(v.quiz).toMatchObject({ perDay: 5, passScore: 4 });
  });

  describe('sự kiện bắt buộc Zalo (requireZalo)', () => {
    const settings = { dailyBonusCap: 3, unverifiedDailyCap: 2, quizEnabled: true, quizPerDay: 5, quizPassScore: 4, quizTickets: 1, gameEnabled: true, gameTickets: 1, gamePassScore: 12, gameSeconds: 40 };
    const mk = (over: object = {}) => world({ config: { requireZalo: true }, zaloId: null, settings, quests: [{ kind: 'SOCIAL' }], ...over });
    const needZalo = { status: 400, response: { statusCode: 400, code: 'NEED_ZALO', message: EVENT_WHEEL_MESSAGES.needZalo } };

    it.each<[string, (w: ReturnType<typeof world>) => Promise<unknown>]>([
      ['mở link nhiệm vụ', (w) => w.svc.openQuest('noel-2026', 'q1', 'u1')],
      ['nhận lượt nhiệm vụ', (w) => w.svc.claimQuest('noel-2026', 'q1', 'u1')],
      ['tải đố vui', (w) => w.svc.quiz('noel-2026', 'u1')],
      ['nộp đố vui', (w) => w.svc.submitQuiz('noel-2026', 'u1', [0, 0, 0, 0, 0])],
      ['bắt đầu trò chơi', (w) => w.svc.startGame('noel-2026', 'u1')],
      ['nộp trò chơi', (w) => w.svc.finishGame('noel-2026', 'u1', 'run', [])],
    ])('%s: khách có SĐT chưa nối Zalo nhận cùng lỗi với vòng quay, không ghi gì', async (_name, run) => {
      const w = mk();
      await expect(run(w)).rejects.toMatchObject(needZalo);
      for (const t of ['seasonalEventTicketLedger', 'seasonalEventQuestOpen', 'seasonalEventQuizAttempt', 'seasonalEventGameRun']) {
        expect(w.db[t].rows).toHaveLength(0);
      }
    });

    it.each(['guest_ab12', 'email_ab12'])('id tự đặt %s không phải tài khoản Zalo', async (zaloId) => {
      const w = mk({ zaloId });
      w.db.user.rows[0].phoneVerifiedAt = new Date();
      await expect(w.svc.startGame('noel-2026', 'u1')).rejects.toMatchObject(needZalo);
    });

    it('thiếu cả SĐT lẫn Zalo: báo Zalo trước để màn hiện nút nối; đã có Zalo mà thiếu SĐT thì báo SĐT', async () => {
      await expect(mk({ phone: null }).svc.startGame('noel-2026', 'u1')).rejects.toMatchObject(needZalo);
      await expect(mk({ zaloId: 'email_ab12' }).svc.quiz('noel-2026', 'u1')).rejects.toMatchObject(needZalo);
      await expect(mk({ phone: null, zaloId: 'zapp1' }).svc.startGame('noel-2026', 'u1')).rejects.toThrow(/số điện thoại/);
    });

    it('lượt đã nhận trước khi sự kiện bật requireZalo còn nguyên', async () => {
      const w = mk();
      w.db.seasonalEventTicketLedger.rows.push({ eventId: 'e1', userId: 'u1', delta: 2, reason: 'X:Q:q9:u', idempotencyKey: 'cu', createdAt: new Date('2026-12-22T01:00:00.000Z') });
      await expect(w.svc.claimQuest('noel-2026', 'q1', 'u1')).rejects.toMatchObject(needZalo);
      expect(w.tickets()).toBe(2);
    });

    it('khách đã nối Zalo làm nhiệm vụ như thường', async () => {
      const w = mk({ zaloId: 'zapp1' });
      await w.svc.openQuest('noel-2026', 'q1', 'u1');
      w.advance(5_000);
      await w.svc.claimQuest('noel-2026', 'q1', 'u1');
      expect(w.tickets()).toBe(1);
    });

    it('sự kiện không bật: khách chưa nối Zalo vẫn làm và nhận lượt như cũ', async () => {
      const w = mk({ config: {} });
      await w.svc.openQuest('noel-2026', 'q1', 'u1');
      w.advance(5_000);
      await w.svc.claimQuest('noel-2026', 'q1', 'u1');
      expect(w.tickets()).toBe(1);
      await expect(w.svc.quiz('noel-2026', 'u1')).resolves.toMatchObject({ done: false });
      await expect(w.svc.startGame('noel-2026', 'u1')).resolves.toMatchObject({ seconds: 40 });
    });
  });
});
