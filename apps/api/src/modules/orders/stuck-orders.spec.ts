import { DEFAULT_STUCK_ORDER_DAYS, readStuckOrderDays, stuckDaysByOrder, stuckOrderCutoff } from './stuck-orders';

const NOW = new Date('2026-12-25T01:00:00.000Z');
const cfg = (v: unknown) => ({ get: jest.fn(async () => v) }) as never;

describe('readStuckOrderDays', () => {
  it('đọc số ngày cấu hình; giá trị thiếu, sai kiểu hoặc ngoài 1–60 về mặc định 3', async () => {
    expect(DEFAULT_STUCK_ORDER_DAYS).toBe(3);
    await expect(readStuckOrderDays(cfg(5))).resolves.toBe(5);
    for (const bad of [undefined, null, 'x', 0, -1, 2.5, 61, Number.NaN]) await expect(readStuckOrderDays(cfg(bad))).resolves.toBe(3);
  });
});

describe('stuckDaysByOrder', () => {
  const at = (iso: string) => new Date(iso);
  const setup = (rows: { orderId: string; fromStatus: string; toStatus: string; createdAt: Date }[]) => {
    const findMany = jest.fn(async (_args: { where: { orderId: { in: string[] } } }) => rows);
    return { prisma: { orderStatusHistory: { findMany } } as never, findMany };
  };

  it('tính từ lần vào trạng thái hiện tại; không có lịch sử thì từ lúc đặt; dòng ghi chú cùng trạng thái không làm mới mốc', async () => {
    const { prisma } = setup([
      { orderId: 'packed', fromStatus: 'CONFIRMED', toStatus: 'PACKED', createdAt: at('2026-12-20T01:00:00Z') },
      { orderId: 'packed', fromStatus: 'PACKED', toStatus: 'PACKED', createdAt: at('2026-12-24T01:00:00Z') },
      { orderId: 'fresh', fromStatus: 'CONFIRMED', toStatus: 'PACKED', createdAt: at('2026-12-24T01:00:00Z') },
      { orderId: 'back', fromStatus: 'PENDING_PAYMENT', toStatus: 'CONFIRMED', createdAt: at('2026-12-01T01:00:00Z') },
      { orderId: 'back', fromStatus: 'PACKED', toStatus: 'CONFIRMED', createdAt: at('2026-12-21T00:00:00Z') },
    ]);
    const old = at('2026-11-16T00:00:00Z');
    const got = await stuckDaysByOrder(
      prisma,
      [
        { id: 'noHistory', status: 'CONFIRMED', createdAt: old },
        { id: 'packed', status: 'PACKED', createdAt: old },
        { id: 'fresh', status: 'PACKED', createdAt: old },
        { id: 'back', status: 'CONFIRMED', createdAt: old },
      ],
      3,
      NOW,
    );
    expect(Object.fromEntries(got)).toEqual({ noHistory: 39, packed: 5, back: 4 });
  });

  it('chỉ hỏi lịch sử của đơn đang chờ xử lý và đặt trước mốc; không có đơn nào thì không truy vấn', async () => {
    const { prisma, findMany } = setup([]);
    const recent = at('2026-12-24T00:00:00Z');
    const old = at('2026-12-01T00:00:00Z');
    await stuckDaysByOrder(prisma, [{ id: 'a', status: 'CONFIRMED', createdAt: recent }, { id: 'b', status: 'SHIPPING', createdAt: old }, { id: 'c', status: 'CANCELLED', createdAt: old }], 3, NOW);
    expect(findMany).not.toHaveBeenCalled();
    await stuckDaysByOrder(prisma, [{ id: 'a', status: 'CONFIRMED', createdAt: recent }, { id: 'd', status: 'PACKED', createdAt: old }], 3, NOW);
    expect(findMany.mock.calls[0]![0].where.orderId.in).toEqual(['d']);
  });

  it('đúng tròn mốc chưa tính là quá hạn', async () => {
    const { prisma } = setup([]);
    const got = await stuckDaysByOrder(prisma, [{ id: 'edge', status: 'CONFIRMED', createdAt: stuckOrderCutoff(3, NOW) }], 3, NOW);
    expect(got.size).toBe(0);
  });
});
