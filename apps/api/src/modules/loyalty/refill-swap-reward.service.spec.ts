import { Logger, NotFoundException } from '@nestjs/common';
import { RefillSwapRewardService } from './refill-swap-reward.service';
import { refillSwapPoints } from './refill-swap-reward.rules';

jest.mock('../catalog/refill/refill-pair-table', () => ({ loadRefillPairTable: jest.fn(async () => new Map([['b1', 'r1']])) }));
jest.mock('../../common/cron-leader/run-exclusive', () => ({ runExclusive: jest.fn(async (_p: unknown, _k: string, fn: () => unknown) => ({ acquired: true, value: await fn() })) }));
jest.mock('../../common/cron-run/track-cron', () => ({ TrackCron: () => () => undefined, markCronSkipped: jest.fn() }));

const NOW = new Date('2026-12-10T03:15:00Z');

/** Như SystemConfigService.get: không có hàng và không có dự phòng thì ném NotFoundException (giá trị undefined trong `flags` = chưa có hàng). */
const realConfig = (flags: Record<string, unknown>) => ({
  get: jest.fn(async (k: string, fb?: unknown) => {
    if (flags[k] !== undefined) return flags[k];
    if (fb !== undefined) return fb;
    throw new NotFoundException(`SystemConfig "${k}" chưa được cấu hình.`);
  }),
});
const REAL_USER = { phone: '0900000001', zaloId: '123456789012', phoneVerifiedAt: null, isBlocked: false };

/** Lời gọi $queryRaw thứ `nth` có câu SQL khớp `re` (dò theo nội dung, không theo số thứ tự lần gọi nên đổi thứ tự truy vấn không làm gãy test). */
const sqlText = (call: readonly unknown[]): string => (call[0] as readonly string[]).join('?').replace(/\s+/g, ' ');
const queryCall = (mock: { mock: { calls: unknown[][] } }, re: RegExp, nth = 0): unknown[] => {
  const hit = mock.mock.calls.filter((c) => re.test(sqlText(c)));
  if (hit.length <= nth) throw new Error(`không có truy vấn khớp ${re} (lần ${nth})`);
  return hit[nth]!;
};
const OWNED_RE = /SELECT DISTINCT v\."productId" AS id/;
const CANDIDATE_RE = /SELECT o\.id, o\."userId", o\."createdAt"/;
const REWARDS_RE = /SELECT pt\."userId", pt\.delta/;
const LINES_RE = /AS "orderReturned"/;

function setup(o: { flags?: Record<string, unknown>; orders?: unknown[]; items?: unknown[]; owned?: unknown[]; returned?: unknown[]; capCount?: number; user?: unknown; applied?: boolean } = {}) {
  const flags: Record<string, unknown> = { 'loyalty.refill_swap_points_enabled': true, 'loyalty.refill_swap_points': 1500, ...o.flags };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    pointsTransaction: { count: jest.fn().mockResolvedValue(o.capCount ?? 0), createManyAndReturn: jest.fn().mockResolvedValue(o.applied === false ? [] : [{ id: 'pt1' }]) },
    user: { update: jest.fn().mockResolvedValue({}) },
    $queryRaw: jest.fn().mockResolvedValue(((o.owned ?? [{ id: 'b1' }]) as { id: string }[]).map((x) => ({ orderId: 'ob-' + x.id, orderItemId: 'obi-' + x.id, productId: x.id }))),
    refillSwapBasis: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma = {
    $queryRaw: jest
      .fn()
      .mockResolvedValueOnce(o.orders ?? [{ id: 'o1', userId: 'u1', createdAt: new Date('2026-11-20T00:00:00Z') }])
      .mockResolvedValueOnce(o.items ?? [{ id: 'oi1', productId: 'r1', quantity: 1 }])
      .mockResolvedValueOnce(o.owned ?? [{ id: 'b1' }])
      .mockResolvedValue([]),
    returnRequestItem: { findMany: jest.fn().mockResolvedValue(o.returned ?? []) },
    user: { findUnique: jest.fn().mockResolvedValue(o.user === undefined ? REAL_USER : o.user) },
    $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
  };
  const config = realConfig(flags);
  const svc = new RefillSwapRewardService(prisma as never, config as never);
  return { svc, prisma, tx, config };
}

describe('RefillSwapRewardService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('cờ tắt (mặc định): không đụng DB', async () => {
    for (const flags of [{ 'loyalty.refill_swap_points_enabled': false }, { 'loyalty.refill_swap_points_enabled': undefined }, { 'loyalty.refill_swap_points_enabled': 'true' }]) {
      const t = setup({ flags });
      expect(await t.svc.rewardDue(NOW)).toEqual({ skipped: 'OFF' });
      expect(t.prisma.$queryRaw).not.toHaveBeenCalled();
      expect(t.prisma.$transaction).not.toHaveBeenCalled();
    }
  });

  it('Q-T57: PROD chưa có hàng loyalty.refill_swap_points (và loyalty.point_expire_months): cron KHÔNG ném lỗi, thưởng mặc định 1000 điểm', async () => {
    const t = setup({ flags: { 'loyalty.refill_swap_points': undefined, 'loyalty.point_expire_months': undefined } });
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0, revoked: 0 });
    expect(t.config.get).toHaveBeenCalledWith('loyalty.refill_swap_points', null);
    expect(t.tx.pointsTransaction.createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({ data: [expect.objectContaining({ delta: 1000 })] }));
  });

  it('Q-T57: dự phòng null và undefined đều ra mặc định; null không bị coi là "sai kiểu"', () => {
    expect(refillSwapPoints(null)).toBe(1000);
    expect(refillSwapPoints(undefined)).toBe(1000);
  });

  it('cờ bật nhưng số điểm 0 hoặc sai: không thưởng', async () => {
    for (const pts of [0, -5, 'abc', 99_999]) {
      const t = setup({ flags: { 'loyalty.refill_swap_points': pts } });
      expect(await t.svc.rewardDue(NOW)).toEqual({ skipped: 'OFF' });
      expect(t.prisma.$transaction).not.toHaveBeenCalled();
    }
  });

  it('đơn đủ điều kiện: một dòng điểm lô STANDARD, refType REFILL_SWAP, refId = đơn, có hạn', async () => {
    const t = setup();
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0, revoked: 0 });
    const data = (t.tx.pointsTransaction.createManyAndReturn.mock.calls[0] as unknown as [{ data: Array<Record<string, unknown>>; skipDuplicates: boolean }])[0];
    expect(data.skipDuplicates).toBe(true);
    expect(data.data[0]).toMatchObject({ userId: 'u1', delta: 1500, lot: 'STANDARD', reason: 'REFILL_SWAP', refType: 'REFILL_SWAP', refId: 'o1' });
    expect(data.data[0]!.expiresAt).toBeInstanceOf(Date);
    expect(t.tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { pointsBalance: { increment: 1500 } } });
  });

  it('đã có dòng thưởng (hai instance chạy cùng lúc, unique index chặn): không cộng số dư', async () => {
    const t = setup({ applied: false });
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0, revoked: 0 });
    expect(t.tx.user.update).not.toHaveBeenCalled();
  });

  it('khách chưa nhận chai ghép cặp trước đó: không thưởng', async () => {
    const t = setup({ owned: [] });
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0, revoked: 0 });
    expect(t.tx.pointsTransaction.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('gói Refill trong đơn đã trả: không thưởng', async () => {
    const t = setup({ returned: [{ orderItemId: 'oi1', quantity: 1 }] });
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0, revoked: 0 });
  });

  describe('chai đã trả hoặc đang xin trả không tính là chai khách đang có', () => {
    const sqlOf = (call: unknown[]): string => (call[0] as readonly string[]).join('?').replace(/\s+/g, ' ');
    const CLAUSE = /(oi0?)\.quantity > COALESCE\(\(SELECT SUM\(rri\.quantity\) FROM return_request_items rri JOIN return_requests rr ON rr\.id = rri\."returnRequestId" WHERE rri\."orderItemId" = \1\.id AND rr\.status::text (<> 'REJECTED'|= ANY\(\?\) AND rr\."createdAt" <= \?)\), 0\)/;

    it('cả truy vấn chọn đơn lẫn truy vấn "chai đã nhận" loại dòng chai có yêu cầu trả không ở trạng thái REJECTED', async () => {
      const t = setup();
      await t.svc.rewardDue(NOW);
      const calls = t.prisma.$queryRaw.mock.calls as unknown[][];
      const candidate = sqlOf(queryCall(t.prisma.$queryRaw, CANDIDATE_RE));
      const ownedCall = queryCall(t.prisma.$queryRaw, OWNED_RE);
      const owned = sqlOf(ownedCall);
      expect(candidate).toMatch(CLAUSE);
      expect(candidate.match(CLAUSE)![1]).toBe('oi0');
      expect(owned).toMatch(CLAUSE);
      expect(owned.match(CLAUSE)![1]).toBe('oi');
      expect(ownedCall).toContainEqual(['REQUESTED', 'APPROVED']);
      expect(ownedCall).toContainEqual(['DELIVERED']);
    });

    it('chai duy nhất của khách đã trả (truy vấn trả rỗng): không thưởng, không đụng số dư', async () => {
      const t = setup({ owned: [] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0, revoked: 0 });
      expect(t.tx.user.update).not.toHaveBeenCalled();
    });

    it('trả bị từ chối: chai vẫn tính, vẫn thưởng (truy vấn trả về chai)', async () => {
      const t = setup({ owned: [{ id: 'b1' }] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0, revoked: 0 });
    });
  });

  it('chạm trần 3 lần trong 30 ngày: không thưởng', async () => {
    const t = setup({ capCount: 3 });
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0, revoked: 0 });
  });

  it('tài khoản khách vãng lai hay bị khoá: không thưởng', async () => {
    for (const user of [null, { ...REAL_USER, isBlocked: true }, { phone: null, zaloId: 'guest_abc', phoneVerifiedAt: null, isBlocked: false }]) {
      const t = setup({ user });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0, revoked: 0 });
      expect(t.prisma.$transaction).not.toHaveBeenCalled();
    }
  });

  it('một đơn lỗi không làm hỏng cả lượt: đếm failed, không ném', async () => {
    const t = setup();
    t.prisma.$transaction.mockRejectedValueOnce(new Error('db down'));
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 0, failed: 1, revoked: 0 });
  });

  describe('Q-T41: chai/dòng đã trả không được thưởng Refill (ca trả một phần, trả rồi mua lại, khác loại chai)', () => {
    const pairTable = (m: Array<[string, string]>) =>
      (jest.requireMock('../catalog/refill/refill-pair-table') as { loadRefillPairTable: jest.Mock }).loadRefillPairTable.mockResolvedValueOnce(new Map(m));

    it('trả MỘT phần: đơn có 2 dòng Refill, trả 1 dòng, dòng còn lại vẫn khớp chai đang có → vẫn thưởng đúng một lần', async () => {
      const t = setup({
        items: [{ id: 'oi1', productId: 'r1', quantity: 1 }, { id: 'oi2', productId: 'r1', quantity: 1 }],
        returned: [{ orderItemId: 'oi1', quantity: 1 }],
      });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0, revoked: 0 });
      expect(t.tx.pointsTransaction.createManyAndReturn).toHaveBeenCalledTimes(1);
    });

    it('trả HẾT mọi dòng Refill của đơn (cả hai dòng): không thưởng, không đụng số dư', async () => {
      const t = setup({
        items: [{ id: 'oi1', productId: 'r1', quantity: 1 }, { id: 'oi2', productId: 'r1', quantity: 1 }],
        returned: [{ orderItemId: 'oi1', quantity: 1 }, { orderItemId: 'oi2', quantity: 1 }],
      });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0, revoked: 0 });
      expect(t.tx.user.update).not.toHaveBeenCalled();
    });

    it('chỉ dòng KHÔNG phải Refill được trả: không ảnh hưởng, vẫn thưởng (chỉ dòng Refill được truy vấn trả)', async () => {
      const t = setup({ items: [{ id: 'oi1', productId: 'r1', quantity: 1 }, { id: 'oiX', productId: 'khac', quantity: 2 }] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0, revoked: 0 });
      const arg = (t.prisma.returnRequestItem.findMany.mock.calls[0] as unknown as [{ where: { orderItemId: { in: string[] } } }])[0];
      expect(arg.where.orderItemId.in).toEqual(['oi1']);
    });

    it('trả chai cũ rồi MUA LẠI chai cùng loại ở đơn khác (đã giao, trước đơn Refill): chai mới tính, vẫn thưởng', async () => {
      const t = setup({ owned: [{ id: 'b1' }] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0, revoked: 0 });
    });

    it('trả chai cũ và CHƯA mua lại (truy vấn chai đang có rỗng) rồi châm Refill: không thưởng', async () => {
      const t = setup({ owned: [] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0, revoked: 0 });
    });

    it('việc loại chai đã trả tính THEO TỪNG DÒNG chai (oi.id), không theo sản phẩm: mua lại cùng sản phẩm không bị loại theo dòng đã trả', async () => {
      const t = setup();
      await t.svc.rewardDue(NOW);
      const calls = t.prisma.$queryRaw.mock.calls as unknown[][];
      for (const i of [0, 2]) {
        const sql = (calls[i]![0] as readonly string[]).join('?').replace(/\s+/g, ' ');
        expect(sql).toMatch(/rri\."orderItemId" = oi0?\.id/);
        expect(sql).not.toMatch(/rri\."productId"|rr\."productId"/);
      }
    });

    it('khác loại chai: Refill của loại r2 nhưng khách chỉ có chai loại b1 (ghép với r1): không thưởng', async () => {
      pairTable([['b1', 'r1'], ['b2', 'r2']]);
      const t = setup({ items: [{ id: 'oi1', productId: 'r2', quantity: 1 }], owned: [{ id: 'b1' }] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0, revoked: 0 });
      expect(t.tx.user.update).not.toHaveBeenCalled();
    });

    it('khác loại chai: Refill r2 và khách có chai b2 (đúng cặp): thưởng', async () => {
      pairTable([['b1', 'r1'], ['b2', 'r2']]);
      const t = setup({ items: [{ id: 'oi1', productId: 'r2', quantity: 1 }], owned: [{ id: 'b2' }] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0, revoked: 0 });
    });

    it('đơn có Refill r1 (đã trả) và r2 (còn): chỉ r2 xét, khách có chai b2 → thưởng; chỉ có b1 (chai của r1) → không', async () => {
      const items = [{ id: 'oi1', productId: 'r1', quantity: 1 }, { id: 'oi2', productId: 'r2', quantity: 1 }];
      pairTable([['b1', 'r1'], ['b2', 'r2']]);
      const ok = setup({ items, returned: [{ orderItemId: 'oi1', quantity: 1 }], owned: [{ id: 'b2' }] });
      expect(await ok.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0, revoked: 0 });
      pairTable([['b1', 'r1'], ['b2', 'r2']]);
      const no = setup({ items, returned: [{ orderItemId: 'oi1', quantity: 1 }], owned: [{ id: 'b1' }] });
      expect(await no.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0, revoked: 0 });
    });
  });

  describe('Q-T47: trả một phần dòng nhiều chai (theo số lượng)', () => {
    it('dòng Refill mua 2, trả 1: còn 1 gói, vẫn thưởng', async () => {
      const t = setup({ items: [{ id: 'oi1', productId: 'r1', quantity: 2 }], returned: [{ orderItemId: 'oi1', quantity: 1 }] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0, revoked: 0 });
    });

    it('dòng Refill mua 2, trả đủ 2 (hai yêu cầu 1 + 1): không thưởng', async () => {
      const t = setup({ items: [{ id: 'oi1', productId: 'r1', quantity: 2 }], returned: [{ orderItemId: 'oi1', quantity: 1 }, { orderItemId: 'oi1', quantity: 1 }] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0, revoked: 0 });
    });

    it('truy vấn chai đã nhận so số lượng đã trả với số lượng dòng (yêu cầu chờ và đã duyệt đều tính lúc xét thưởng)', async () => {
      const t = setup();
      await t.svc.rewardDue(NOW);
      const owned = queryCall(t.prisma.$queryRaw, OWNED_RE);
      expect((owned[0] as readonly string[]).join('?').replace(/\s+/g, ' ')).toMatch(/oi\.quantity > COALESCE\(\(SELECT SUM\(rri\.quantity\)/);
      expect(owned).toContainEqual(['REQUESTED', 'APPROVED']);
    });
  });

  describe('Q-T47: thu hồi thưởng khi trả chai sau khi đã thưởng', () => {
    const REWARD = { userId: 'u1', delta: 1500, orderId: 'o1', code: 'TT-1', createdAt: new Date('2026-11-20T00:00:00Z'), rewardedAt: new Date('2026-12-01T03:15:00Z') };

    function revokeSetup(o: { ownedNow?: unknown[]; ownedThen?: unknown[]; items?: unknown[]; returnedThen?: unknown[]; returnedNow?: unknown[]; balance?: number; reversed?: number; ledger?: unknown[]; rewards?: unknown[]; basis?: unknown[] }) {
      const tx = {
        $executeRaw: jest.fn().mockResolvedValue(1),
        $queryRaw: jest.fn().mockResolvedValue([{ pointsBalance: o.balance ?? 5000 }]),
        pointsTransaction: {
          count: jest.fn().mockResolvedValue(o.reversed ?? 0),
          findMany: jest.fn().mockResolvedValue(o.ledger ?? [{ id: 'pt1', delta: 1500, expiresAt: new Date('2027-06-01T00:00:00Z'), createdAt: new Date('2026-12-01T00:00:00Z'), reason: 'REFILL_SWAP', refType: 'REFILL_SWAP', refId: 'o1' }]),
          create: jest.fn().mockResolvedValue({ id: 'pt2' }),
        },
        user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      };
      const prisma = {
        $queryRaw: jest
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce(o.rewards ?? [REWARD])
          .mockResolvedValueOnce(o.items ?? [{ id: 'oi1', productId: 'r1', quantity: 1 }])
          .mockResolvedValueOnce(o.ownedThen ?? [{ id: 'b1' }])
          .mockResolvedValueOnce(o.items ?? [{ id: 'oi1', productId: 'r1', quantity: 1 }])
          .mockResolvedValueOnce(o.ownedNow ?? [])
          .mockResolvedValue([]),
        returnRequestItem: { findMany: jest.fn().mockResolvedValueOnce(o.returnedThen ?? []).mockResolvedValueOnce(o.returnedNow ?? []).mockResolvedValue([]) },
        refillSwapBasis: { findMany: jest.fn().mockResolvedValue(o.basis ?? []) },
        $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
      };
      const config = realConfig({ 'loyalty.refill_swap_points_enabled': true, 'loyalty.refill_swap_points': 1500 });
      return { svc: new RefillSwapRewardService(prisma as never, config as never), prisma, tx };
    }

    it('chai ghép cặp bị trả sau khi thưởng: ghi dòng âm REFILL_SWAP_REVERSED đúng số điểm, refId = đơn đã thưởng', async () => {
      const t = revokeSetup({});
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 0, failed: 0, revoked: 1 });
      expect(t.tx.user.updateMany).toHaveBeenCalledWith({ where: { id: 'u1', pointsBalance: { gte: 1500 } }, data: { pointsBalance: { decrement: 1500 } } });
      expect(t.tx.pointsTransaction.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ userId: 'u1', delta: -1500, reason: 'REFILL_SWAP_REVERSED:TT-1', refType: 'REFILL_SWAP_REVERSED', refId: 'o1' }) }),
      );
    });

    it('gói Refill của đơn đã thưởng bị trả hết: thu hồi', async () => {
      const t = revokeSetup({ ownedNow: [{ id: 'b1' }], returnedNow: [{ orderItemId: 'oi1', quantity: 1 }] });
      expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(1);
    });

    it('trả 1 trong 2 chai (còn chai): giữ thưởng', async () => {
      const t = revokeSetup({ ownedNow: [{ id: 'b1' }] });
      expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
      expect(t.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('lúc thưởng đã không đủ điều kiện (không có chai ngay cả khi bỏ qua trả hàng, vd đổi bảng ghép cặp): không thu hồi', async () => {
      const t = revokeSetup({ ownedThen: [] });
      expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
      expect(t.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('đã có dòng thu hồi (hai lượt cùng lúc): không thu lần hai', async () => {
      const t = revokeSetup({ reversed: 1 });
      expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
      expect(t.tx.pointsTransaction.create).not.toHaveBeenCalled();
    });

    it('khách đã tiêu gần hết điểm: chỉ thu tối đa bằng số dư, không để âm', async () => {
      const t = revokeSetup({ balance: 400 });
      await t.svc.rewardDue(NOW);
      expect(t.tx.pointsTransaction.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ delta: -400 }) }));
    });

    it('khách hết điểm (số dư 0): không ghi dòng nào', async () => {
      const t = revokeSetup({ balance: 0 });
      expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
      expect(t.tx.pointsTransaction.create).not.toHaveBeenCalled();
    });

    it('phần lô thưởng đã hết hạn và bị cron trừ: không thu thêm từ điểm lô khác', async () => {
      const t = revokeSetup({
        ledger: [
          { id: 'pt1', delta: 1500, expiresAt: new Date('2026-12-05T00:00:00Z'), createdAt: new Date('2026-11-01T00:00:00Z'), reason: 'REFILL_SWAP', refType: 'REFILL_SWAP', refId: 'o1' },
          { id: 'pt0', delta: -1500, expiresAt: null, createdAt: new Date('2026-12-06T00:00:00Z'), reason: 'POINTS_EXPIRED', refType: null, refId: null },
        ],
      });
      expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
      expect(t.tx.pointsTransaction.create).not.toHaveBeenCalled();
    });

    it('lúc thưởng nhận cả đơn chai DELIVERED lẫn RETURNED (trả cả đơn chuyển đơn sang RETURNED); lúc hiện tại chỉ tính yêu cầu ĐÃ DUYỆT', async () => {
      const t = revokeSetup({});
      await t.svc.rewardDue(NOW);
      const ownedThen = queryCall(t.prisma.$queryRaw, OWNED_RE, 0);
      const ownedNow = queryCall(t.prisma.$queryRaw, OWNED_RE, 1);
      expect(ownedThen).toContainEqual(['DELIVERED', 'RETURNED']);
      expect(ownedThen).toContainEqual(['REQUESTED', 'APPROVED']);
      expect(ownedThen).toContainEqual(new Date(REWARD.rewardedAt.getTime() - 120_000));
      expect(ownedNow).toContainEqual(['DELIVERED', 'RETURNED']);
      expect(ownedNow).toContainEqual(['APPROVED']);
      expect(t.prisma.returnRequestItem.findMany.mock.calls[0]![0].where.returnRequest).toEqual({ status: { in: ['REQUESTED', 'APPROVED'] }, createdAt: { lte: new Date(REWARD.rewardedAt.getTime() - 120_000) } });
      expect(t.prisma.returnRequestItem.findMany.mock.calls[1]![0].where.returnRequest).toEqual({ status: { in: ['APPROVED'] } });
    });

    it('truy vấn lọc trước chỉ lấy yêu cầu đã duyệt, tạo sau dòng thưởng, cùng khách; kiểm dòng thu hồi cũng theo khách', async () => {
      const t = revokeSetup({});
      await t.svc.rewardDue(NOW);
      const sql = sqlText(queryCall(t.prisma.$queryRaw, REWARDS_RE));
      expect(sql).toContain("rr.status::text = 'APPROVED' AND rr.\"createdAt\" > pt.\"createdAt\" - ?::int * interval '1 second'");
      expect(sql).toContain('rv."userId" = pt."userId"');
      expect(sql).toContain(`h2."createdAt" > pt."createdAt" - ?::int * interval '1 second'`);
      expect(queryCall(t.prisma.$queryRaw, REWARDS_RE)).toContain(120);
      expect(t.tx.pointsTransaction.count).toHaveBeenCalledWith({ where: { userId: 'u1', refType: 'REFILL_SWAP_REVERSED', refId: 'o1' } });
    });

    it('yêu cầu trả mới gửi chưa duyệt (hiện tại không có yêu cầu đã duyệt): giữ thưởng, không ghi gì', async () => {
      const t = revokeSetup({ ownedNow: [{ id: 'b1' }] });
      expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
      expect(t.tx.pointsTransaction.create).not.toHaveBeenCalled();
    });

    it('Q-T58: đơn chuyển RETURNED (lịch sử trạng thái) tính theo mốc: lúc thưởng = thời điểm thưởng, hiện tại = mọi lúc; truy vấn dòng Refill cũng mang mốc', async () => {
      const t = revokeSetup({});
      await t.svc.rewardDue(NOW);
      const ownedThen = queryCall(t.prisma.$queryRaw, OWNED_RE, 0);
      const ownedNow = queryCall(t.prisma.$queryRaw, OWNED_RE, 1);
      const linesThen = queryCall(t.prisma.$queryRaw, LINES_RE, 0);
      const linesNow = queryCall(t.prisma.$queryRaw, LINES_RE, 1);
      const seen = new Date(REWARD.rewardedAt.getTime() - 120_000);
      expect(sqlText(ownedThen)).toContain(`h."toStatus" = 'RETURNED' AND h."createdAt" <=`);
      expect(ownedThen.filter((v) => v instanceof Date)).toContainEqual(seen);
      expect(sqlText(linesThen)).toContain('order_status_history');
      expect(linesThen.filter((v) => v instanceof Date)).toContainEqual(seen);
      for (const c of [ownedNow, linesNow]) expect(c.filter((v) => v instanceof Date).some((d) => (d as Date).getUTCFullYear() === 9999)).toBe(true);
    });

    it('Q-T58: đơn Refill đã RETURNED từ trước lúc thưởng (cột orderReturned cả hai mốc): điều kiện lúc thưởng đã sai, không thu', async () => {
      const t = revokeSetup({ ownedNow: [{ id: 'b1' }], items: [{ id: 'oi1', productId: 'r1', quantity: 1, orderReturned: true }] });
      expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
    });

    describe('Q-T62: thưởng có căn cứ ghi sẵn', () => {
      const BASIS = [{ refillProductId: 'r1', bottleOrderItemId: 'obi-1' }, { refillProductId: 'r1', bottleOrderItemId: 'obi-2' }];
      const bottleRows = (a: { returned: number; orderReturned?: boolean }, b: { returned: number; orderReturned?: boolean }) => [
        { id: 'obi-1', quantity: 1, returned: a.returned, orderReturned: a.orderReturned ?? false },
        { id: 'obi-2', quantity: 1, returned: b.returned, orderReturned: b.orderReturned ?? false },
      ];

      it('thưởng ghi căn cứ cùng transaction: một dòng căn cứ mỗi chai, trỏ vào dòng điểm', async () => {
        const t = setup({ owned: [{ id: 'b1' }] });
        await t.svc.rewardDue(NOW);
        expect(t.tx.refillSwapBasis.createMany).toHaveBeenCalledWith({
          data: [{ pointsTransactionId: 'pt1', refillOrderId: 'o1', refillProductId: 'r1', bottleOrderId: 'ob-b1', bottleOrderItemId: 'obi-b1', bottleProductId: 'b1' }],
        });
      });

      it('không ghi được căn cứ thì cả khối thưởng thất bại (không có thưởng mồ côi)', async () => {
        const t = setup({ owned: [{ id: 'b1' }] });
        t.tx.refillSwapBasis.createMany.mockRejectedValueOnce(new Error('db'));
        expect(await t.svc.rewardDue(NOW)).toMatchObject({ rewarded: 0, failed: 1 });
      });

      it('hai chai căn cứ, chỉ một chai trả: giữ thưởng; bảng ghép cặp không được đọc lại', async () => {
        const t = revokeSetup({ basis: BASIS, ownedThen: bottleRows({ returned: 1 }, { returned: 0 }) });
        expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
        expect(t.tx.pointsTransaction.create).not.toHaveBeenCalled();
      });

      it('mọi chai căn cứ đã trả (một qua yêu cầu trả, một qua đơn RETURNED): thu hồi', async () => {
        const t = revokeSetup({ basis: BASIS, ownedThen: bottleRows({ returned: 1 }, { returned: 0, orderReturned: true }) });
        expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(1);
      });

      it('dòng đơn chai căn cứ bị xoá cứng (không còn trong truy vấn): coi chưa trả, giữ thưởng', async () => {
        const t = revokeSetup({ basis: BASIS, ownedThen: [{ id: 'obi-1', quantity: 1, returned: 1, orderReturned: false }] });
        expect(await t.svc.rewardDue(NOW)).toMatchObject({ revoked: 0, failed: 0 });
      });

      it('hai cặp (r1-b1, r2-b2): trả gói r1 và chai b2 thì không còn cặp nào: thu hồi; trả r1 và b1 thì r2-b2 còn: giữ', async () => {
        const PAIRS = [{ refillProductId: 'r1', bottleOrderItemId: 'obi-1' }, { refillProductId: 'r2', bottleOrderItemId: 'obi-2' }];
        const items = [{ id: 'oi1', productId: 'r1', quantity: 1 }, { id: 'oi2', productId: 'r2', quantity: 1 }];
        const a = revokeSetup({ basis: PAIRS, items, returnedThen: [{ orderItemId: 'oi1', quantity: 1 }], ownedThen: bottleRows({ returned: 0 }, { returned: 1 }) });
        expect((await a.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(1);
        const b = revokeSetup({ basis: PAIRS, items, returnedThen: [{ orderItemId: 'oi1', quantity: 1 }], ownedThen: bottleRows({ returned: 1 }, { returned: 0 }) });
        expect((await b.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
      });

      const ONE_BASIS = [{ refillProductId: 'r1', bottleOrderItemId: 'obi-1' }];
      it('ca A: chai B2 từng có yêu cầu trả bị từ chối nên không vào căn cứ; khách trả B1 (duyệt) nhưng vẫn còn B2 ghép cặp: giữ thưởng', async () => {
        const t = revokeSetup({ basis: ONE_BASIS, ownedThen: [{ id: 'obi-1', quantity: 1, returned: 1, orderReturned: false }], ownedNow: [{ id: 'b1' }] });
        expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
        expect(t.tx.pointsTransaction.create).not.toHaveBeenCalled();
      });

      it('ca B: chai B2 giao xong sau lúc thưởng nên không vào căn cứ; khách trả B1 nhưng B2 (nay đã giao) còn ghép cặp: giữ thưởng', async () => {
        const t = revokeSetup({ basis: ONE_BASIS, ownedThen: [{ id: 'obi-1', quantity: 1, returned: 1, orderReturned: false }], ownedNow: [{ id: 'b1' }] });
        expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
      });

      it('căn cứ hết chai và hiện tại cũng không còn chai ghép cặp nào (kể cả chai bị ẩn khỏi bảng ghép): vẫn thu theo căn cứ', async () => {
        const t = revokeSetup({ basis: ONE_BASIS, ownedThen: [{ id: 'obi-1', quantity: 1, returned: 1, orderReturned: false }], ownedNow: [] });
        expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(1);
      });

      it('bảng ghép cặp rỗng (admin ẩn hết sản phẩm ghép cặp): không truy vấn chai hiện có, vẫn thu theo căn cứ', async () => {
        (jest.requireMock('../catalog/refill/refill-pair-table') as { loadRefillPairTable: jest.Mock }).loadRefillPairTable.mockResolvedValueOnce(new Map());
        const t = revokeSetup({ basis: ONE_BASIS });
        // Bảng rỗng thì không có truy vấn chọn đơn thưởng: thứ tự truy vấn là quét thu hồi, dòng Refill, dòng đơn chai căn cứ.
        t.prisma.$queryRaw.mockReset().mockResolvedValueOnce([REWARD]).mockResolvedValueOnce([{ id: 'oi1', productId: 'r1', quantity: 1 }]).mockResolvedValueOnce([{ id: 'obi-1', quantity: 1, returned: 1, orderReturned: false }]).mockResolvedValue([]);
        const res = (await t.svc.rewardDue(NOW)) as { revoked: number; failed: number };
        expect(res).toMatchObject({ revoked: 1, failed: 0 });
        expect(t.prisma.$queryRaw.mock.calls.filter((c) => OWNED_RE.test(sqlText(c)))).toHaveLength(0);
      });

      it('hai cặp r1-b1 / r2-b2, trả r1 và b2: còn r2 và chai b1 (b1 chỉ ghép r1): thu, kể cả khi hiện tại khách còn chai b1', async () => {
        (jest.requireMock('../catalog/refill/refill-pair-table') as { loadRefillPairTable: jest.Mock }).loadRefillPairTable.mockResolvedValueOnce(new Map([['b1', 'r1'], ['b2', 'r2']]));
        const items = [{ id: 'oi1', productId: 'r1', quantity: 1 }, { id: 'oi2', productId: 'r2', quantity: 1 }];
        const t = revokeSetup({
          basis: [{ refillProductId: 'r1', bottleOrderItemId: 'obi-1' }, { refillProductId: 'r2', bottleOrderItemId: 'obi-2' }],
          items,
          returnedThen: [{ orderItemId: 'oi1', quantity: 1 }],
          ownedThen: bottleRows({ returned: 0 }, { returned: 1 }),
          returnedNow: [{ orderItemId: 'oi1', quantity: 1 }],
          ownedNow: [{ id: 'b1' }],
        });
        expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(1);
      });

      it('đơn Refill không còn dòng nào (dữ liệu thiếu): giữ thưởng, không kết luận', async () => {
        const t = revokeSetup({ basis: BASIS, items: [], ownedThen: bottleRows({ returned: 1 }, { returned: 1 }) });
        expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(0);
      });

      it('đơn Refill được thưởng bị trả hết: thu hồi dù chai căn cứ chưa trả', async () => {
        const t = revokeSetup({ basis: BASIS, items: [{ id: 'oi1', productId: 'r1', quantity: 1, orderReturned: true }], ownedThen: bottleRows({ returned: 0 }, { returned: 0 }) });
        expect((await t.svc.rewardDue(NOW) as { revoked: number }).revoked).toBe(1);
      });
    });

    it('lượt quét lỗi không làm hỏng lượt thưởng: đếm failed, không ném', async () => {
      const t = revokeSetup({});
      t.prisma.$transaction.mockRejectedValueOnce(new Error('db down'));
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 0, failed: 1, revoked: 0 });
    });
  });
});
