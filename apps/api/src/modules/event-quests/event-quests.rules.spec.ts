import { ECO_QUIZ_BANK } from './eco-quiz-bank';
import { bankAnswers, dailyQuestions, scoreQuiz } from './eco-quiz';
import { bonusRoom, claimsOf, periodKeyOf, usageOf, vnDayKey, vnDayRange } from './event-quests.rules';
import { judgeRun, runItems, SORT_BINS, SORT_ITEMS } from './sort-game';

describe('ngân hàng đố vui', () => {
  it('đủ 40 câu, id không trùng, 4 đáp án khác nhau, đáp án đúng hợp lệ, giải thích ngắn', () => {
    expect(ECO_QUIZ_BANK).toHaveLength(40);
    expect(new Set(ECO_QUIZ_BANK.map((q) => q.id)).size).toBe(40);
    for (const q of ECO_QUIZ_BANK) {
      expect(new Set(q.options).size).toBe(4);
      expect(q.correct).toBeGreaterThanOrEqual(0);
      expect(q.correct).toBeLessThan(4);
      expect(q.explanation.length).toBeLessThanOrEqual(160);
      expect(q.question.trim()).not.toBe('');
    }
  });

  it('đáp án đúng không dồn vào một vị trí (khách không đoán được bằng cách chọn mãi một ô)', () => {
    const counts = [0, 0, 0, 0];
    for (const q of ECO_QUIZ_BANK) counts[q.correct]!++;
    expect(Math.max(...counts)).toBeLessThanOrEqual(20);
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(5);
  });

  it('chọn câu cố định theo seed, không trùng trong một bài', () => {
    const a = dailyQuestions('e:u:2026-12-22', 5, new Set());
    expect(dailyQuestions('e:u:2026-12-22', 5, new Set()).map((q) => q.id)).toEqual(a.map((q) => q.id));
    expect(new Set(a.map((q) => q.id)).size).toBe(5);
    expect(dailyQuestions('e:u:2026-12-23', 5, new Set()).map((q) => q.id)).not.toEqual(a.map((q) => q.id));
  });

  it('chấm: câu bỏ trống hoặc chỉ số lạ là sai', () => {
    const ids = ECO_QUIZ_BANK.slice(0, 3).map((q) => q.id);
    const right = ECO_QUIZ_BANK.slice(0, 3).map((q) => q.correct as number);
    const shownRight = scoreQuiz(ids, right, 's').review.map((r) => r.correct);
    const score = (shown: (number | null)[]) => scoreQuiz(ids, bankAnswers(ids, shown, 's'), 's').score;
    expect(scoreQuiz(ids, right, 's').score).toBe(3);
    expect(score(shownRight)).toBe(3);
    expect(score([shownRight[0]!, null, 9])).toBe(1);
    expect(score([shownRight[0]!, 1.5, -1])).toBe(1);
    expect(score([])).toBe(0);
    expect(score([...shownRight, 0, 0])).toBe(3);
  });
});

describe('ngày giờ Việt Nam và trần lượt', () => {
  it('17:00 UTC là 00:00 hôm sau ở Việt Nam', () => {
    expect(vnDayKey(new Date('2026-12-21T16:59:59.999Z'))).toBe('2026-12-21');
    expect(vnDayKey(new Date('2026-12-21T17:00:00.000Z'))).toBe('2026-12-22');
    expect(vnDayRange(new Date('2026-12-22T03:00:00.000Z')).start.toISOString()).toBe('2026-12-21T17:00:00.000Z');
    expect(periodKeyOf('ONCE', new Date())).toBe('ONCE');
  });

  it('lượt chưa xác minh bị cắt theo trần riêng, lượt đã xác minh chỉ theo trần tổng', () => {
    const usage = usageOf([
      { delta: 1, reason: 'X:Q:a:u' },
      { delta: 1, reason: 'X:Q:b:u' },
      { delta: 5, reason: 'M:ORDER_199K' },
      { delta: -1, reason: 'SPIN' },
    ]);
    expect(usage).toEqual({ usedToday: 2, unverifiedToday: 2 });
    expect(bonusRoom(usage, { dailyBonusCap: 3, unverifiedDailyCap: 2 }, false)).toBe(0);
    expect(bonusRoom(usage, { dailyBonusCap: 3, unverifiedDailyCap: 2 }, true)).toBe(1);
    expect(bonusRoom(usage, { dailyBonusCap: 1, unverifiedDailyCap: 5 }, true)).toBe(0);
  });
});

describe('phần đã nhận đọc từ khoá sổ lượt', () => {
  const claims = claimsOf(
    [
      'xq:e1:cu:q1:ONCE:1',
      'xq:e1:moi:q1:ONCE:1',
      'xq:e1:cu:q2:2026-12-22:1',
      'xquiz:e1:cu:2026-12-22',
      'xgame:e1:cu:2026-12-22',
      'm:e1:moi:q1:ONCE',
      'khoá lạ',
    ].map((idempotencyKey) => ({ idempotencyKey })),
  );

  it('tính cả dòng mang id tài khoản đã gộp, đúng nhiệm vụ và đúng kỳ', () => {
    expect(claims.questTimes('q1', 'ONCE')).toBe(2);
    expect(claims.questTimes('q2', '2026-12-22')).toBe(1);
    expect(claims.questTimes('q2', '2026-12-23')).toBe(0);
    expect(claims.quizOwner('2026-12-22')).toBe('cu');
    expect(claims.quizOwner('2026-12-23')).toBeUndefined();
    expect(claims.gameWon('2026-12-22')).toBe(true);
    expect(claims.gameWon('2026-12-23')).toBe(false);
  });
});

describe('Phân loại rác', () => {
  it('mỗi thùng có món, id không trùng', () => {
    expect(new Set(SORT_ITEMS.map((i) => i.id)).size).toBe(SORT_ITEMS.length);
    for (const bin of SORT_BINS) expect(SORT_ITEMS.some((i) => i.bin === bin)).toBe(true);
  });

  it('dãy món sinh lại đúng từ seed', () => {
    expect(runItems('s1').map((i) => i.id)).toEqual(runItems('s1').map((i) => i.id));
    expect(runItems('s1').map((i) => i.id)).not.toEqual(runItems('s2').map((i) => i.id));
  });

  it('chặn nộp sớm, nộp quá trễ, chạm nhanh hơn người, thùng lạ', () => {
    const right = runItems('s').map((i) => i.bin);
    expect(judgeRun('s', right.slice(0, 10), 20_000, 40)).toEqual({ ok: false, reason: 'too_early' });
    expect(judgeRun('s', right.slice(0, 10), 70_000, 40)).toEqual({ ok: false, reason: 'too_late' });
    expect(judgeRun('s', right.slice(0, 90), 30_000, 30)).toEqual({ ok: false, reason: 'too_fast' });
    expect(judgeRun('s', right.slice(0, 70), 30_000, 30)).toMatchObject({ ok: true, score: 70 });
    expect(judgeRun('s', ['nope'], 40_000, 40)).toEqual({ ok: false, reason: 'bad_bin' });
    expect(judgeRun('s', right.slice(0, 15), 40_500, 40)).toMatchObject({ ok: true, score: 15, wrong: 0 });
  });
});
