import { Logger } from '@nestjs/common';
import { RefillSwapRewardService } from './refill-swap-reward.service';

jest.mock('../catalog/refill/refill-pair-table', () => ({ loadRefillPairTable: jest.fn(async () => new Map([['b1', 'r1']])) }));
jest.mock('../../common/cron-leader/run-exclusive', () => ({ runExclusive: jest.fn(async (_p: unknown, _k: string, fn: () => unknown) => ({ acquired: true, value: await fn() })) }));
jest.mock('../../common/cron-run/track-cron', () => ({ TrackCron: () => () => undefined, markCronSkipped: jest.fn() }));

const NOW = new Date('2026-12-10T03:15:00Z');
const REAL_USER = { phone: '0900000001', zaloId: '123456789012', phoneVerifiedAt: null, isBlocked: false };

function setup(o: { flags?: Record<string, unknown>; orders?: unknown[]; items?: unknown[]; owned?: unknown[]; returned?: unknown[]; capCount?: number; user?: unknown; applied?: boolean } = {}) {
  const flags: Record<string, unknown> = { 'loyalty.refill_swap_points_enabled': true, 'loyalty.refill_swap_points': 1500, ...o.flags };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    pointsTransaction: { count: jest.fn().mockResolvedValue(o.capCount ?? 0), createManyAndReturn: jest.fn().mockResolvedValue(o.applied === false ? [] : [{ id: 'pt1' }]) },
    user: { update: jest.fn().mockResolvedValue({}) },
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
  const config = { get: jest.fn(async (k: string, fb: unknown) => (k in flags ? flags[k] : fb)) };
  const svc = new RefillSwapRewardService(prisma as never, config as never);
  return { svc, prisma, tx, config };
}

describe('RefillSwapRewardService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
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

  it('cờ bật nhưng số điểm 0 hoặc sai: không thưởng', async () => {
    for (const pts of [0, -5, 'abc', 99_999]) {
      const t = setup({ flags: { 'loyalty.refill_swap_points': pts } });
      expect(await t.svc.rewardDue(NOW)).toEqual({ skipped: 'OFF' });
      expect(t.prisma.$transaction).not.toHaveBeenCalled();
    }
  });

  it('đơn đủ điều kiện: một dòng điểm lô STANDARD, refType REFILL_SWAP, refId = đơn, có hạn', async () => {
    const t = setup();
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0 });
    const data = (t.tx.pointsTransaction.createManyAndReturn.mock.calls[0] as unknown as [{ data: Array<Record<string, unknown>>; skipDuplicates: boolean }])[0];
    expect(data.skipDuplicates).toBe(true);
    expect(data.data[0]).toMatchObject({ userId: 'u1', delta: 1500, lot: 'STANDARD', reason: 'REFILL_SWAP', refType: 'REFILL_SWAP', refId: 'o1' });
    expect(data.data[0]!.expiresAt).toBeInstanceOf(Date);
    expect(t.tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { pointsBalance: { increment: 1500 } } });
  });

  it('đã có dòng thưởng (hai instance chạy cùng lúc, unique index chặn): không cộng số dư', async () => {
    const t = setup({ applied: false });
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0 });
    expect(t.tx.user.update).not.toHaveBeenCalled();
  });

  it('khách chưa nhận chai ghép cặp trước đó: không thưởng', async () => {
    const t = setup({ owned: [] });
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0 });
    expect(t.tx.pointsTransaction.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('gói Refill trong đơn đã trả: không thưởng', async () => {
    const t = setup({ returned: [{ orderItemId: 'oi1' }] });
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0 });
  });

  describe('chai đã trả hoặc đang xin trả không tính là chai khách đang có', () => {
    const sqlOf = (call: unknown[]): string => (call[0] as readonly string[]).join('?').replace(/\s+/g, ' ');
    const CLAUSE = /NOT EXISTS \(SELECT 1 FROM return_request_items rri JOIN return_requests rr ON rr\.id = rri\."returnRequestId" WHERE rri\."orderItemId" = (oi0?)\.id AND rr\.status::text <> 'REJECTED'\)/;

    it('cả truy vấn chọn đơn lẫn truy vấn "chai đã nhận" loại dòng chai có yêu cầu trả không ở trạng thái REJECTED', async () => {
      const t = setup();
      await t.svc.rewardDue(NOW);
      const calls = t.prisma.$queryRaw.mock.calls as unknown[][];
      const candidate = sqlOf(calls[0]!);
      const owned = sqlOf(calls[2]!);
      expect(candidate).toMatch(CLAUSE);
      expect(candidate.match(CLAUSE)![1]).toBe('oi0');
      expect(owned).toMatch(CLAUSE);
      expect(owned.match(CLAUSE)![1]).toBe('oi');
    });

    it('chai duy nhất của khách đã trả (truy vấn trả rỗng): không thưởng, không đụng số dư', async () => {
      const t = setup({ owned: [] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0 });
      expect(t.tx.user.update).not.toHaveBeenCalled();
    });

    it('trả bị từ chối: chai vẫn tính, vẫn thưởng (truy vấn trả về chai)', async () => {
      const t = setup({ owned: [{ id: 'b1' }] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0 });
    });
  });

  it('chạm trần 3 lần trong 30 ngày: không thưởng', async () => {
    const t = setup({ capCount: 3 });
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0 });
  });

  it('tài khoản khách vãng lai hay bị khoá: không thưởng', async () => {
    for (const user of [null, { ...REAL_USER, isBlocked: true }, { phone: null, zaloId: 'guest_abc', phoneVerifiedAt: null, isBlocked: false }]) {
      const t = setup({ user });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0 });
      expect(t.prisma.$transaction).not.toHaveBeenCalled();
    }
  });

  it('một đơn lỗi không làm hỏng cả lượt: đếm failed, không ném', async () => {
    const t = setup();
    t.prisma.$transaction.mockRejectedValueOnce(new Error('db down'));
    expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 0, failed: 1 });
  });

  describe('Q-T41: chai/dòng đã trả không được thưởng Refill (ca trả một phần, trả rồi mua lại, khác loại chai)', () => {
    const pairTable = (m: Array<[string, string]>) =>
      (jest.requireMock('../catalog/refill/refill-pair-table') as { loadRefillPairTable: jest.Mock }).loadRefillPairTable.mockResolvedValueOnce(new Map(m));

    it('trả MỘT phần: đơn có 2 dòng Refill, trả 1 dòng, dòng còn lại vẫn khớp chai đang có → vẫn thưởng đúng một lần', async () => {
      const t = setup({
        items: [{ id: 'oi1', productId: 'r1', quantity: 1 }, { id: 'oi2', productId: 'r1', quantity: 1 }],
        returned: [{ orderItemId: 'oi1' }],
      });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0 });
      expect(t.tx.pointsTransaction.createManyAndReturn).toHaveBeenCalledTimes(1);
    });

    it('trả HẾT mọi dòng Refill của đơn (cả hai dòng): không thưởng, không đụng số dư', async () => {
      const t = setup({
        items: [{ id: 'oi1', productId: 'r1', quantity: 1 }, { id: 'oi2', productId: 'r1', quantity: 1 }],
        returned: [{ orderItemId: 'oi1' }, { orderItemId: 'oi2' }],
      });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0 });
      expect(t.tx.user.update).not.toHaveBeenCalled();
    });

    it('chỉ dòng KHÔNG phải Refill được trả: không ảnh hưởng, vẫn thưởng (chỉ dòng Refill được truy vấn trả)', async () => {
      const t = setup({ items: [{ id: 'oi1', productId: 'r1', quantity: 1 }, { id: 'oiX', productId: 'khac', quantity: 2 }] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0 });
      const arg = (t.prisma.returnRequestItem.findMany.mock.calls[0] as unknown as [{ where: { orderItemId: { in: string[] } } }])[0];
      expect(arg.where.orderItemId.in).toEqual(['oi1']);
    });

    it('trả chai cũ rồi MUA LẠI chai cùng loại ở đơn khác (đã giao, trước đơn Refill): chai mới tính, vẫn thưởng', async () => {
      const t = setup({ owned: [{ id: 'b1' }] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0 });
    });

    it('trả chai cũ và CHƯA mua lại (truy vấn chai đang có rỗng) rồi châm Refill: không thưởng', async () => {
      const t = setup({ owned: [] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0 });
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
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0 });
      expect(t.tx.user.update).not.toHaveBeenCalled();
    });

    it('khác loại chai: Refill r2 và khách có chai b2 (đúng cặp): thưởng', async () => {
      pairTable([['b1', 'r1'], ['b2', 'r2']]);
      const t = setup({ items: [{ id: 'oi1', productId: 'r2', quantity: 1 }], owned: [{ id: 'b2' }] });
      expect(await t.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0 });
    });

    it('đơn có Refill r1 (đã trả) và r2 (còn): chỉ r2 xét, khách có chai b2 → thưởng; chỉ có b1 (chai của r1) → không', async () => {
      const items = [{ id: 'oi1', productId: 'r1', quantity: 1 }, { id: 'oi2', productId: 'r2', quantity: 1 }];
      pairTable([['b1', 'r1'], ['b2', 'r2']]);
      const ok = setup({ items, returned: [{ orderItemId: 'oi1' }], owned: [{ id: 'b2' }] });
      expect(await ok.svc.rewardDue(NOW)).toEqual({ rewarded: 1, skipped_orders: 0, failed: 0 });
      pairTable([['b1', 'r1'], ['b2', 'r2']]);
      const no = setup({ items, returned: [{ orderItemId: 'oi1' }], owned: [{ id: 'b1' }] });
      expect(await no.svc.rewardDue(NOW)).toEqual({ rewarded: 0, skipped_orders: 1, failed: 0 });
    });
  });
});
