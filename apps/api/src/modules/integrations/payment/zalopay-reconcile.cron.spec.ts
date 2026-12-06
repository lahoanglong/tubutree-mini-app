import { ZalopayReconcileCron } from './zalopay-reconcile.cron';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { ZalopayService } from './zalopay.service';

/** R2-LIFECYCLE-1: callback thất lạc thì cron hỏi ZaloPay và ghi nhận qua đúng đường của callback. */
describe('ZalopayReconcileCron', () => {
  const now = new Date('2026-10-14T10:00:00Z');

  function setup(attempts: { id: string; appTransId: string }[], query: jest.Mock, configured = true) {
    const findMany = jest.fn().mockResolvedValue(attempts);
    const update = jest.fn().mockResolvedValue({});
    const prisma = { paymentAttempt: { findMany, update } } as unknown as PrismaService;
    const zalopay = {
      configured,
      queryOrderStatus: query,
      applyGatewayPayment: jest.fn().mockResolvedValue(undefined),
      resolveAttempt: jest.fn().mockResolvedValue(undefined),
    };
    const cron = new ZalopayReconcileCron(prisma, zalopay as unknown as ZalopayService);
    return { cron, findMany, update, zalopay };
  }

  it('hỏi lần thử chưa có kết quả của mọi đơn ZaloPay (kể cả đơn đã nhận tiền bằng lệnh khác — khách trả hai lần), trong cửa sổ 48 giờ', async () => {
    const { cron, findMany } = setup([], jest.fn());
    await cron.reconcile(now);
    const where = findMany.mock.calls[0][0].where;
    expect(where).toEqual(
      expect.objectContaining({
        provider: 'ZALOPAY',
        resolvedAt: null,
        createdAt: { gte: new Date('2026-10-12T10:00:00Z'), lte: new Date('2026-10-14T09:57:00Z') },
        order: { paymentMethod: 'ZALOPAY' },
      }),
    );
  });

  it('return_code 1 → ghi nhận qua applyGatewayPayment với số tiền ZaloPay báo; 2 → đóng lần thử; 3 → hỏi lại sau', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce({ return_code: 1, amount: 285000 })
      .mockResolvedValueOnce({ return_code: 2, sub_return_code: -54 })
      .mockResolvedValueOnce({ return_code: 3, is_processing: true });
    const { cron, zalopay, update } = setup(
      [
        { id: 'a1', appTransId: 't1' },
        { id: 'a2', appTransId: 't2' },
        { id: 'a3', appTransId: 't3' },
      ],
      query,
    );
    const res = await cron.reconcile(now);
    expect(res).toEqual({ scanned: 3, paid: 1, failed: 1, pending: 1, errors: 0 });
    expect(zalopay.applyGatewayPayment).toHaveBeenCalledTimes(1);
    expect(zalopay.applyGatewayPayment).toHaveBeenCalledWith('t1', 285000, 'query');
    expect(zalopay.resolveAttempt).toHaveBeenCalledWith('a2');
    expect(update).toHaveBeenCalledTimes(3);
    expect(update).toHaveBeenCalledWith({ where: { id: 'a3' }, data: { lastQueriedAt: now } });
  });

  it('một lần hỏi lỗi mạng không chặn các lần thử còn lại', async () => {
    const query = jest.fn().mockRejectedValueOnce(new Error('ETIMEDOUT')).mockResolvedValueOnce({ return_code: 1, amount: 100 });
    const { cron, zalopay } = setup(
      [
        { id: 'a1', appTransId: 't1' },
        { id: 'a2', appTransId: 't2' },
      ],
      query,
    );
    const res = await cron.reconcile(now);
    expect(res).toEqual({ scanned: 2, paid: 1, failed: 0, pending: 0, errors: 1 });
    expect(zalopay.applyGatewayPayment).toHaveBeenCalledWith('t2', 100, 'query');
  });

  it('P-T2-601: hơn 50 lệnh chưa có kết quả → lượt sau hỏi tới lệnh chưa từng được hỏi, không hỏi lại 50 lệnh cũ nhất mãi', async () => {
    const GAP_MS = ZalopayReconcileCron.REQUERY_GAP_MINUTES * 60_000;
    type Row = { id: string; appTransId: string; createdAt: Date; lastQueriedAt: Date | null };
    const rows: Row[] = Array.from({ length: 60 }, (_, i) => ({
      id: `a${i + 1}`,
      appTransId: `t${i + 1}`,
      createdAt: new Date(now.getTime() - 3_600_000 + i * 1000),
      lastQueriedAt: null,
    }));
    // Fake findMany áp đúng OR(lastQueriedAt), orderBy và take như Postgres; where còn lại (provider, cửa sổ) đã đúng với mọi hàng.
    const findMany = jest.fn(async (args: { where: { OR: Record<string, unknown>[] }; orderBy: unknown; take: number }) => {
      const cutoff = (args.where.OR[1] as { lastQueriedAt: { lte: Date } }).lastQueriedAt.lte;
      const eligible = rows.filter((r) => r.lastQueriedAt === null || r.lastQueriedAt <= cutoff);
      const keys = (Array.isArray(args.orderBy) ? args.orderBy : [args.orderBy]) as Record<string, unknown>[];
      const val = (r: Row, k: string, nullsFirst: boolean): number => {
        const v = r[k as 'createdAt' | 'lastQueriedAt'];
        return v === null ? (nullsFirst ? -Infinity : Infinity) : v.getTime();
      };
      eligible.sort((x, y) => {
        for (const key of keys) {
          const [field, spec] = Object.entries(key)[0] as [string, 'asc' | { sort: 'asc'; nulls?: 'first' | 'last' }];
          const nullsFirst = typeof spec === 'object' && spec.nulls === 'first';
          const d = val(x, field, nullsFirst) - val(y, field, nullsFirst);
          if (d !== 0 && !Number.isNaN(d)) return d;
        }
        return 0;
      });
      return eligible.slice(0, args.take).map((r) => ({ id: r.id, appTransId: r.appTransId }));
    });
    const update = jest.fn(async ({ where, data }: { where: { id: string }; data: { lastQueriedAt: Date } }) => {
      rows.find((r) => r.id === where.id)!.lastQueriedAt = data.lastQueriedAt;
      return {};
    });
    const query = jest.fn().mockResolvedValue({ return_code: 3 });
    const zalopay = { configured: true, queryOrderStatus: query, applyGatewayPayment: jest.fn(), resolveAttempt: jest.fn() };
    const cron = new ZalopayReconcileCron({ paymentAttempt: { findMany, update } } as unknown as PrismaService, zalopay as unknown as ZalopayService);

    await cron.reconcile(now);
    await cron.reconcile(new Date(now.getTime() + 5 * 60_000));

    expect(5 * 60_000).toBeGreaterThan(GAP_MS);
    const asked = new Set(query.mock.calls.map((c) => c[0]));
    for (let i = 51; i <= 60; i++) expect(asked.has(`t${i}`)).toBe(true);
  });

  it('chưa cấu hình ZaloPay → không hỏi gì', async () => {
    const { cron, findMany } = setup([], jest.fn(), false);
    await expect(cron.reconcile(now)).resolves.toEqual({ skipped: 'NOT_CONFIGURED' });
    expect(findMany).not.toHaveBeenCalled();
  });
});
