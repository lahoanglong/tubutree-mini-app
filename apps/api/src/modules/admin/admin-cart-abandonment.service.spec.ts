import { AdminReportsService } from './admin-reports.service';
import type { PrismaService } from '../../prisma/prisma.service';

describe('AdminReportsService.cartAbandonmentReport (W109)', () => {
  const make = (rows: unknown[][], open = 0) => {
    const queryRaw = jest.fn();
    rows.forEach((r) => queryRaw.mockResolvedValueOnce(r));
    const count = jest.fn().mockResolvedValue(open);
    const prisma = { $queryRaw: queryRaw, cart: { count } } as unknown as PrismaService;
    return { svc: new AdminReportsService(prisma), queryRaw, count };
  };
  const NOW = new Date('2026-12-04T03:00:00Z');

  it('gộp phễu, bỏ giỏ, bước bỏ thanh toán, lượt nhắc và giỏ trong khung chờ; chỉ đọc (không có lệnh ghi)', async () => {
    const { svc, queryRaw, count } = make(
      [
        [
          { eventName: 'add_to_cart', actors: 9, events: 9 },
          { eventName: 'checkout_started', actors: 8, events: 8 },
          { eventName: 'order_placed', actors: 6, events: 8 },
        ],
        [{ n: 3 }],
        [{ step: 'payment', events: 1 }],
        [{ reminded: 4, ordered: 1 }],
      ],
      2,
    );
    const r = await svc.cartAbandonmentReport({ from: '2026-12-01', to: '2026-12-03' }, { minHours: 6, maxHours: 72 }, NOW);
    expect(r.range).toEqual({ from: '2026-12-01', to: '2026-12-03', days: 3 });
    expect(r.cartAbandonRatePct).toBe(33.3);
    expect(r.checkoutAbandonRatePct).toBe(25);
    expect(r.checkoutAbandonedByStep).toEqual([{ step: 'payment', events: 1 }]);
    expect(r.reminders).toEqual({ reminded: 4, orderedAfterReminder: 1, conversionPct: 25 });
    expect(r.openCartsInWindow).toBe(2);
    expect(queryRaw).toHaveBeenCalledTimes(4);
    const where = count.mock.calls[0][0].where;
    expect(where.updatedAt.lte.toISOString()).toBe('2026-12-03T21:00:00.000Z');
    expect(where.updatedAt.gte.toISOString()).toBe('2026-12-01T03:00:00.000Z');
    // Không câu lệnh ghi nào trong SQL.
    for (const call of queryRaw.mock.calls) expect(JSON.stringify(call[0].strings ?? call[0])).not.toMatch(/\b(UPDATE|INSERT|DELETE)\b/i);
  });

  it('chưa có dữ liệu (PROD mới ít khách): tỉ lệ null, không chia cho 0', async () => {
    const { svc } = make([[], [], [], []]);
    const r = await svc.cartAbandonmentReport({}, { minHours: 6, maxHours: 72 }, NOW);
    expect(r.cartAbandonRatePct).toBeNull();
    expect(r.checkoutAbandonRatePct).toBeNull();
    expect(r.reminders.conversionPct).toBeNull();
    expect(r.range.days).toBe(30);
  });

  it('khoảng ngày vượt 180 ngày bị từ chối', async () => {
    const { svc } = make([]);
    await expect(svc.cartAbandonmentReport({ from: '2026-01-01', to: '2026-12-01' }, { minHours: 6, maxHours: 72 }, NOW)).rejects.toThrow(/180/);
  });
});
