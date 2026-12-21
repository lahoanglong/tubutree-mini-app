import { FRIEND_OFFER_MIN_LEFT_MS, friendFirstOrderCompletions, friendFirstOrderSpinOffer, reconcileFriendFirstOrderTickets } from './friend-first-order';

const EVENT = { id: 'ev1', startsAt: new Date('2026-12-01T00:00:00Z'), endsAt: new Date('2026-12-31T00:00:00Z') };
const MIN = 199_000;
const reason = (friend: string) => `REFERRAL_FIRST_ORDER_REFERRER:${friend}`;

interface Opts {
  rows?: { reason: string; delta: number }[];
  /** Bạn đã đem về thưởng đơn đầu; đơn của bạn `f` là `o-f`. */
  grants?: string[];
  /** Bạn có dòng thưởng đã bị thu hồi khi gộp phiên khách tự mời. */
  revoked?: string[];
  /** Trạng thái và tiền hàng của đơn `o-f` (mặc định DELIVERED, 250.000đ). */
  orders?: Record<string, { status: string; subtotal: number }>;
  /** Yêu cầu trả đã duyệt: đơn, dòng hàng, số lượng. */
  returns?: { orderId: string; items: { orderItemId: string; quantity: number }[] }[];
  prices?: Record<string, number>;
  balance?: number;
}

function makeTx(opts: Opts) {
  const grants = opts.grants ?? [];
  return {
    seasonalEventTicketLedger: {
      findMany: jest.fn(async () => opts.rows ?? []),
      aggregate: jest.fn(async () => ({ _sum: { delta: opts.balance ?? 0 } })),
      createMany: jest.fn(async (a: { data: unknown[] }) => ({ count: a.data.length })),
    },
    pointsTransaction: {
      findMany: jest.fn(async (a: { where: { reason: { startsWith?: string; in?: string[] } } }) =>
        a.where.reason.startsWith
          ? grants.map((f) => ({ reason: reason(f), refId: `o-${f}` }))
          : (opts.revoked ?? []).map((f) => ({ reason: `REFERRAL_FIRST_ORDER_REVOKE:REFERRER:${f}` })).filter((r) => a.where.reason.in!.includes(r.reason)),
      ),
    },
    order: {
      findMany: jest.fn(async (a: { where: { id: { in: string[] }; status: string } }) =>
        a.where.id.in
          .map((id) => ({ id, ...(opts.orders?.[id] ?? { status: 'DELIVERED', subtotal: 250_000 }) }))
          .filter((o) => o.status === a.where.status)
          .map(({ id, subtotal }) => ({ id, subtotal })),
      ),
    },
    returnRequest: { findMany: jest.fn(async () => opts.returns ?? []) },
    orderItem: { findMany: jest.fn(async () => Object.entries(opts.prices ?? {}).map(([id, unitPrice]) => ({ id, unitPrice }))) },
  };
}

describe('friendFirstOrderCompletions', () => {
  it('đếm bạn có dòng thưởng đơn đầu ghi trong thời gian sự kiện, bỏ cặp bị thu hồi khi gộp phiên khách tự mời', async () => {
    const tx = makeTx({ grants: ['f1', 'f2', 'f3'], revoked: ['f2'] });
    expect(await friendFirstOrderCompletions(tx as never, 'u1', EVENT, MIN)).toBe(2);
    expect(tx.pointsTransaction.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'u1',
        refType: 'REFERRAL',
        reason: { startsWith: 'REFERRAL_FIRST_ORDER_REFERRER:' },
        createdAt: { gte: EVENT.startsAt, lt: EVENT.endsAt },
      },
      select: { reason: true, refId: true },
    });
  });

  it('đơn đầu của bạn đã bị trả cả đơn: không còn tính lượt (thưởng điểm 100đ không thu, lượt quay thì có)', async () => {
    const tx = makeTx({ grants: ['f1', 'f2'], orders: { 'o-f2': { status: 'RETURNED', subtotal: 250_000 } } });
    expect(await friendFirstOrderCompletions(tx as never, 'u1', EVENT, MIN)).toBe(1);
  });

  it('trả một phần làm tiền hàng còn lại dưới mốc đơn đầu: không tính; còn trên mốc: vẫn tính', async () => {
    const below = makeTx({
      grants: ['f1'],
      returns: [{ orderId: 'o-f1', items: [{ orderItemId: 'i1', quantity: 1 }] }],
      prices: { i1: 100_000 },
    });
    expect(await friendFirstOrderCompletions(below as never, 'u1', EVENT, MIN)).toBe(0);
    const above = makeTx({
      grants: ['f1'],
      returns: [{ orderId: 'o-f1', items: [{ orderItemId: 'i1', quantity: 1 }] }],
      prices: { i1: 20_000 },
    });
    expect(await friendFirstOrderCompletions(above as never, 'u1', EVENT, MIN)).toBe(1);
  });

  it('Admin nâng mốc đơn đầu giữa mùa, bạn không trả gì: vẫn tính (chỉ xét lại đơn có trả hàng)', async () => {
    const tx = makeTx({ grants: ['f1'], orders: { 'o-f1': { status: 'DELIVERED', subtotal: 210_000 } } });
    expect(await friendFirstOrderCompletions(tx as never, 'u1', EVENT, 250_000)).toBe(1);
  });

  it('chưa có dòng thưởng nào: một truy vấn', async () => {
    const tx = makeTx({});
    expect(await friendFirstOrderCompletions(tx as never, 'u1', EVENT, MIN)).toBe(0);
    expect(tx.order.findMany).not.toHaveBeenCalled();
  });
});

describe('reconcileFriendFirstOrderTickets', () => {
  const M = (delta: number) => ({ reason: 'M:FRIEND_FIRST_ORDER', delta });
  const REV = (delta: number) => ({ reason: 'REV:FRIEND_FIRST_ORDER', delta });
  const firstRow = (tx: ReturnType<typeof makeTx>) =>
    (tx.seasonalEventTicketLedger.createMany.mock.calls[0] as unknown as [{ data: Record<string, unknown>[] }])[0].data[0]!;

  it('chưa từng nhận: một truy vấn, không đếm bạn, không ghi', async () => {
    const tx = makeTx({});
    expect(await reconcileFriendFirstOrderTickets(tx as never, EVENT, 'u1', MIN)).toBe(0);
    expect(tx.pointsTransaction.findMany).not.toHaveBeenCalled();
    expect(tx.seasonalEventTicketLedger.createMany).not.toHaveBeenCalled();
  });

  it('số bạn còn đủ cho số lần đã nhận: không lấy lại', async () => {
    const tx = makeTx({ rows: [M(2), M(2)], grants: ['f1', 'f2'], balance: 4 });
    expect(await reconcileFriendFirstOrderTickets(tx as never, EVENT, 'u1', MIN)).toBe(0);
    expect(tx.seasonalEventTicketLedger.createMany).not.toHaveBeenCalled();
  });

  it('một bạn bị thu hồi (tự mời qua phiên khách) hay trả đơn đầu: lấy lại lượt CHƯA QUAY của một lần nhận, khoá theo số thứ tự dòng lấy lại', async () => {
    const tx = makeTx({ rows: [M(2), M(2)], grants: ['f1', 'f2'], revoked: ['f2'], balance: 3 });
    expect(await reconcileFriendFirstOrderTickets(tx as never, EVENT, 'u1', MIN)).toBe(2);
    expect(tx.seasonalEventTicketLedger.createMany).toHaveBeenCalledWith({
      data: [{ eventId: 'ev1', userId: 'u1', delta: -2, reason: 'REV:FRIEND_FIRST_ORDER', idempotencyKey: 'rev:ev1:u1:FRIEND_FIRST_ORDER:1' }],
      skipDuplicates: true,
    });
    const returned = makeTx({ rows: [M(2), M(2)], grants: ['f1', 'f2'], orders: { 'o-f1': { status: 'RETURNED', subtotal: 250_000 } }, balance: 4 });
    expect(await reconcileFriendFirstOrderTickets(returned as never, EVENT, 'u1', MIN)).toBe(2);
  });

  it('đã quay gần hết: chỉ lấy phần còn lại, số dư không âm; đã quay hết thì dòng 0 lượt giữ đúng số lần', async () => {
    const partly = makeTx({ rows: [M(2)], grants: [], balance: 1 });
    expect(await reconcileFriendFirstOrderTickets(partly as never, EVENT, 'u1', MIN)).toBe(1);
    expect(firstRow(partly)).toMatchObject({ delta: -1 });

    const spent = makeTx({ rows: [M(2)], grants: [], balance: 0 });
    expect(await reconcileFriendFirstOrderTickets(spent as never, EVENT, 'u1', MIN)).toBe(0);
    expect(firstRow(spent).delta === 0).toBe(true);
  });

  it('đã lấy lại trước đó: không lấy lần hai cho cùng một bạn; dòng mới nối số thứ tự', async () => {
    const done = makeTx({ rows: [M(2), M(2), REV(-2)], grants: ['f1', 'f2'], revoked: ['f2'], balance: 2 });
    expect(await reconcileFriendFirstOrderTickets(done as never, EVENT, 'u1', MIN)).toBe(0);
    expect(done.seasonalEventTicketLedger.createMany).not.toHaveBeenCalled();

    const next = makeTx({ rows: [M(2), M(2), REV(-2)], grants: ['f1', 'f2'], revoked: ['f1', 'f2'], balance: 2 });
    expect(await reconcileFriendFirstOrderTickets(next as never, EVENT, 'u1', MIN)).toBe(2);
    expect(firstRow(next)).toMatchObject({ idempotencyKey: 'rev:ev1:u1:FRIEND_FIRST_ORDER:2' });
  });
});

describe('friendFirstOrderSpinOffer', () => {
  const config = (cfg: Record<string, unknown>) => ({ get: async <T,>(k: string, fb?: T) => (k in cfg ? (cfg[k] as T) : (fb as T)) });
  const ON = { 'event_wheel.enabled': true, 'growth.referral_viral_enabled': true };
  const db = (event: unknown, grants: string[] = []) => ({ ...makeTx({ grants }), seasonalEvent: { findFirst: jest.fn(async () => event) } });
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

  it('chọn đúng sự kiện mà /quay-qua mở, và chỉ hứa khi còn đủ thời gian cho bạn đặt, giao xong rồi người mời bấm nhận', async () => {
    const d = db(ev);
    await friendFirstOrderSpinOffer(d as never, config(ON), 'u1', now);
    const arg = (d.seasonalEvent.findFirst.mock.calls[0] as unknown as [{ where: unknown; orderBy: unknown }])[0];
    expect(arg.where).toEqual({ isActive: true, startsAt: { lte: now }, endsAt: { gt: now } });
    expect(arg.orderBy).toEqual([{ startsAt: 'desc' }, { id: 'asc' }]);
    expect(FRIEND_OFFER_MIN_LEFT_MS).toBeGreaterThanOrEqual(5 * 86_400_000);
    const ending = (ms: number) => ({ ...ev, endsAt: new Date(now.getTime() + ms) });
    expect(await friendFirstOrderSpinOffer(db(ending(FRIEND_OFFER_MIN_LEFT_MS - 1)) as never, config(ON), 'u1', now)).toBeNull();
    expect(await friendFirstOrderSpinOffer(db(ending(FRIEND_OFFER_MIN_LEFT_MS)) as never, config(ON), 'u1', now)).toBe(2);
    // Sự kiện /quay-qua mở không có nhiệm vụ này: không hứa lượt của một sự kiện khác.
    expect(await friendFirstOrderSpinOffer(db({ ...ev, missions: [] }) as never, config(ON), 'u1', now)).toBeNull();
  });
});
