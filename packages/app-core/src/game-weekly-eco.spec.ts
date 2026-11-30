import { describe, expect, it, vi } from 'vitest';
import {
  WEEKLY_CARE_STORAGE_KEY,
  WEEKLY_ECO_STORAGE_KEY,
  WEEKLY_RUN_REFRESH_KEY,
  addRun,
  countsForWeeklyRun,
  countsMatcherForWeeklyRun,
  longestCareRun,
  mergeRunCounts,
  parseRunCounts,
  readCareBest,
  readRunCounts,
  recordCareBest,
  recordWeeklyRun,
  weekRunCount,
  weekScanCount,
  weeklyEco,
  weeklyEcoCopy,
} from './game-weekly-eco';
import { fakeHttp } from './api/fake-http';
import { gameArcadeStatusQuery } from './queries/game';

// 2026-11-29 là Chủ nhật; giờ VN = UTC+7. Tuần này: Thứ 2 2026-11-23 tới Chủ nhật 2026-11-29.
const SUNDAY_NOON = new Date('2026-11-29T05:00:00Z');
const WED_NOON = new Date('2026-11-25T05:00:00Z');
const cell = (state: 'done' | 'missed' | 'today-open' | 'upcoming') => ({ state });

describe('weekScanCount', () => {
  it('đếm lượt quét còn hiệu lực tạo trong tuần theo giờ VN', () => {
    const claims = [
      { createdAt: '2026-11-28T02:00:00Z', state: 'CREDITED' },
      { createdAt: '2026-11-24T10:00:00Z', state: 'PENDING' },
    ];
    expect(weekScanCount(claims, SUNDAY_NOON)).toBe(2);
  });

  it('ranh giới tuần: 00:00 Thứ 2 giờ VN vào tuần mới, 23:59 Chủ nhật VN còn tuần cũ', () => {
    const lastSundayLate = { createdAt: '2026-11-22T16:59:00Z', state: 'CREDITED' }; // 23:59 CN 22/11 VN
    const mondayStart = { createdAt: '2026-11-22T17:00:00Z', state: 'CREDITED' }; // 00:00 T2 23/11 VN
    expect(weekScanCount([lastSundayLate], SUNDAY_NOON)).toBe(0);
    expect(weekScanCount([mondayStart], SUNDAY_NOON)).toBe(1);
  });

  it('bỏ lượt đã huỷ điểm, hết hạn giữ, ngày hỏng và ngày ở tương lai', () => {
    const claims = [
      { createdAt: '2026-11-27T02:00:00Z', state: 'VOIDED' },
      { createdAt: '2026-11-27T02:00:00Z', state: 'REVERSED' },
      { createdAt: '2026-11-27T02:00:00Z', state: 'LAPSED' },
      { createdAt: 'không phải ngày', state: 'CREDITED' },
      { createdAt: '2026-12-05T02:00:00Z', state: 'CREDITED' },
    ];
    expect(weekScanCount(claims, SUNDAY_NOON)).toBe(0);
  });

  it('chưa có dữ liệu thì 0', () => {
    expect(weekScanCount(undefined, SUNDAY_NOON)).toBe(0);
    expect(weekScanCount([], SUNDAY_NOON)).toBe(0);
  });
});

describe('longestCareRun', () => {
  it('lấy chuỗi ngày chăm vườn liên tiếp dài nhất, không cộng dồn qua ngày bỏ lỡ', () => {
    const cells = [cell('done'), cell('done'), cell('missed'), cell('done'), cell('done'), cell('done'), cell('upcoming')];
    expect(longestCareRun(cells)).toBe(3);
  });

  it('ngày hôm nay chưa chăm và ngày chưa tới không phá chuỗi đã có', () => {
    expect(longestCareRun([cell('done'), cell('done'), cell('done'), cell('done'), cell('done'), cell('today-open'), cell('upcoming')])).toBe(5);
    expect(longestCareRun([cell('missed'), cell('missed')])).toBe(0);
    expect(longestCareRun([])).toBe(0);
  });
});

describe('bộ đếm ván trên máy', () => {
  it('parseRunCounts chịu được dữ liệu hỏng, sai kiểu, ngày lạ và số không hợp lệ', () => {
    expect(parseRunCounts(null)).toEqual({});
    expect(parseRunCounts('')).toEqual({});
    expect(parseRunCounts('{hỏng')).toEqual({});
    expect(parseRunCounts('[1,2]')).toEqual({});
    expect(parseRunCounts('"chuỗi"')).toEqual({});
    expect(parseRunCounts(JSON.stringify({ '2026-11-28': 2, 'hôm qua': 5, '2026-11-27': -1, '2026-11-26': 1.5, '2026-11-25': '3', '2026-11-24': 99999 }))).toEqual({
      '2026-11-28': 2,
      '2026-11-24': 999,
    });
  });

  it('addRun cộng một ván hôm nay, bỏ ngày quá 14 ngày và ngày tương lai', () => {
    const existing = { '2026-11-01': 4, '2026-11-28': 1, '2026-12-20': 9 };
    expect(addRun(existing, SUNDAY_NOON)).toEqual({ '2026-11-28': 1, '2026-11-29': 1 });
    expect(addRun({ '2026-11-29': 2 }, SUNDAY_NOON)).toEqual({ '2026-11-29': 3 });
  });

  it('weekRunCount chỉ cộng ván từ Thứ 2 tuần này', () => {
    const counts = { '2026-11-22': 5, '2026-11-23': 1, '2026-11-27': 2 };
    expect(weekRunCount(counts, SUNDAY_NOON)).toBe(3);
    expect(weekRunCount(counts, new Date('2026-11-22T05:00:00Z'))).toBe(5);
  });

  it('recordWeeklyRun cộng dồn trong một khoá theo thiết bị và đọc lại được', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    recordWeeklyRun(storage, new Date('2026-11-28T05:00:00Z'));
    recordWeeklyRun(storage, SUNDAY_NOON);
    recordWeeklyRun(storage, SUNDAY_NOON);
    expect(readRunCounts(storage)).toEqual({ '2026-11-29': 2, '2026-11-28': 1 });
    expect([...store.keys()]).toEqual([WEEKLY_ECO_STORAGE_KEY]);
    expect(JSON.parse(store.get(WEEKLY_ECO_STORAGE_KEY)!)).toEqual({ '2026-11-29': 2, '2026-11-28': 1 });
  });

  it('bộ nhớ không dùng được thì không ném', () => {
    const broken = {
      getItem: vi.fn(() => {
        throw new Error('denied');
      }),
      setItem: vi.fn(() => {
        throw new Error('quota');
      }),
    };
    expect(() => recordWeeklyRun(broken, SUNDAY_NOON)).not.toThrow();
    expect(readRunCounts(broken)).toEqual({});
    expect(() => recordWeeklyRun(null, SUNDAY_NOON)).not.toThrow();
    expect(readRunCounts(undefined)).toEqual({});
  });
});

describe('weeklyEco', () => {
  const careDone = [cell('done'), cell('done'), cell('done'), cell('done'), cell('done'), cell('today-open'), cell('upcoming')];

  it('ba nhiệm vụ có mục tiêu 1, 3, 5 và tiến độ bị chặn ở mục tiêu', () => {
    const eco = weeklyEco({
      now: SUNDAY_NOON,
      scanEnabled: true,
      claims: [{ createdAt: '2026-11-28T02:00:00Z', state: 'CREDITED' }, { createdAt: '2026-11-27T02:00:00Z', state: 'CREDITED' }],
      runCounts: { '2026-11-27': 2 },
      cells: [cell('done'), cell('done'), cell('missed')],
    });
    expect(eco.missions.map((m) => [m.id, m.progress, m.goal, m.done])).toEqual([
      ['scan', 1, 1, true],
      ['play', 2, 3, false],
      ['care', 2, 5, false],
    ]);
    expect(eco.doneCount).toBe(1);
    expect(eco.total).toBe(3);
    expect(eco.allDone).toBe(false);
  });

  it('xong cả ba thì mở huy hiệu', () => {
    const eco = weeklyEco({
      now: SUNDAY_NOON,
      scanEnabled: true,
      claims: [{ createdAt: '2026-11-24T02:00:00Z', state: 'PENDING' }],
      runCounts: { '2026-11-24': 5 },
      cells: careDone,
    });
    expect(eco.allDone).toBe(true);
    expect(eco.missions.every((m) => m.done)).toBe(true);
    expect(eco.missions.find((m) => m.id === 'play')?.progress).toBe(3);
  });

  it('tắt quét đơn sàn thì chỉ còn hai nhiệm vụ và huy hiệu tính trên hai nhiệm vụ đó', () => {
    const eco = weeklyEco({ now: SUNDAY_NOON, scanEnabled: false, claims: undefined, runCounts: { '2026-11-29': 3 }, cells: careDone });
    expect(eco.missions.map((m) => m.id)).toEqual(['play', 'care']);
    expect(eco.total).toBe(2);
    expect(eco.allDone).toBe(true);
  });

  it('đầu tuần mọi tiến độ về 0, kể cả khi bộ đếm còn ván tuần trước', () => {
    const eco = weeklyEco({
      now: new Date('2026-11-23T01:00:00Z'),
      scanEnabled: true,
      claims: [{ createdAt: '2026-11-22T02:00:00Z', state: 'CREDITED' }],
      runCounts: { '2026-11-22': 7 },
      cells: [cell('today-open'), cell('upcoming'), cell('upcoming'), cell('upcoming'), cell('upcoming'), cell('upcoming'), cell('upcoming')],
    });
    expect(eco.missions.map((m) => m.progress)).toEqual([0, 0, 0]);
    expect(eco.allDone).toBe(false);
  });

  it('giữa tuần: tiến độ chỉ tính ván và lượt quét từ Thứ 2', () => {
    const eco = weeklyEco({ now: WED_NOON, scanEnabled: true, claims: [], runCounts: { '2026-11-23': 1, '2026-11-25': 1 }, cells: [cell('done'), cell('done'), cell('today-open')] });
    expect(eco.missions.find((m) => m.id === 'play')?.progress).toBe(2);
  });
});

describe('Chăm cây giữ kỷ lục trong tuần', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  };
  const FRI_NOON = new Date('2026-11-27T05:00:00Z');
  const NEXT_MON = new Date('2026-11-30T05:00:00Z');

  it('ghi kỷ lục khi vượt, không ghi khi bằng hay thấp hơn', () => {
    const st = memory();
    recordCareBest(st, 'u1', FRI_NOON, 3);
    recordCareBest(st, 'u1', FRI_NOON, 2);
    expect(readCareBest(st, 'u1', FRI_NOON)).toBe(3);
    recordCareBest(st, 'u1', FRI_NOON, 5);
    expect(readCareBest(st, 'u1', SUNDAY_NOON)).toBe(5);
  });

  it('bỏ một ngày: các ô cũ hiện lại "chưa làm" nhưng nhiệm vụ đã xong vẫn xong', () => {
    const st = memory();
    recordCareBest(st, 'u1', FRI_NOON, 5);
    const eco = weeklyEco({
      now: SUNDAY_NOON,
      scanEnabled: false,
      claims: undefined,
      runCounts: {},
      cells: [cell('missed'), cell('missed'), cell('missed'), cell('missed'), cell('done'), cell('missed'), cell('today-open')],
      careBest: readCareBest(st, 'u1', SUNDAY_NOON),
    });
    expect(eco.missions.find((m) => m.id === 'care')).toMatchObject({ progress: 5, done: true });
  });

  it('không có kỷ lục thì tiến độ vẫn là chuỗi dài nhất trong các ô', () => {
    const eco = weeklyEco({ now: WED_NOON, scanEnabled: false, claims: undefined, runCounts: {}, cells: [cell('done'), cell('done'), cell('today-open')] });
    expect(eco.missions.find((m) => m.id === 'care')?.progress).toBe(2);
  });

  it('sang tuần mới kỷ lục cũ không còn tính; mỗi tài khoản một kỷ lục', () => {
    const st = memory();
    recordCareBest(st, 'u1', FRI_NOON, 5);
    expect(readCareBest(st, 'u1', NEXT_MON)).toBe(0);
    expect(readCareBest(st, 'u2', FRI_NOON)).toBe(0);
  });

  it('giá trị hỏng, sai kiểu hay bộ nhớ ném lỗi cho 0 và không ném', () => {
    for (const raw of ['', 'not json', '[]', 'null', '{"week":"2026-11-23","best":"5"}', '{"week":"2026-11-23","best":-1}', '{"week":"2026-11-23","best":2.5}', '{"week":"2026-11-16","best":5}']) {
      expect(readCareBest({ getItem: () => raw }, 'u1', FRI_NOON), raw).toBe(0);
    }
    const throwing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    expect(readCareBest(throwing, 'u1', FRI_NOON)).toBe(0);
    expect(() => recordCareBest(throwing, 'u1', FRI_NOON, 4)).not.toThrow();
    expect(() => recordCareBest(null, 'u1', FRI_NOON, 4)).not.toThrow();
    expect(readCareBest(null, 'u1', FRI_NOON)).toBe(0);
  });

  it('kỷ lục tối đa 7 và dùng khoá riêng theo tài khoản', () => {
    const st = memory();
    recordCareBest(st, 'u1', FRI_NOON, 99);
    expect(st.getItem(`${WEEKLY_CARE_STORAGE_KEY}.u1`)).toBe('{"week":"2026-11-23","best":7}');
    recordCareBest(st, 'u1', FRI_NOON, 0);
    recordCareBest(st, 'u1', FRI_NOON, Number.NaN);
    expect(readCareBest(st, 'u1', FRI_NOON)).toBe(7);
  });
});

describe('countsForWeeklyRun', () => {
  it('ván của khách (chưa đăng nhập, tài khoản chưa thật) không tính; ván có thưởng hay hết lượt thưởng vẫn tính', () => {
    expect(countsForWeeklyRun('NOT_LOGGED_IN')).toBe(false);
    expect(countsForWeeklyRun('NOT_REAL_USER')).toBe(false);
    expect(countsForWeeklyRun(null)).toBe(true);
    expect(countsForWeeklyRun(undefined)).toBe(true);
    expect(countsForWeeklyRun('NO_REWARDED_ROUNDS_LEFT')).toBe(true);
    expect(countsForWeeklyRun('ACCOUNT_TOO_NEW')).toBe(true);
  });
});

describe('countsMatcherForWeeklyRun', () => {
  const set = { items: [{ slug: 'a' }, { slug: 'b' }] };
  it('lượt Chọn Chuẩn Xanh có bộ gợi ý của tài khoản thật thì tính; khách hay tài khoản chưa thật thì không', () => {
    expect(countsMatcherForWeeklyRun(set, true)).toBe(true);
    expect(countsMatcherForWeeklyRun(set, false)).toBe(false);
  });
  it('bộ rỗng (cả nhóm tạm hết hàng) không tính, kể cả tài khoản thật', () => {
    expect(countsMatcherForWeeklyRun({ items: [] }, true)).toBe(false);
  });
});

describe('WEEKLY_RUN_REFRESH_KEY', () => {
  it('trùng khoá truy vấn trạng thái mini game mà khối Nhiệm vụ tuần theo dõi để đọc lại bộ đếm', () => {
    expect([...gameArcadeStatusQuery(fakeHttp().http).queryKey]).toEqual([...WEEKLY_RUN_REFRESH_KEY]);
  });
});

describe('weeklyEcoCopy', () => {
  it('câu đọc cho trình đọc màn hình nói rõ trạng thái', () => {
    const m = { id: 'play' as const, label: 'Chơi game xanh', progress: 1, goal: 3, done: false };
    expect(weeklyEcoCopy.itemAria(m)).toBe('Chơi game xanh: 1/3, bấm để làm');
    expect(weeklyEcoCopy.itemAria({ ...m, progress: 3, done: true })).toBe('Chơi game xanh: đã xong 3/3');
    expect(weeklyEcoCopy.groupAria(2, 3)).toBe('Nhiệm vụ tuần này, đã xong 2 trên 3');
    expect(weeklyEcoCopy.progress(2, 3)).toBe('2/3');
  });
});

describe('mergeRunCounts (đồng bộ Nhiệm vụ tuần web và Mini App)', () => {
  // Thứ 4 11/11/2026 10:00 giờ VN; tuần từ Thứ 2 09/11.
  const NOW = new Date('2026-11-11T03:00:00Z');

  it('lấy số lớn hơn của từng ngày, không cộng dồn ván nằm ở cả hai', () => {
    const merged = mergeRunCounts({ '2026-11-09': 1, '2026-11-10': 2 }, { '2026-11-10': 1, '2026-11-11': 2 });
    expect(merged).toEqual({ '2026-11-09': 1, '2026-11-10': 2, '2026-11-11': 2 });
    expect(weekRunCount(merged, NOW)).toBe(5);
  });

  it('chơi ở Mini App, mở web chưa có bộ đếm: tiến độ lấy từ máy chủ', () => {
    expect(weekRunCount(mergeRunCounts({}, { '2026-11-09': 2, '2026-11-11': 1 }), NOW)).toBe(3);
  });

  it('ván máy chủ không ghi sổ (hết lượt thưởng) chỉ có trên máy: giữ số của máy', () => {
    expect(mergeRunCounts({ '2026-11-11': 4 }, { '2026-11-11': 1 })).toEqual({ '2026-11-11': 4 });
  });

  it('máy chủ cũ (không có weekRuns), null hay sai kiểu: giữ nguyên bộ đếm trên máy', () => {
    const local = { '2026-11-10': 2 };
    expect(mergeRunCounts(local, undefined)).toEqual(local);
    expect(mergeRunCounts(local, null)).toEqual(local);
    expect(mergeRunCounts(local, 'x' as unknown as Record<string, number>)).toEqual(local);
  });

  it('bỏ ngày lạ, số âm, số lẻ, sai kiểu; kẹp trần mỗi ngày; không đổi bộ đếm gốc', () => {
    const local = { '2026-11-10': 1 };
    const merged = mergeRunCounts(local, { 'không-phải-ngày': 5, '2026-11-09': -1, '2026-11-10': 1.5, '2026-11-11': '3', '2026-11-12': 5000 });
    expect(merged).toEqual({ '2026-11-10': 1, '2026-11-12': 999 });
    expect(local).toEqual({ '2026-11-10': 1 });
  });

  it('ván tuần trước của máy chủ không vào tiến độ tuần này', () => {
    expect(weekRunCount(mergeRunCounts({}, { '2026-11-08': 3, '2026-11-11': 1 }), NOW)).toBe(1);
  });
});
