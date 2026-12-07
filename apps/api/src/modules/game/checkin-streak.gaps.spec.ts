import { canRepairStreak, planCheckInSeeds, projectCheckIn, streakCycleDay } from './checkin-streak';
import { configInt, streak7Seeds } from './game.constants';

/**
 * P-T-TG-GAME-2: biên mà checkin-streak.spec.ts chưa chốt: canRepairStreak (tiêu 💧 hồi sinh chuỗi), chuỗi 0, ranh giới ngưỡng quay lại, quà lần đầu cùng mốc chuỗi,
 * cấu hình ghi đè/hỏng, thứ tự ghi chú. Chuỗi điểm danh quyết định 💧 và Điểm Xanh nên lệch một ngày là cộng sai. Fixture tự dựng.
 */
const TODAY = '2026-10-28';
const at = (key: string, time = '05:00:00') => new Date(`${key}T${time}Z`); // 12:00 giờ VN
const p = (lastKey: string | null, streakDays: number, streakFreezes = 0) => ({ lastCheckInAt: lastKey ? at(lastKey) : null, streakDays, streakFreezes });
const cfg = (map: Record<string, unknown>) => ({ get: jest.fn(async (k: string, def: unknown) => (k in map ? map[k] : def)) }) as never;

describe('projectCheckIn — biên', () => {
  it('đã điểm danh hôm nay với chuỗi 0 (dữ liệu cũ): streakDays kẹp tối thiểu 1 nhưng aliveStreak giữ 0', () => {
    expect(projectCheckIn(p(TODAY, 0), TODAY)).toEqual({ doneToday: true, gapDays: 0, streakDays: 1, usesFreeze: false, aliveStreak: 0 });
  });

  it('lỡ đúng 2 ngày: có 1 vé thì giữ chuỗi và tiêu vé; vé 0 thì về 1; lỡ 3 ngày dù nhiều vé cũng về 1', () => {
    expect(projectCheckIn(p('2026-10-26', 5, 1), TODAY)).toMatchObject({ gapDays: 2, streakDays: 6, usesFreeze: true, aliveStreak: 5 });
    expect(projectCheckIn(p('2026-10-26', 5, 0), TODAY)).toMatchObject({ gapDays: 2, streakDays: 1, usesFreeze: false, aliveStreak: 0 });
    expect(projectCheckIn(p('2026-10-25', 5, 9), TODAY)).toMatchObject({ gapDays: 3, streakDays: 1, usesFreeze: false, aliveStreak: 0 });
  });

  it('qua tháng và qua năm: gap tính theo lịch, không lệch', () => {
    expect(projectCheckIn(p('2026-09-30', 4), '2026-10-01')).toMatchObject({ gapDays: 1, streakDays: 5 });
    expect(projectCheckIn(p('2026-12-31', 4), '2027-01-01')).toMatchObject({ gapDays: 1, streakDays: 5 });
    expect(projectCheckIn(p('2028-02-28', 4), '2028-03-01')).toMatchObject({ gapDays: 2 });
  });

  it('mốc giờ VN: 00:00 VN hôm nay (17:00Z hôm qua UTC) là hôm nay; 23:59 VN hôm qua (16:59Z) là hôm qua', () => {
    const justToday = { lastCheckInAt: new Date('2026-10-27T17:00:00Z'), streakDays: 3, streakFreezes: 0 };
    expect(projectCheckIn(justToday, TODAY).doneToday).toBe(true);
    const justYesterday = { lastCheckInAt: new Date('2026-10-27T16:59:00Z'), streakDays: 3, streakFreezes: 0 };
    expect(projectCheckIn(justYesterday, TODAY)).toMatchObject({ doneToday: false, gapDays: 1 });
  });

  it('p null hoặc lastCheckInAt null: như chưa từng, không ném', () => {
    expect(projectCheckIn(null, TODAY)).toEqual({ doneToday: false, gapDays: null, streakDays: 1, usesFreeze: false, aliveStreak: 0 });
    expect(projectCheckIn(p(null, 9, 3), TODAY).gapDays).toBeNull();
  });
});

describe('canRepairStreak — còn hồi sinh được chuỗi vừa mất không', () => {
  it('chưa từng điểm danh, đã xong hôm nay, lỡ 1 ngày: được', () => {
    expect(canRepairStreak(null, TODAY)).toBe(true);
    expect(canRepairStreak(p(TODAY, 3), TODAY)).toBe(true);
    expect(canRepairStreak(p('2026-10-27', 3), TODAY)).toBe(true);
  });

  it('lỡ 2 ngày: chỉ khi còn vé giữ lửa; lỡ 3 ngày trở lên: không (kể cả nhiều vé)', () => {
    expect(canRepairStreak(p('2026-10-26', 3, 1), TODAY)).toBe(true);
    expect(canRepairStreak(p('2026-10-26', 3, 0), TODAY)).toBe(false);
    expect(canRepairStreak(p('2026-10-25', 3, 5), TODAY)).toBe(false);
  });
});

describe('streakCycleDay — biên', () => {
  it('chuỗi 0 hoặc âm kẹp về ngày 1; 14 là ngày 7; 15 quay về ngày 1', () => {
    expect(streakCycleDay(0)).toBe(1);
    expect(streakCycleDay(-4)).toBe(1);
    expect(streakCycleDay(14)).toBe(7);
    expect(streakCycleDay(15)).toBe(1);
  });
});

describe('planCheckInSeeds — cấu hình và thứ tự', () => {
  it('cấu hình ghi đè phần gốc, mốc chuỗi 7, quà đầu tiên, ngưỡng và quà quay lại', async () => {
    const c = cfg({ 'game.daily_login_seeds': 3, 'game.streak_7_bonus': { seeds: 8 }, 'game.first_checkin_bonus': 7, 'game.comeback_gap_days': 3, 'game.comeback_seeds': 11 });
    expect((await planCheckInSeeds(c, { first: false, gapDays: 1, streakDays: 7 })).seeds).toBe(3 + 8);
    expect((await planCheckInSeeds(c, { first: true, gapDays: null, streakDays: 1 })).seeds).toBe(3 + 7);
    expect((await planCheckInSeeds(c, { first: false, gapDays: 3, streakDays: 1 })).seeds).toBe(3 + 11);
    expect((await planCheckInSeeds(c, { first: false, gapDays: 2, streakDays: 1 })).seeds).toBe(3);
  });

  it('quà đầu tiên bằng 0 hoặc quà quay lại bằng 0: tắt, không có ghi chú', async () => {
    const off = cfg({ 'game.first_checkin_bonus': 0, 'game.comeback_seeds': 0 });
    expect(await planCheckInSeeds(off, { first: true, gapDays: null, streakDays: 1 })).toEqual({ seeds: 10, notes: [], bonuses: [] });
    expect(await planCheckInSeeds(off, { first: false, gapDays: 30, streakDays: 1 })).toEqual({ seeds: 10, notes: [], bonuses: [] });
  });

  it('lần đầu + chuỗi 3: cộng cả hai; ghi chú theo thứ tự mốc chuỗi rồi quà đầu; bonuses khớp', async () => {
    const out = await planCheckInSeeds(cfg({}), { first: true, gapDays: null, streakDays: 3 });
    expect(out.seeds).toBe(10 + 5 + 50);
    expect(out.notes).toEqual(['+5 💧 chuỗi 3 ngày!', '+50 💧 quà điểm danh đầu tiên!']);
    expect(out.bonuses).toEqual([{ seeds: 5, label: 'chuỗi 3 ngày' }, { seeds: 50, label: 'quà điểm danh đầu tiên' }]);
  });

  it('quay lại + chuỗi 7: lời chào quay lại đứng ĐẦU danh sách ghi chú và bonuses; tổng gồm cả hai khoản', async () => {
    const out = await planCheckInSeeds(cfg({}), { first: false, gapDays: 10, streakDays: 7 });
    expect(out.seeds).toBe(10 + 20 + 60);
    expect(out.notes[0]).toBe('Chào mừng bạn quay lại! +60 💧');
    expect(out.bonuses[0]).toEqual({ seeds: 60, label: 'quà quay lại' });
    expect(out.bonuses).toHaveLength(2);
  });

  it('mốc 7 thắng mốc 3 (chuỗi 21 là bội của cả hai): chỉ cộng mốc 7; chuỗi 6 là mốc 3, chuỗi 9 là mốc 3', async () => {
    expect((await planCheckInSeeds(cfg({}), { first: false, gapDays: 1, streakDays: 21 })).bonuses).toEqual([{ seeds: 20, label: 'chuỗi 7 ngày' }]);
    for (const streakDays of [6, 9]) expect((await planCheckInSeeds(cfg({}), { first: false, gapDays: 1, streakDays })).seeds).toBe(15);
  });

  it('không phải lần đầu mà chưa biết khoảng cách (gapDays null): chỉ phần gốc và mốc chuỗi, không quà quay lại', async () => {
    expect(await planCheckInSeeds(cfg({}), { first: false, gapDays: null, streakDays: 1 })).toEqual({ seeds: 10, notes: [], bonuses: [] });
  });

  it('cấu hình hỏng (chuỗi chữ, âm, NaN) rơi về mặc định', async () => {
    const bad = cfg({ 'game.daily_login_seeds': 'abc', 'game.streak_7_bonus': { seeds: -5 }, 'game.first_checkin_bonus': -1, 'game.comeback_gap_days': Number.NaN, 'game.comeback_seeds': 'x' });
    expect((await planCheckInSeeds(bad, { first: false, gapDays: 1, streakDays: 7 })).seeds).toBe(10 + 20);
    expect((await planCheckInSeeds(bad, { first: true, gapDays: null, streakDays: 1 })).seeds).toBe(10 + 50);
    expect((await planCheckInSeeds(bad, { first: false, gapDays: 7, streakDays: 1 })).seeds).toBe(10 + 60);
  });
});

describe('configInt / streak7Seeds', () => {
  // Quan sát (pool P-T4-CONFIGINT-NULL): khoá cấu hình đã lưu giá trị null qua Number(null) = 0, hợp lệ, nên KHÔNG rơi về mặc định mà thành 0 (tắt thưởng).
  // Test chốt hành vi hiện tại; nếu mã đổi sang coi null như thiếu thì ca này phải đổi.
  it('giá trị null đã lưu thành 0 (tắt quà quay lại/quà đầu tiên), không phải mặc định', async () => {
    expect(await configInt(cfg({ k: null }), 'k', 7)).toBe(0);
    expect(await planCheckInSeeds(cfg({ 'game.comeback_seeds': null }), { first: false, gapDays: 30, streakDays: 1 })).toEqual({ seeds: 10, notes: [], bonuses: [] });
  });

  it('số thực làm tròn xuống; 0 hợp lệ; âm, chữ, NaN rơi về mặc định', async () => {
    expect(await configInt(cfg({ k: 4.9 }), 'k', 1)).toBe(4);
    expect(await configInt(cfg({ k: 0 }), 'k', 1)).toBe(0);
    for (const bad of [-1, 'abc', Number.NaN, Number.POSITIVE_INFINITY]) expect(await configInt(cfg({ k: bad }), 'k', 7)).toBe(7);
    expect(await configInt(cfg({}), 'k', 7)).toBe(7);
  });

  it('streak7Seeds: object thiếu/hỏng rơi về 20; 0 hợp lệ (tắt thưởng)', async () => {
    expect(await streak7Seeds(cfg({ 'game.streak_7_bonus': { seeds: 0 } }))).toBe(0);
    expect(await streak7Seeds(cfg({ 'game.streak_7_bonus': null }))).toBe(20);
    expect(await streak7Seeds(cfg({ 'game.streak_7_bonus': {} }))).toBe(20);
    expect(await streak7Seeds(cfg({ 'game.streak_7_bonus': { seeds: 'x' } }))).toBe(20);
    expect(await streak7Seeds(cfg({ 'game.streak_7_bonus': { seeds: 12.7 } }))).toBe(12);
  });
});
