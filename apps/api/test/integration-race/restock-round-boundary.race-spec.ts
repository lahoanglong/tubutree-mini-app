import { PrismaService } from '../../src/prisma/prisma.service';
import { RESTOCK_ROUND_COOLDOWN_MS, RestockAlertsDispatcher } from '../../src/modules/restock-alerts/restock-alerts.dispatcher';
import type { RestockAlertsService } from '../../src/modules/restock-alerts/restock-alerts.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { createUser, deleteItData, randCode, warmPool } from './helpers';

/**
 * Ranh giới đợt báo hàng về (Postgres thật). `createdAt` (`@default(now())`) có thể lớn hơn `Date.now()` đọc ngay sau khi INSERT trả
 * về (đo được 16.587/167.322 lần, lệch 1 ms): đăng ký ghi trước lượt vẫn phải vào đợt mở trong lượt đó, và không được có đợt rỗng
 * khoá biến thể 24 giờ.
 */
describe('Báo hàng về: ranh giới đợt và thứ tự chọn biến thể (real Postgres)', () => {
  let prisma: PrismaService;
  const userIds: string[] = [];
  const productIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });

  afterAll(async () => {
    await deleteItData(prisma, { userIds, productIds });
    await prisma.$disconnect();
  });

  const user = async () => {
    const u = await createUser(prisma);
    userIds.push(u.id);
    return u;
  };

  /** n biến thể còn hàng của một sản phẩm mới. */
  async function inStock(n: number) {
    const tag = randCode(6);
    const p = await prisma.product.create({
      data: {
        brand: 'IT',
        slug: `itrb-${tag.toLowerCase()}`,
        name: `Ranh giới đợt ${tag}`,
        description: 'IT',
        basePrice: 100_000,
        variations: { create: Array.from({ length: n }, (_, i) => ({ sku: `ITRB-${tag}-${String(i).padStart(3, '0')}`, name: `Loại ${i}`, attributes: {}, retailPrice: 100_000, stock: 5 })) },
      },
      include: { variations: { orderBy: { sku: 'asc' } } },
    });
    productIds.push(p.id);
    return p.variations.map((v) => v.id);
  }

  const makeDispatcher = () => {
    const notifySafe = jest.fn().mockResolvedValue(true);
    const dispatcher = new RestockAlertsDispatcher(prisma, {} as RestockAlertsService, { notifySafe, notify: notifySafe } as unknown as NotificationsService);
    return { dispatcher, notifySafe };
  };
  const callsFor = (notifySafe: jest.Mock, userId: string) => notifySafe.mock.calls.filter((c) => c[0] === userId);

  it('đăng ký có createdAt nhỉnh sau `now` của lượt (1 ms): vào ngay đợt mở trong lượt, không khoá biến thể 24 giờ', async () => {
    const [v] = await inStock(1);
    const u = await user();
    const now = new Date();
    const alert = await prisma.restockAlert.create({ data: { userId: u.id, variationId: v!, createdAt: new Date(now.getTime() + 1) } });
    const { dispatcher, notifySafe } = makeDispatcher();
    await dispatcher.dispatchRun(now, 10_000);
    expect(callsFor(notifySafe, u.id)).toHaveLength(1);
    const round = await prisma.restockAlertRound.findFirstOrThrow({ where: { variationId: v! } });
    expect(round.startedAt.getTime()).toBeGreaterThanOrEqual(alert.createdAt.getTime());
    expect((await prisma.restockAlert.findUniqueOrThrow({ where: { id: alert.id } })).roundId).toBe(round.id);
  });

  it('đăng ký mang giờ quá xa sau `now` (máy ghi lệch giờ): không mở đợt rỗng; lượt sau khi tới giờ đó báo bình thường', async () => {
    const [v] = await inStock(1);
    const u = await user();
    const now = new Date();
    const later = new Date(now.getTime() + 10 * 60_000);
    await prisma.restockAlert.create({ data: { userId: u.id, variationId: v!, createdAt: later } });
    const first = makeDispatcher();
    await first.dispatcher.dispatchRun(now, 10_000);
    expect(callsFor(first.notifySafe, u.id)).toEqual([]);
    expect(await prisma.restockAlertRound.count({ where: { variationId: v! } })).toBe(0);
    const second = makeDispatcher();
    await second.dispatcher.dispatchRun(new Date(later.getTime() + 1_000), 10_000);
    expect(callsFor(second.notifySafe, u.id)).toHaveLength(1);
  });

  it('200 biến thể đang trong đợt 24 giờ chỉ còn đăng ký đến sau lúc mở đợt: không chiếm trần 200 biến thể mỗi lượt, khách ở biến thể khác vẫn được báo', async () => {
    const now = new Date();
    const blocked = await inStock(200);
    const roundAt = new Date(now.getTime() - 2 * 3_600_000);
    await prisma.restockAlertRound.createMany({ data: blocked.map((variationId) => ({ variationId, startedAt: roundAt, stockAtStart: 5 })) });
    const late = await user();
    // Đăng ký sau lúc mở đợt (cũ hơn đăng ký của khách thường): chờ đợt sau, không được nhận trong đợt này.
    await prisma.restockAlert.createMany({ data: blocked.map((variationId) => ({ userId: late.id, variationId, createdAt: new Date(now.getTime() - 3_600_000) })) });
    const [w] = await inStock(1);
    const normal = await user();
    await prisma.restockAlert.create({ data: { userId: normal.id, variationId: w!, createdAt: new Date(now.getTime() - 30 * 60_000) } });
    const { dispatcher, notifySafe } = makeDispatcher();
    await dispatcher.dispatchRun(now, 10_000);
    expect(callsFor(notifySafe, normal.id)).toHaveLength(1);
    expect(callsFor(notifySafe, late.id)).toEqual([]);
    expect(await prisma.restockAlert.count({ where: { userId: late.id, notifiedAt: null } })).toBe(200);
    expect(await prisma.restockAlertRound.count({ where: { variationId: { in: blocked } } })).toBe(200);
    // Hết 24 giờ: đợt mới mở và các đăng ký chờ được báo. Lặp vài lượt: dòng chờ cũ hơn còn sót trong DB dùng chung có thể chiếm suất.
    const next = makeDispatcher();
    const after = new Date(roundAt.getTime() + RESTOCK_ROUND_COOLDOWN_MS + 60_000);
    for (let i = 0; i < 5 && (await prisma.restockAlert.count({ where: { userId: late.id, notifiedAt: null } })) > 0; i++) {
      await next.dispatcher.dispatchRun(after, 10_000);
    }
    expect(callsFor(next.notifySafe, late.id)).toHaveLength(200);
    expect(await prisma.restockAlert.count({ where: { userId: late.id, notifiedAt: null } })).toBe(0);
  });
});
