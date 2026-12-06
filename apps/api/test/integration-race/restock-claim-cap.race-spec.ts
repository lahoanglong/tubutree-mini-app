import { PrismaService } from '../../src/prisma/prisma.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import type { RestockAlertsService } from '../../src/modules/restock-alerts/restock-alerts.service';
import { RestockAlertsDispatcher } from '../../src/modules/restock-alerts/restock-alerts.dispatcher';
import { deleteItData, randCode, warmPool } from './helpers';

/**
 * `claim()` nhận đúng tối đa `limit` dòng báo hàng về trên Postgres THẬT, kể cả khi planner buộc nested loop (tắt hash join,
 * materialize, hash aggregate, merge join, sort; ba cờ đầu một mình KHÔNG tái hiện trên Postgres 16, cần thêm hai cờ sau): `WHERE id IN (SELECT … LIMIT n FOR UPDATE SKIP LOCKED)` từng có thể lặp lại lớp con và nhận quá trần.
 */
describe('restock claim: trần số dòng mỗi lượt (real Postgres)', () => {
  let prisma: PrismaService;
  const userIds: string[] = [];
  const productIds: string[] = [];

  /** PrismaService giả chỉ đổi $transaction: đặt cờ planner (SET LOCAL, chỉ sống trong transaction này) trước khi chạy hàm thật. */
  const forcedNestedLoop = (real: PrismaService): PrismaService =>
    ({
      $transaction: <T>(fn: (tx: never) => Promise<T>) =>
        real.$transaction(async (tx) => {
          await tx.$executeRawUnsafe('SET LOCAL enable_hashjoin = off');
          await tx.$executeRawUnsafe('SET LOCAL enable_material = off');
          await tx.$executeRawUnsafe('SET LOCAL enable_hashagg = off');
          await tx.$executeRawUnsafe('SET LOCAL enable_mergejoin = off');
          await tx.$executeRawUnsafe('SET LOCAL enable_sort = off');
          return fn(tx as never);
        }),
    }) as unknown as PrismaService;

  async function seed(total: number) {
    const tag = randCode(6);
    const product = await prisma.product.create({
      data: {
        brand: 'IT',
        slug: `itcc-${tag.toLowerCase()}`,
        name: `Claim cap ${tag}`,
        description: 'IT',
        basePrice: 100_000,
        variations: { create: [{ sku: `ITCC-${tag}-0`, name: 'Loại 0', attributes: {}, retailPrice: 100_000, stock: 50 }] },
      },
      include: { variations: true },
    });
    productIds.push(product.id);
    const variationId = product.variations[0]!.id;
    await prisma.user.createMany({ data: Array.from({ length: total }, (_, i) => ({ referralCode: `${tag}${i}`.slice(0, 12).padEnd(12, 'Z'), fullName: `IT cc ${i}` })) });
    const users = await prisma.user.findMany({ where: { fullName: { startsWith: 'IT cc ' }, referralCode: { startsWith: tag } }, select: { id: true } });
    userIds.push(...users.map((u) => u.id));
    const created = new Date(Date.now() - 2 * 3600_000);
    await prisma.restockAlert.createMany({ data: users.map((u, i) => ({ userId: u.id, variationId, createdAt: new Date(created.getTime() + i) })) });
    return { variationId, total: users.length };
  }

  const claimOnce = (d: RestockAlertsDispatcher, variationId: string, limit: number) =>
    (d as unknown as { claim(v: string, l: number, now: Date): Promise<Array<{ id: string }>> }).claim(variationId, limit, new Date());

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
  });

  afterAll(async () => {
    await deleteItData(prisma, { userIds, productIds });
    await prisma.$disconnect();
  });

  it('130 đăng ký chờ, trần 100, nested loop ép buộc: lượt đầu đúng 100, lượt sau đúng 30, không dòng nào nhận hai lần', async () => {
    const { variationId, total } = await seed(130);
    expect(total).toBe(130);
    const d = new RestockAlertsDispatcher(forcedNestedLoop(prisma), {} as RestockAlertsService, {} as NotificationsService);
    const warn = jest.spyOn((d as unknown as { logger: { warn(m: string): void } }).logger, 'warn');
    const first = await claimOnce(d, variationId, 100);
    expect(first).toHaveLength(100);
    // Không dựa vào bước cắt dòng dư: CTE đã giới hạn đúng 100 (không có cảnh báo "trả dòng dư về chờ"),
    expect(warn).not.toHaveBeenCalled();
    // DB đang có đúng 100 dòng bị nhận và 30 dòng còn chờ.
    expect(await prisma.restockAlert.count({ where: { variationId, notifiedAt: { not: null } } })).toBe(100);
    expect(await prisma.restockAlert.count({ where: { variationId, notifiedAt: null } })).toBe(30);
    const second = await claimOnce(d, variationId, 100);
    expect(second).toHaveLength(30);
    expect(new Set([...first, ...second].map((r) => r.id)).size).toBe(130);
    expect(await prisma.restockAlert.count({ where: { variationId, notifiedAt: null } })).toBe(0);
  });

  it('kế hoạch mặc định (không ép planner): cũng đúng 100 trên 130 dòng', async () => {
    const { variationId } = await seed(130);
    const d = new RestockAlertsDispatcher(prisma, {} as RestockAlertsService, {} as NotificationsService);
    expect(await claimOnce(d, variationId, 100)).toHaveLength(100);
  });
});
