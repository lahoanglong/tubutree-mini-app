import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { PancakeOrderService } from '../../src/modules/integrations/pancake/pancake-order.service';
import { createOrder, createUser, randCode, warmPool } from './helpers';

/**
 * P-T1-507 trên Postgres THẬT: cột pancakePushStatus là String? và đơn mới để NULL. `NOT: { pancakePushStatus: 'STALE' }` ra NOT (NULL = 'STALE') = NULL
 * nên markStale không khớp dòng nào và lặng lẽ bỏ qua đơn chưa từng có trạng thái đẩy (không đánh STALE, không in cảnh báo).
 */
describe('PancakeOrderService.markStale (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  type Order = { id: string; code: string; status: string };
  const markStale = (order: Order, warn: jest.Mock) =>
    (PancakeOrderService.prototype as unknown as { markStale: (this: unknown, o: Order, why: string) => Promise<void> }).markStale.call({ prisma, logger: { warn } }, order, 'đơn đã ở trạng thái DELIVERED mà chưa từng lên Pancake');
  const statusOf = async (id: string) => (await prisma.order.findUniqueOrThrow({ where: { id } })).pancakePushStatus;

  it('đơn chưa từng có trạng thái đẩy (NULL): markStale đánh STALE và in cảnh báo', async () => {
    const user = await createUser(prisma);
    const order = await createOrder(prisma, { userId: user.id, status: 'DELIVERED' });
    expect(await statusOf(order.id)).toBeNull();
    const warn = jest.fn();
    await markStale(order, warn);
    expect(await statusOf(order.id)).toBe('STALE');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('đơn đã STALE: markStale không ghi lại và không cảnh báo thêm', async () => {
    const user = await createUser(prisma);
    const order = await createOrder(prisma, { userId: user.id, status: 'DELIVERED', pancakePushStatus: 'STALE' });
    const warn = jest.fn();
    await markStale(order, warn);
    expect(await statusOf(order.id)).toBe('STALE');
    expect(warn).not.toHaveBeenCalled();
  });

  it('đơn đang PENDING: markStale vẫn đánh STALE; đơn đã có mã Pancake thì để yên', async () => {
    const user = await createUser(prisma);
    const pending = await createOrder(prisma, { userId: user.id, status: 'DELIVERED', pancakePushStatus: 'PENDING' });
    await markStale(pending, jest.fn());
    expect(await statusOf(pending.id)).toBe('STALE');
    const pushed = await createOrder(prisma, { userId: user.id, status: 'DELIVERED', pancakeOrderId: `pk-${randCode(8)}` });
    const warn = jest.fn();
    await markStale(pushed, warn);
    expect(await statusOf(pushed.id)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });
});
