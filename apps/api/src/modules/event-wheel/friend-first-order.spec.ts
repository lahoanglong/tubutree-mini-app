import { friendFirstOrderCompletions, friendFirstOrderSpinOffer, reconcileFriendFirstOrderTickets } from './friend-first-order';

const EVENT = { id: 'ev1', startsAt: new Date('2026-12-01T00:00:00Z'), endsAt: new Date('2026-12-31T00:00:00Z') };
const grant = (friend: string) => ({ reason: `REFERRAL_FIRST_ORDER_REFERRER:${friend}` });

function makeTx(opts: { rows?: { reason: string; delta: number }[]; grants?: string[]; revoked?: number; balance?: number }) {
  return {
    seasonalEventTicketLedger: {
      findMany: jest.fn(async () => opts.rows ?? []),
      aggregate: jest.fn(async () => ({ _sum: { delta: opts.balance ?? 0 } })),
      createMany: jest.fn(async (a: { data: unknown[] }) => ({ count: a.data.length })),
    },
    pointsTransaction: {
      findMany: jest.fn(async () => (opts.grants ?? []).map(grant)),
      count: jest.fn(async () => opts.revoked ?? 0),
    },
  };
}

describe('friendFirstOrderCompletions', () => {
  it('đếm dòng thưởng đơn đầu phía người mời ghi trong thời gian sự kiện, trừ cặp bị thu hồi khi gộp phiên khách tự mời', async () => {
    const tx = makeTx({ grants: ['f1', 'f2', 'f3'], revoked: 1 });
    expect(await friendFirstOrderCompletions(tx as never, 'u1', EVENT)).toBe(2);
    expect(tx.pointsTransaction.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'u1',
        refType: 'REFERRAL',
        reason: { startsWith: 'REFERRAL_FIRST_ORDER_REFERRER:' },
        createdAt: { gte: EVENT.startsAt, lt: EVENT.endsAt },
      },
      select: { reason: true },
    });
    expect(tx.pointsTransaction.count).toHaveBeenCalledWith({
      where: { refType: 'REFERRAL', reason: { in: ['f1', 'f2', 'f3'].map((f) => `REFERRAL_FIRST_ORDER_REVOKE:REFERRER:${f}`) } },
    });
  });
});

describe('reconcileFriendFirstOrderTickets', () => {
  const M = (delta: number) => ({ reason: 'M:FRIEND_FIRST_ORDER', delta });
  const REV = (delta: number) => ({ reason: 'REV:FRIEND_FIRST_ORDER', delta });
  const firstRow = (tx: ReturnType<typeof makeTx>) => (tx.seasonalEventTicketLedger.createMany.mock.calls[0] as unknown as [{ data: Record<string, unknown>[] }])[0].data[0];

  it('chưa từng nhận: một truy vấn, không đếm bạn, không ghi', async () => {
    const tx = makeTx({});
    expect(await reconcileFriendFirstOrderTickets(tx as never, EVENT, 'u1')).toBe(0);
    expect(tx.pointsTransaction.findMany).not.toHaveBeenCalled();
    expect(tx.seasonalEventTicketLedger.createMany).not.toHaveBeenCalled();
  });

  it('số bạn còn đủ cho số lần đã nhận: không lấy lại', async () => {
    const tx = makeTx({ rows: [M(2), M(2)], grants: ['f1', 'f2'], balance: 4 });
    expect(await reconcileFriendFirstOrderTickets(tx as never, EVENT, 'u1')).toBe(0);
    expect(tx.seasonalEventTicketLedger.createMany).not.toHaveBeenCalled();
  });

  it('một bạn bị thu hồi (tự mời qua phiên khách): lấy lại lượt CHƯA QUAY của một lần nhận, khoá theo số thứ tự dòng lấy lại', async () => {
    const tx = makeTx({ rows: [M(2), M(2)], grants: ['f1', 'f2'], revoked: 1, balance: 3 });
    expect(await reconcileFriendFirstOrderTickets(tx as never, EVENT, 'u1')).toBe(2);
    expect(tx.seasonalEventTicketLedger.createMany).toHaveBeenCalledWith({
      data: [{ eventId: 'ev1', userId: 'u1', delta: -2, reason: 'REV:FRIEND_FIRST_ORDER', idempotencyKey: 'rev:ev1:u1:FRIEND_FIRST_ORDER:1' }],
      skipDuplicates: true,
    });
  });

  it('đã quay gần hết: chỉ lấy phần còn lại, số dư không âm; đã quay hết thì dòng 0 lượt giữ đúng số lần', async () => {
    const partly = makeTx({ rows: [M(2)], grants: [], balance: 1 });
    expect(await reconcileFriendFirstOrderTickets(partly as never, EVENT, 'u1')).toBe(1);
    expect(firstRow(partly)).toMatchObject({ delta: -1 });

    const spent = makeTx({ rows: [M(2)], grants: [], balance: 0 });
    expect(await reconcileFriendFirstOrderTickets(spent as never, EVENT, 'u1')).toBe(0);
    expect(firstRow(spent).delta === 0).toBe(true);
  });

  it('đã lấy lại trước đó: không lấy lần hai cho cùng một bạn; dòng mới nối số thứ tự', async () => {
    const done = makeTx({ rows: [M(2), M(2), REV(-2)], grants: ['f1', 'f2'], revoked: 1, balance: 2 });
    expect(await reconcileFriendFirstOrderTickets(done as never, EVENT, 'u1')).toBe(0);
    expect(done.seasonalEventTicketLedger.createMany).not.toHaveBeenCalled();

    const next = makeTx({ rows: [M(2), M(2), REV(-2)], grants: ['f1', 'f2'], revoked: 2, balance: 2 });
    expect(await reconcileFriendFirstOrderTickets(next as never, EVENT, 'u1')).toBe(2);
    expect(firstRow(next)).toMatchObject({ idempotencyKey: 'rev:ev1:u1:FRIEND_FIRST_ORDER:2' });
  });
});

describe('friendFirstOrderSpinOffer', () => {
  const config = (cfg: Record<string, unknown>) => ({ get: async <T,>(k: string, fb?: T) => (k in cfg ? (cfg[k] as T) : (fb as T)) });
  const ON = { 'event_wheel.enabled': true, 'growth.referral_viral_enabled': true };
  const db = (event: unknown, grants: string[] = []) => ({
    seasonalEvent: { findFirst: jest.fn(async () => event) },
    pointsTransaction: { findMany: jest.fn(async () => grants.map(grant)), count: jest.fn(async () => 0) },
  });
  const now = new Date('2026-12-21T00:00:00Z');
  const ev = { ...EVENT, missions: [{ ticketsReward: 2, maxCompletions: 2 }] };

  it.each([
    ['vòng quay tắt', { ...ON, 'event_wheel.enabled': false }],
    ['vòng giới thiệu tắt', { ...ON, 'growth.referral_viral_enabled': false }],
    ['thưởng đơn đầu 0 điểm', { ...ON, 'growth.referral_first_order_points': 0 }],
  ])('%s: không hứa, không đọc sự kiện', async (_n, cfg) => {
    const d = db(ev);
    expect(await friendFirstOrderSpinOffer(d as never, config(cfg), 'u1', now)).toBeNull();
    expect(d.seasonalEvent.findFirst).not.toHaveBeenCalled();
  });

  it('sự kiện mở có nhiệm vụ, còn lần nhận: hứa số lượt; đủ lần hay không có sự kiện thì thôi', async () => {
    expect(await friendFirstOrderSpinOffer(db(ev, ['f1']) as never, config(ON), 'u1', now)).toBe(2);
    expect(await friendFirstOrderSpinOffer(db(ev, ['f1', 'f2']) as never, config(ON), 'u1', now)).toBeNull();
    expect(await friendFirstOrderSpinOffer(db(null) as never, config(ON), 'u1', now)).toBeNull();
  });
});
