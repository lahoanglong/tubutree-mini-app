import { assertPancakeTimePlan, planPancakeTimeBackfill } from './pancake-time-backfill';

const d = (s: string) => new Date(s);
const payload = (over: Record<string, unknown> = {}) => ({
  inserted_at: '2026-12-10T18:00:00',
  updated_at: '2026-12-12T03:00:00.123987',
  status_history: [
    { status: 2, updated_at: '2026-12-11T01:00:00' },
    { status: 3, updated_at: '2026-12-12T02:00:00' },
  ],
  ...over,
});
/** Dòng do bản API cũ ghi: cả ba cột sớm 7 tiếng. */
const oldRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  pancakeInsertedAt: d('2026-12-10T11:00:00Z'),
  pancakeUpdatedAt: d('2026-12-11T20:00:00.123Z'),
  deliveredAt: d('2026-12-11T19:00:00Z'),
  lastPayload: payload(),
  claim: null,
  ...over,
});
const rightTimes = { pancakeInsertedAt: d('2026-12-10T18:00:00Z'), pancakeUpdatedAt: d('2026-12-12T03:00:00.123Z'), deliveredAt: d('2026-12-12T02:00:00Z') };
const db = (rows: { id: string }[]) =>
  ({
    externalOrder: {
      findMany: async (a: { take: number; cursor?: { id: string } }) => {
        const from = a.cursor ? rows.findIndex((r) => r.id === a.cursor!.id) + 1 : 0;
        return rows.slice(from, from + a.take);
      },
    },
  }) as never;

const FIXED = {
  pancakeInsertedAt: { from: '2026-12-10T11:00:00.000Z', to: '2026-12-10T18:00:00.000Z' },
  pancakeUpdatedAt: { from: '2026-12-11T20:00:00.123Z', to: '2026-12-12T03:00:00.123Z' },
  deliveredAt: { from: '2026-12-11T19:00:00.000Z', to: '2026-12-12T02:00:00.000Z' },
};

describe('planPancakeTimeBackfill', () => {
  it('dòng bản cũ ghi: dời cả ba cột; dòng đã đúng: không có trong kế hoạch', async () => {
    const p = await planPancakeTimeBackfill(db([oldRow('a'), oldRow('b', rightTimes)]));
    expect(p.changes).toEqual([{ id: 'a', ...FIXED, claim: null }]);
    expect(p.summary).toMatchObject({ orders: 2, alreadyRight: 1, unresolved: 0, serverClockDelivered: 0, wrongVnDay: 1 });
    expect(assertPancakeTimePlan(JSON.parse(JSON.stringify(p)))).toEqual(p.changes);
  });

  it('deliveredAt lấy từ đồng hồ máy chủ (lịch sử không có mốc giao) không bao giờ dời, hai cột kia vẫn dời', async () => {
    const p = await planPancakeTimeBackfill(db([oldRow('a', { lastPayload: payload({ status_history: [{ status: 2, updated_at: '2026-12-11T01:00:00' }] }) })]));
    expect(p.changes).toEqual([{ id: 'a', ...FIXED, deliveredAt: null, claim: null }]);
    expect(p.summary.serverClockDelivered).toBe(1);
  });

  it('giá trị không khớp cách đọc cũ lẫn mới thì để nguyên và đếm; chuỗi có múi giờ không dời', async () => {
    const odd = oldRow('a', { pancakeUpdatedAt: d('2026-12-13T00:00:00Z') });
    const zoned = oldRow('b', {
      lastPayload: { inserted_at: '2026-12-10T18:00:00+07:00', updated_at: '2026-12-11T20:00:00.123Z', status_history: [{ status: 3, updated_at: '2026-12-12T02:00:00+07:00' }] },
    });
    const p = await planPancakeTimeBackfill(db([odd, zoned]));
    expect(p.changes).toEqual([{ id: 'a', ...FIXED, pancakeUpdatedAt: null, claim: null }]);
    expect(p.summary).toMatchObject({ unresolved: 1, alreadyRight: 1 });
  });

  it('mốc cộng của yêu cầu chờ chỉ dời khi được tính từ deliveredAt cũ; yêu cầu đã cộng để nguyên', async () => {
    const claim = (state: string, releaseAt: string | null) => ({ id: `c-${state}`, state, releaseAt: releaseAt ? d(releaseAt) : null });
    const p = await planPancakeTimeBackfill(
      db([
        oldRow('a', { claim: claim('REVIEW', '2026-12-25T19:00:00Z') }),
        oldRow('b', { claim: claim('PENDING', '2026-12-25T19:00:01Z') }),
        oldRow('c', { claim: claim('CREDITED', '2026-12-25T19:00:00Z') }),
        oldRow('e', { claim: claim('PENDING', null) }),
      ]),
    );
    expect(p.changes.map((c) => c.claim)).toEqual([{ id: 'c-REVIEW', from: '2026-12-25T19:00:00.000Z', to: '2026-12-26T02:00:00.000Z' }, null, null, null]);
  });

  it('kế hoạch lùi bản đưa dòng đúng về cách đọc cũ; đọc hết khi nhiều hơn một trang', async () => {
    const rows = Array.from({ length: 1201 }, (_, i) => oldRow(`r${String(i).padStart(5, '0')}`, rightTimes));
    const p = await planPancakeTimeBackfill(db([...rows, oldRow('z')]), 'legacy');
    expect(p.changes).toHaveLength(1201);
    expect(p.changes[0]!.deliveredAt).toEqual({ from: FIXED.deliveredAt.to, to: FIXED.deliveredAt.from });
    expect(assertPancakeTimePlan(JSON.parse(JSON.stringify(p)))).toHaveLength(1201);
  });
});

describe('assertPancakeTimePlan', () => {
  const ok = { id: 'a', ...FIXED, claim: null };
  const none = { pancakeInsertedAt: null, pancakeUpdatedAt: null, deliveredAt: null };
  it.each([
    ['sai phiên bản', { version: 2, changes: [] }],
    ['lặp id', { version: 1, changes: [ok, ok] }],
    ['không dời đúng 7 tiếng', { version: 1, changes: [{ ...ok, deliveredAt: { from: FIXED.deliveredAt.from, to: '2026-12-12T03:00:00.000Z' } }] }],
    ['không có cột nào', { version: 1, changes: [{ id: 'a', ...none, claim: null }] }],
    ['lẫn hai chiều', { version: 1, changes: [{ ...ok, deliveredAt: { from: FIXED.deliveredAt.to, to: FIXED.deliveredAt.from } }] }],
  ])('%s thì dừng', (_name, file) => {
    expect(() => assertPancakeTimePlan(file)).toThrow();
  });
});
