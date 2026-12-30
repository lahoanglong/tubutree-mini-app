import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ATTENTION_CANCEL_PENDING, ATTENTION_TOTAL_MISMATCH, ATTENTION_UNDERPAID } from '../../src/modules/integrations/pancake/pancake-attention';
import { PancakePushReconcileService } from '../../src/modules/integrations/pancake/pancake-push-reconcile.service';
import { createOrder, createUser, randCode, warmPool } from './helpers';

/**
 * Cờ "Cần xử lý Pancake" ghi trước khi một bản sửa đường huỷ lên bản không còn sự kiện nào chạy lại để gỡ: cron phải quét.
 */
describe('PancakePushReconcileService: gỡ cờ của đơn đã huỷ ở cả hai bên (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let svc: PancakePushReconcileService;
  const stale = `${ATTENTION_TOTAL_MISMATCH}: COD 385.000đ, Tubu 352.000đ`;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    const client = { isConfigured: () => true };
    const pancake = { enqueuePush: jest.fn(), enqueueCancel: jest.fn(), enqueuePayment: jest.fn(), sweepSettledFailedJobs: jest.fn().mockResolvedValue(0) };
    svc = new PancakePushReconcileService(prisma, client as never, pancake as never, { alert: jest.fn() } as never);
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  const make = async (over: Record<string, unknown>) => {
    const user = await createUser(prisma);
    return createOrder(prisma, { userId: user.id, status: 'CANCELLED', pancakeAttention: stale, pancakeAttentionAt: new Date(), ...over });
  };
  const after = async (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, select: { pancakeAttention: true, pancakeAttentionAt: true } });
  const pk = () => `pk-${randCode(8)}`;
  const flip = (orderId: string, actorType: 'PANCAKE' | 'ADMIN') =>
    prisma.orderStatusHistory.create({ data: { orderId, fromStatus: 'CONFIRMED', toStatus: 'CANCELLED', actorType } });

  it('Pancake đã huỷ, không tìm thấy, chưa từng lên, hoặc chính Pancake huỷ: rời hàng đợi', async () => {
    const orders = [
      await make({ pancakeOrderId: pk(), pancakeCancelStatus: 'CANCELLED' }),
      await make({ pancakeOrderId: pk(), pancakeCancelStatus: 'NOT_FOUND' }),
      await make({ pancakeOrderId: null }),
      await make({ pancakeOrderId: pk() }),
    ];
    await flip(orders[3]!.id, 'PANCAKE');
    await svc.reconcile();
    for (const o of orders) expect(await after(o.id)).toEqual({ pancakeAttention: null, pancakeAttentionAt: null });
  });

  it('Pancake chưa huỷ, hoặc không chắc đã huỷ, hoặc đơn còn mở: ở lại', async () => {
    const waiting = `${ATTENTION_CANCEL_PENDING} (đơn Pancake #1)`;
    const orders = [
      await make({ pancakeOrderId: pk(), pancakeCancelStatus: 'PENDING', pancakeAttention: waiting }),
      await make({ pancakeOrderId: pk(), pancakeCancelStatus: 'FAILED', pancakeAttention: waiting }),
      await make({ pancakeOrderId: pk(), pancakeCancelStatus: 'TOO_LATE' }),
      await make({ pancakeOrderId: null, pancakePushClaimedAt: new Date() }),
      await make({ pancakeOrderId: pk() }),
      await make({ pancakeOrderId: pk(), status: 'CONFIRMED' }),
    ];
    await flip(orders[4]!.id, 'ADMIN');
    await svc.reconcile();
    for (const o of orders) expect((await after(o.id)).pancakeAttention).not.toBeNull();
  });

  it('còn việc tiền thật (khách chuyển thiếu, đơn đã thu tiền mà lệch tổng): ở lại', async () => {
    const under = await make({ pancakeOrderId: pk(), pancakeCancelStatus: 'CANCELLED', pancakeAttention: `${ATTENTION_UNDERPAID}: còn thiếu 1đ` });
    const paid = await make({ pancakeOrderId: pk(), pancakeCancelStatus: 'CANCELLED', paymentStatus: 'PAID' });
    await svc.reconcile();
    expect((await after(under.id)).pancakeAttention).toContain(ATTENTION_UNDERPAID);
    expect((await after(paid.id)).pancakeAttention).toBe(stale);
  });
});
