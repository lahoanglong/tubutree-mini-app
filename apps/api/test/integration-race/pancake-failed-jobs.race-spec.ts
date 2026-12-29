import { ConflictException } from '@nestjs/common';
import { Queue, Worker, type Job } from 'bullmq';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { PancakeOrderService } from '../../src/modules/integrations/pancake/pancake-order.service';
import { PancakePushProcessor } from '../../src/modules/integrations/pancake/pancake-push.processor';
import { PancakePushReconcileService } from '../../src/modules/integrations/pancake/pancake-push-reconcile.service';
import type { PancakeClient } from '../../src/modules/integrations/pancake/pancake.client';
import { PancakeApiError, PancakePushSettlingError } from '../../src/modules/integrations/pancake/pancake-outbound';
import { PANCAKE_JOB_PUSH } from '../../src/modules/integrations/pancake/pancake-queue';
import type { GomdonAlertService } from '../../src/modules/integrations/gomdon/gomdon-alert.service';
import { PancakeSyncHooks } from '../../src/modules/integrations/pancake/pancake-sync-hooks';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { OrdersService } from '../../src/modules/orders/orders.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { CouponsService } from '../../src/modules/coupons/coupons.service';
import { PANCAKE_FORBIDDEN_ERROR_PREFIX } from '@tubutree/shared-types';
import { createOrder, createUser, randCode, sleep } from './helpers';

/**
 * Job push lỗi trên Postgres THẬT + BullMQ/Redis THẬT (gói hi): đơn lỗi vĩnh viễn rồi bị huỷ thì job lỗi bị gỡ; "Đẩy lại" khi job
 * lỗi cũ còn thì job mới thật sự chạy (BullMQ bỏ qua add khi jobId còn ở tập failed); 401 hàng loạt không đốt lượt từng đơn mà cron
 * chỉ dò bằng một đơn. Stub: PancakeClient (HTTP). Cần Redis rác, ví dụ:
 *   docker run --rm -d --tmpfs /data -p 46550:6379 --name hi-redis redis:7-alpine
 *   TEST_REDIS_URL=redis://127.0.0.1:46550 npx jest -c test/integration-race/jest.config.js --runInBand pancake-failed-jobs
 */
const url = process.env.TEST_REDIS_URL;
(url ? describe : describe.skip)('Pancake job lỗi (Postgres + Redis thật)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: PancakeOrderService;
  let reconcile: PancakePushReconcileService;
  let queue: Queue;
  let worker: Worker;
  const mine = new Set<string>();

  const client = {
    isConfigured: jest.fn().mockReturnValue(true),
    createOrder: jest.fn(),
    searchOrders: jest.fn().mockResolvedValue([]),
    resolveOrderTags: jest.fn().mockResolvedValue([]),
    // Đọc lại sau lệnh tạo: đơn có thật và đúng tiền của `order()`, khách đã trả thì COD 0. Trả rỗng thì service báo "không tìm thấy đơn" muộn 0,5 giây,
    // rơi vào ca sau.
    getOrder: jest.fn(async (id: string) => {
      const paid = (await prisma.order.count({ where: { pancakeOrderId: id, paymentStatus: 'PAID' } })) > 0;
      return { id, status: 0, total_price: 100_000, total_price_after_sub_discount: 100_000, total_discount: 0, shipping_fee: 30_000, cod: paid ? 0 : 130_000 };
    }),
    updateOrder: jest.fn(),
  };
  const alerts = { alert: jest.fn().mockResolvedValue(undefined), resolveKinds: jest.fn().mockResolvedValue(0) };

  const connection = () => {
    const u = new URL(url as string);
    const db = Number(u.pathname.replace(/^\//, ''));
    return { host: u.hostname, port: Number(u.port) || 6379, ...(Number.isInteger(db) && db > 0 ? { db } : {}), maxRetriesPerRequest: null as null };
  };

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [PrismaModule] }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    // Nhật ký MỌI giá trị pancakeErrorKind từng được ghi (không lấy mẫu): trigger AFTER UPDATE ghi lại mỗi lần cột đổi giá trị.
    await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS it_hi_kind_log');
    await prisma.$executeRawUnsafe('CREATE TABLE it_hi_kind_log (id bigserial PRIMARY KEY, order_id text NOT NULL, kind text)');
    await prisma.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION it_hi_kind_log_fn() RETURNS trigger AS $$
      BEGIN INSERT INTO it_hi_kind_log (order_id, kind) VALUES (NEW.id, NEW."pancakeErrorKind"); RETURN NEW; END; $$ LANGUAGE plpgsql`);
    await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS it_hi_kind_log_trg ON orders');
    await prisma.$executeRawUnsafe(`CREATE TRIGGER it_hi_kind_log_trg AFTER UPDATE ON orders FOR EACH ROW
      WHEN (OLD."pancakeErrorKind" IS DISTINCT FROM NEW."pancakeErrorKind") EXECUTE FUNCTION it_hi_kind_log_fn()`);
    const name = `it-hi-pancake-push-${Date.now()}`;
    queue = new Queue(name, {
      connection: connection(),
      defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 20 }, removeOnComplete: 1000, removeOnFail: { age: 30 * 24 * 3600, count: 1000 } },
    });
    service = new PancakeOrderService(prisma, client as unknown as PancakeClient, queue, undefined, alerts as unknown as GomdonAlertService);
    reconcile = new PancakePushReconcileService(prisma, client as unknown as PancakeClient, service, alerts as unknown as GomdonAlertService);
    const processor = new PancakePushProcessor(service);
    worker = new Worker(name, (job: Job) => processor.process(job), { connection: connection(), concurrency: 4 });
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS it_hi_kind_log_trg ON orders').catch(() => undefined);
      await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS it_hi_kind_log_fn()').catch(() => undefined);
      await prisma.$executeRawUnsafe('DROP TABLE IF EXISTS it_hi_kind_log').catch(() => undefined);
    }
    await worker?.close();
    await queue?.close();
    if (prisma) {
      // Đơn STALE của spec (có ca đặt createdAt năm 2000) ở lại DB dùng chung sẽ xếp đầu danh sách đơn kẹt "cũ nhất trước, cắt 20 dòng"
      // của Sức khoẻ hệ thống và đẩy đơn kẹt của spec khác ra ngoài. Worker đã đóng nên không còn job nào chạm chúng.
      const stale = await prisma.order.findMany({ where: { code: { in: [...mine] }, pancakeOrderId: null, pancakePushStatus: 'STALE' }, select: { id: true } });
      const ids = stale.map((o) => o.id);
      await prisma.orderItem.deleteMany({ where: { orderId: { in: ids } } });
      await prisma.order.deleteMany({ where: { id: { in: ids } } });
    }
    await moduleRef?.close();
  });

  beforeEach(() => {
    client.createOrder.mockReset();
  });

  const tubuVariationId = async () => {
    const tag = randCode(8);
    const product = await prisma.product.create({
      data: { pancakeId: `ithi-p-${tag}`, fulfilment: 'TUBU', brand: 'IT', slug: `ithi-${tag.toLowerCase()}`, name: `SP ${tag}`, description: 'IT', basePrice: 100_000 },
    });
    const v = await prisma.variation.create({
      data: { pancakeId: `ithi-v-${tag}`, productId: product.id, sku: `ITHI-${tag}`, name: '1kg', attributes: {}, retailPrice: 100_000, stock: 20 },
    });
    return v.id;
  };

  const order = async () => {
    const buyer = await createUser(prisma);
    const o = await createOrder(prisma, {
      userId: buyer.id,
      total: 130_000,
      subtotal: 100_000,
      shippingFee: 30_000,
      items: { create: [{ variationId: await tubuVariationId(), productName: 'SP IT', variationName: '1kg', unitPrice: 100_000, quantity: 1, total: 100_000 }] },
    });
    mine.add(o.code);
    return o;
  };

  /** Đơn của spec khác còn trong DB dùng chung: cron thật có thể kéo chúng vào hàng đợi này, trả lỗi tạm để chúng không đổi trạng thái. */
  const respond = (byMine: (code: string) => unknown) =>
    client.createOrder.mockImplementation(async (body: { custom_id: string }) => {
      if (!mine.has(body.custom_id)) throw new PancakeApiError('Pancake trả 503 (đơn ngoài spec)', true, false, 503);
      return byMine(body.custom_id);
    });
  const calls = () => client.createOrder.mock.calls.filter(([b]) => mine.has((b as { custom_id: string }).custom_id)).length;

  const until = async (cond: () => Promise<boolean>, ms = 15_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await cond()) return;
      await sleep(50);
    }
    throw new Error('hết giờ chờ điều kiện');
  };

  /**
   * prisma bọc: sau khi `order.<method>` thật (đúng một lần, lệnh gọi đầu thoả `when`) trả bản chụp, chạy `hook` rồi mới giao bản chụp CŨ cho
   * người gọi. Dựng đúng khe "đọc rồi ghi" mà một câu ghi có điều kiện phải chịu được.
   */
  const prismaStaleRead = (method: string, hook: () => Promise<void>, when: (args: unknown) => boolean = () => true) => {
    let fired = false;
    return new Proxy(prisma, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (prop !== 'order') return typeof value === 'function' ? value.bind(target) : value;
        return new Proxy(value, {
          get(model, m) {
            const fn = Reflect.get(model, m, model);
            if (m !== method) return typeof fn === 'function' ? fn.bind(model) : fn;
            return async (args: unknown) => {
              const snapshot = await fn.call(model, args);
              if (!fired && when(args)) {
                fired = true;
                await hook();
              }
              return snapshot;
            };
          },
        });
      },
    });
  };

  it('đơn lỗi vĩnh viễn → huỷ đơn → job lỗi bị gỡ khỏi tập failed', async () => {
    const o = await order();
    respond(() => {
      throw new PancakeApiError('Pancake trả 422 khi tạo đơn: [tags]: is invalid', false, false, 422);
    });
    await service.enqueuePush(o.id);
    await until(async () => (await queue.getJob(o.id))?.getState().then((s) => s === 'failed') ?? false);
    const failed = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(failed).toMatchObject({ pancakePushStatus: 'FAILED', pancakeErrorKind: 'REJECTED' });

    await prisma.order.update({ where: { id: o.id }, data: { status: 'CANCELLED', reversalEffectsAt: new Date() } });
    expect(await service.sweepSettledFailedJobs(500)).toBeGreaterThanOrEqual(1);
    expect(await queue.getJob(o.id)).toBeUndefined();
  });

  it('huỷ đơn qua đường huỷ thật (OrderStatusService → PancakeSyncHooks.afterLocalCancel), đơn chưa từng claim: job push lỗi bị gỡ', async () => {
    const cancelApp = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        LoyaltyService,
        OrderReversalService,
        OrderStatusService,
        OrdersService,
        { provide: PancakeSyncHooks, useValue: new PancakeSyncHooks(prisma, client as unknown as PancakeClient, queue) },
        { provide: CartService, useValue: {} },
        { provide: AffiliateService, useValue: { reverseCommissionsForOrder: jest.fn().mockResolvedValue(undefined), lockCommissionsForOrder: jest.fn() } },
        { provide: NotificationsService, useValue: { notify: jest.fn().mockResolvedValue(undefined), notifySafe: jest.fn().mockResolvedValue(true) } },
        { provide: FlashSaleService, useValue: { restore: jest.fn().mockResolvedValue(undefined) } },
        { provide: CouponsService, useValue: { release: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile();
    await cancelApp.init();
    try {
      const o = await order();
      respond(() => {
        throw new PancakeApiError('Pancake trả 422 khi tạo đơn: [tags]: is invalid', false, false, 422);
      });
      await service.enqueuePush(o.id);
      await until(async () => (await queue.getJob(o.id))?.getState().then((st) => st === 'failed') ?? false);
      const failed = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
      expect(failed.pancakePushClaimedAt).toBeNull();

      const staff = await createUser(prisma, { role: 'ADMIN' });
      await cancelApp.get(OrderStatusService).setStatus(o.id, 'CANCELLED', { actorType: 'ADMIN', actorId: staff.id });
      expect(await queue.getJob(o.id)).toBeUndefined();
    } finally {
      await cancelApp.close();
    }
  });

  it('huỷ đơn qua enqueueCancel cũng gỡ job push lỗi của đơn', async () => {
    const o = await order();
    respond(() => {
      throw new PancakeApiError('Pancake trả 422 khi tạo đơn', false, false, 422);
    });
    await service.enqueuePush(o.id);
    await until(async () => (await queue.getJob(o.id))?.getState().then((s) => s === 'failed') ?? false);
    await prisma.order.update({ where: { id: o.id }, data: { status: 'CANCELLED', reversalEffectsAt: new Date() } });
    await service.enqueueCancel(o.id);
    expect(await queue.getJob(o.id)).toBeUndefined();
  });

  it('"Đẩy lại" khi job lỗi cũ còn: job mới thật sự chạy và đơn lên Pancake', async () => {
    const o = await order();
    respond(() => {
      throw new PancakeApiError('Pancake trả 422 khi tạo đơn', false, false, 422);
    });
    await service.enqueuePush(o.id);
    await until(async () => (await queue.getJob(o.id))?.getState().then((s) => s === 'failed') ?? false);
    const before = calls();

    const pkId = `pk-${randCode(8)}`;
    respond(() => ({ success: true, data: { id: pkId } }));
    await service.retryPushByAdmin('admin-it', o.code);
    await until(async () => (await prisma.order.findUniqueOrThrow({ where: { id: o.id } })).pancakeOrderId === pkId);
    expect(calls()).toBe(before + 1);
    const done = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
    expect(done).toMatchObject({ pancakePushStatus: 'SYNCED', pancakeErrorKind: null, pancakeSyncError: null });
    expect(await queue.getJob(o.id).then((j) => j?.getState())).not.toBe('failed');
  });

  it('401 hàng loạt: không đốt lượt từng đơn, không báo từng đơn; cron chỉ dò bằng MỘT đơn, dò thành công thì thả cả nhóm', async () => {
    const orders = await Promise.all([order(), order(), order(), order()]);
    respond(() => {
      throw new PancakeApiError('Pancake trả 401 khi tạo đơn: invalid api key', false, false, 401);
    });
    alerts.alert.mockClear();
    await Promise.all(orders.map((o) => service.enqueuePush(o.id)));
    const ids = orders.map((o) => o.id);
    await until(async () => (await prisma.order.count({ where: { id: { in: ids }, pancakeErrorKind: 'CONFIG', pancakePushStatus: 'FAILED', pancakePushAttempts: 0 } })) === 4);
    const rows = await prisma.order.findMany({ where: { id: { in: ids } } });
    for (const r of rows) {
      expect(r.pancakePushAttempts).toBe(0);
      expect(r.pancakeAttention).toBeNull();
    }
    expect(calls()).toBe(4);
    expect(alerts.alert.mock.calls.filter(([code]) => orders.some((o) => o.code === code))).toHaveLength(0);

    // Cron: nhóm CONFIG nghỉ, chỉ một đơn được dò.
    await prisma.order.updateMany({ where: { id: { in: ids } }, data: { createdAt: new Date(Date.now() - 30 * 60_000), pancakeLastAttemptAt: new Date(Date.now() - 2 * 3_600_000) } });
    await reconcile.reconcile();
    await until(async () => calls() >= 5);
    await sleep(300);
    expect(calls()).toBe(5);

    // Khoá đã đúng lại: lần dò kế tiếp thành công và thả cả nhóm.
    respond((code) => ({ success: true, data: { id: `pk-${code}` } }));
    await prisma.order.updateMany({ where: { id: { in: ids }, pancakeOrderId: null }, data: { pancakeLastAttemptAt: new Date(Date.now() - 2 * 3_600_000) } });
    await reconcile.reconcile();
    await until(async () => (await prisma.order.count({ where: { id: { in: ids }, pancakeOrderId: { not: null } } })) >= 1);
    await sleep(300);
    const after = await prisma.order.findMany({ where: { id: { in: ids } } });
    expect(after.filter((r) => r.pancakeOrderId === null).every((r) => r.pancakeErrorKind === 'CONFIG_RECHECK')).toBe(true);
  });

  /** Hai tick của luồng PROD: tick 1 X bị 401/403 (CONFIG) rồi Y đẩy được (X → CONFIG_RECHECK); tick 2 là cron nhặt lại X. */
  const tickOne = async () => {
    const [x, y] = await Promise.all([order(), order()]);
    let key: 'bad' | 'good' = 'bad';
    respond((code) => {
      if (code === x.code && key === 'bad') throw new PancakeApiError('Pancake trả 403 khi tạo đơn: forbidden', false, false, 403);
      return { success: true, data: { id: `pk-${code}` } };
    });
    alerts.alert.mockClear();
    await service.enqueuePush(x.id);
    await until(async () => {
      const r = await prisma.order.findUniqueOrThrow({ where: { id: x.id } });
      return r.pancakePushStatus === 'FAILED' && r.pancakePushAttempts === 0;
    });
    const afterOne = await prisma.order.findUniqueOrThrow({ where: { id: x.id } });
    expect(afterOne).toMatchObject({ pancakeErrorKind: 'CONFIG', pancakePushAttempts: 0, pancakeAttention: null });

    await service.enqueuePush(y.id);
    await until(async () => (await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakeErrorKind === 'CONFIG_RECHECK');
    const callsOfX = () => client.createOrder.mock.calls.filter(([body]) => (body as { custom_id: string }).custom_id === x.code).length;
    // Tick 2: pushStale lấy lô 50 đơn xếp theo lần thử cuối cũ nhất trước, chưa từng thử đứng đầu (DB dùng chung với spec khác). Để X chắc chắn
    // trong lô: đóng dấu mọi đơn chưa từng thử khác, rồi đặt lần thử cuối của X cũ hơn mọi đơn còn lại. Rồi gọi reconcile() lặp (có giới hạn)
    // tới khi X thật sự bị đẩy lại thêm một lần.
    const runTick2 = async () => {
      await prisma.order.updateMany({ where: { pancakeOrderId: null, id: { not: x.id }, pancakeLastAttemptAt: null }, data: { pancakeLastAttemptAt: new Date() } });
      await prisma.order.update({ where: { id: x.id }, data: { createdAt: new Date(Date.now() - 30 * 60_000), pancakeLastAttemptAt: new Date(Date.now() - 71 * 3_600_000) } });
      const before = callsOfX();
      for (let i = 0; i < 5 && callsOfX() === before; i++) {
        await reconcile.reconcile();
        const end = Date.now() + 2_000;
        while (callsOfX() === before && Date.now() < end) await sleep(50);
      }
      expect(callsOfX()).toBe(before + 1);
    };
    return { x, callsOfX, runTick2, setKey: (k: 'bad' | 'good') => (key = k) };
  };

  it('luồng PROD hai tick: X 403 → CONFIG; Y đẩy được → X CONFIG_RECHECK; tick 2 X lại 403 → REJECTED (đốt lượt, báo đơn), cron không dò lại ngay', async () => {
    const { x, callsOfX, runTick2 } = await tickOne();
    await runTick2();
    // pushOrder ghi REJECTED trước, markPushFailure (báo đơn) sau: chờ tới khi cả hai xong.
    await until(async () => {
      const r = await prisma.order.findUniqueOrThrow({ where: { id: x.id } });
      return r.pancakeErrorKind === 'REJECTED' && r.pancakeAttention != null;
    });
    const row = await prisma.order.findUniqueOrThrow({ where: { id: x.id } });
    expect(row.pancakeOrderId).toBeNull();
    expect(row.pancakePushAttempts).toBeGreaterThanOrEqual(1);
    expect(row.pancakeAttention).not.toBeNull();
    expect(callsOfX()).toBe(2);
    await reconcile.reconcile();
    await sleep(300);
    expect(callsOfX()).toBe(2);
  });

  it('luồng PROD hai tick: tick 2 X đẩy được → loại lỗi về null, không có attention', async () => {
    const { x, runTick2, setKey } = await tickOne();
    setKey('good');
    await runTick2();
    await until(async () => (await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakeOrderId != null);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: x.id } });
    expect(row).toMatchObject({ pancakePushStatus: 'SYNCED', pancakeErrorKind: null, pancakeAttention: null });
  });

  it('khoá hỏng thật (nhiều đơn 401, không đơn nào đẩy được): tất cả CONFIG, không đốt lượt, không báo từng đơn', async () => {
    const orders = await Promise.all([order(), order(), order()]);
    respond(() => {
      throw new PancakeApiError('Pancake trả 401 khi tạo đơn: invalid api key', false, false, 401);
    });
    alerts.alert.mockClear();
    await Promise.all(orders.map((o) => service.enqueuePush(o.id)));
    const ids = orders.map((o) => o.id);
    await until(async () => (await prisma.order.count({ where: { id: { in: ids }, pancakeErrorKind: 'CONFIG', pancakePushStatus: 'FAILED', pancakePushAttempts: 0 } })) === 3);
    const rows = await prisma.order.findMany({ where: { id: { in: ids } } });
    for (const r of rows) expect(r).toMatchObject({ pancakePushAttempts: 0, pancakeAttention: null });
    expect(alerts.alert.mock.calls.filter(([code]) => orders.some((o) => o.code === code))).toHaveLength(0);
  });

  /** Mọi giá trị pancakeErrorKind đơn từng được ghi (theo thứ tự), từ nhật ký trigger. */
  const kindsWritten = async (orderId: string) =>
    (await prisma.$queryRawUnsafe<{ kind: string | null }[]>('SELECT kind FROM it_hi_kind_log WHERE order_id = $1 ORDER BY id', orderId)).map((r) => r.kind);

  const retryThen403 = async (seed: { pancakeErrorKind: string; pancakeSyncError: string | null }) => {
    const x = await order();
    await prisma.order.update({ where: { id: x.id }, data: { ...seed, pancakePushStatus: 'PENDING' } });
    let n = 0;
    respond((code) => {
      if (code !== x.code) return { success: true, data: { id: `pk-${code}` } };
      n += 1;
      if (n === 1) throw new PancakeApiError('Pancake trả 503 khi tạo đơn', true, false, 503);
      throw new PancakeApiError('Pancake trả 403 khi tạo đơn: forbidden', false, false, 403);
    });
    // Cửa sổ chờ gửi rút còn vài chục ms để lượt thử lại của job (backoff 20ms) tới được lệnh tạo thứ hai; lượt rơi vào cửa sổ chỉ chờ, không gửi.
    const window = jest.replaceProperty(PancakeOrderService, 'SEND_SETTLE_MS', 30);
    try {
      await service.enqueuePush(x.id);
      await until(async () => n >= 2 && (await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakePushStatus !== 'PUSHING');
      await sleep(200);
    } finally {
      window.restore();
    }
    expect(n).toBe(2);
    return { x, row: await prisma.order.findUniqueOrThrow({ where: { id: x.id } }) };
  };

  it('job BullMQ thử lại (503 rồi 403) trên đơn CONFIG_RECHECK → REJECTED; nhật ký trigger chứng minh KHÔNG BAO GIỜ qua CONFIG', async () => {
    const { x, row } = await retryThen403({ pancakeErrorKind: 'CONFIG_RECHECK', pancakeSyncError: null });
    expect(row.pancakeErrorKind).toBe('REJECTED');
    expect(row.pancakeAttention).not.toBeNull();
    const kinds = await kindsWritten(x.id);
    expect(kinds).toContain('REJECTED');
    expect(kinds).not.toContain('CONFIG');
    expect(kinds).not.toContain('TRANSIENT');
  });

  it('đơn REJECTED vì 403 gặp 503 rồi 403 → vẫn REJECTED; nhật ký trigger: không CONFIG, không TRANSIENT, lời lỗi giữ tiền tố', async () => {
    const { x, row } = await retryThen403({ pancakeErrorKind: 'REJECTED', pancakeSyncError: `${PANCAKE_FORBIDDEN_ERROR_PREFIX}Pancake trả 403 cũ` });
    expect(row.pancakeErrorKind).toBe('REJECTED');
    expect(row.pancakeSyncError).toContain(PANCAKE_FORBIDDEN_ERROR_PREFIX);
    const kinds = await kindsWritten(x.id);
    expect(kinds).not.toContain('CONFIG');
    expect(kinds).not.toContain('TRANSIENT');
  });

  it('đơn STALE vừa được thanh toán: không đường tự động nào gọi createOrder, gắn Cần xử lý; "Đẩy lại" của admin vẫn đẩy được', async () => {
    const x = await order();
    await prisma.order.update({ where: { id: x.id }, data: { pancakePushStatus: 'STALE', paymentMethod: 'ZALOPAY', paymentStatus: 'PAID' } });
    const pk = `pk-${randCode(8)}`;
    respond(() => ({ success: true, data: { id: pk } }));
    const callsOfX = () => client.createOrder.mock.calls.filter(([body]) => (body as { custom_id: string }).custom_id === x.code).length;
    await service.syncPayment(x.id);
    await service.enqueuePush(x.id);
    await service.enqueuePayment(x.id);
    await sleep(500);
    expect(callsOfX()).toBe(0);
    const stale = await prisma.order.findUniqueOrThrow({ where: { id: x.id } });
    expect(stale).toMatchObject({ pancakePushStatus: 'STALE', pancakeOrderId: null });
    expect(stale.pancakeAttention).toContain('quá hạn tự đẩy');

    await service.retryPushByAdmin('admin-it', x.code);
    await until(async () => (await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakeOrderId === pk);
    expect(callsOfX()).toBe(1);
    // Nhắc "kiểm tra kho rồi Đẩy lại" mở đầu bằng ATTENTION_PUSH_FAILED nên lần đẩy thành công tự gỡ nó.
    // Gỡ nhắc là lần ghi SAU lần ghi pancakeOrderId (CI 07/12: đọc ngay sau khi có pancakeOrderId còn thấy nhắc cũ), nên chờ tới khi gỡ.
    await until(async () => (await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakeAttention === null);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakeAttention).toBeNull();
  });

  it('huỷ đơn STALE vừa thanh toán: đường huỷ gỡ nhắc "kiểm tra kho rồi Đẩy lại"', async () => {
    const x = await order();
    await prisma.order.update({ where: { id: x.id }, data: { pancakePushStatus: 'STALE', paymentMethod: 'ZALOPAY', paymentStatus: 'PAID' } });
    await service.syncPayment(x.id);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakeAttention).not.toBeNull();
    await prisma.order.update({ where: { id: x.id }, data: { status: 'CANCELLED', reversalEffectsAt: new Date() } });
    await service.cancelOnPancake(x.id);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).toMatchObject({ pancakeAttention: null, pancakeCancelStatus: 'NOT_FOUND' });
  });

  /** Lượt đẩy đang bay (createOrder chặn tại cổng); trong lúc đó đơn bị đánh STALE (như markStale của lượt khác), rồi lượt bay mới trả kết quả. */
  const staleWhileInFlight = async (inFlightError: () => Error, jobOpts: { attempts?: number; seed?: Record<string, unknown> } = {}) => {
    const x = await order();
    if (jobOpts.seed) await prisma.order.update({ where: { id: x.id }, data: jobOpts.seed });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    respond(async (code) => {
      if (code !== x.code) return { success: true, data: { id: `pk-${code}` } };
      n += 1;
      if (n === 1) {
        await gate;
        throw inFlightError();
      }
      return { success: true, data: { id: `pk-${code}` } };
    });
    if (jobOpts.attempts) await queue.add(PANCAKE_JOB_PUSH, { orderId: x.id }, { jobId: x.id, attempts: jobOpts.attempts });
    else await service.enqueuePush(x.id);
    await until(async () => n >= 1);
    await prisma.order.update({ where: { id: x.id }, data: { pancakePushStatus: 'STALE' } });
    release();
    await until(async () => {
      const st = await queue.getJob(x.id).then((j) => j?.getState());
      return st === 'completed' || st === 'failed';
    });
    await sleep(300);
    return { x, calls: () => n, row: () => prisma.order.findUniqueOrThrow({ where: { id: x.id } }) };
  };

  it('STALE giữa lúc lượt đẩy đang bay, lượt bay gặp 503, job thử lại: KHÔNG gọi createOrder lần hai, đơn vẫn STALE', async () => {
    const { calls, row } = await staleWhileInFlight(() => new PancakeApiError('Pancake trả 503 khi tạo đơn', true, false, 503));
    expect(calls()).toBe(1);
    expect(await row()).toMatchObject({ pancakePushStatus: 'STALE', pancakeOrderId: null });
  });

  it('STALE giữa lúc lượt đẩy đang bay, lượt bay gặp lỗi dứt khoát (422): vẫn STALE, không FAILED, không gọi lần hai', async () => {
    const { calls, row } = await staleWhileInFlight(() => new PancakeApiError('Pancake trả 422 khi tạo đơn: x', false, false, 422));
    expect(calls()).toBe(1);
    const after = await row();
    expect(after).toMatchObject({ pancakePushStatus: 'STALE', pancakeErrorKind: 'REJECTED', pancakeOrderId: null });
    // Lời nhắc theo cổng "Đẩy lại" của đơn STALE, không phải câu "hệ thống vẫn tự hỏi lại" của đơn thường.
    expect(after.pancakeAttention).toContain('quá hạn tự đẩy');
    expect(after.pancakeAttention).not.toMatch(/tự hỏi lại|tự thử lại/);
  });

  it('STALE giữa lúc lượt đẩy đang bay, lượt cuối của job gặp 503 khi đơn đã quá ân hạn: nhắc STALE, không "Hệ thống tự thử lại mỗi 15 phút"', async () => {
    const { calls, row } = await staleWhileInFlight(() => new PancakeApiError('Pancake trả 503 khi tạo đơn', true, false, 503), {
      attempts: 1,
      seed: { createdAt: new Date(Date.now() - 4 * 24 * 3_600_000) },
    });
    expect(calls()).toBe(1);
    const after = await row();
    expect(after).toMatchObject({ pancakePushStatus: 'STALE', pancakeOrderId: null });
    expect(after.pancakeAttention).toContain('quá hạn tự đẩy');
    expect(after.pancakeAttention).toContain('kiểm tra kho đã giao tay chưa');
    expect(after.pancakeAttention).not.toMatch(/tự hỏi lại|tự thử lại/);
  });

  it('STALE giữa lúc lượt đẩy đang bay, lượt cuối của job gặp 503 (markPushFailure final): vẫn STALE, không FAILED', async () => {
    const { calls, row } = await staleWhileInFlight(() => new PancakeApiError('Pancake trả 503 khi tạo đơn', true, false, 503), { attempts: 1 });
    expect(calls()).toBe(1);
    expect(await row()).toMatchObject({ pancakePushStatus: 'STALE', pancakeOrderId: null });
  });

  it('STALE giữa lúc lượt đẩy đang bay, đơn có loại lỗi cũ cần giữ (REJECTED) gặp 503: câu ghi không còn trường nào mà vẫn chạy đúng trên Postgres, STALE và lời lỗi cũ còn nguyên', async () => {
    const { calls, row } = await staleWhileInFlight(() => new PancakeApiError('Pancake trả 503 khi tạo đơn', true, false, 503), {
      seed: { pancakeErrorKind: 'REJECTED', pancakeSyncError: 'Pancake trả 422 cũ' },
    });
    expect(calls()).toBe(1);
    expect(await row()).toMatchObject({ pancakePushStatus: 'STALE', pancakeErrorKind: 'REJECTED', pancakeSyncError: 'Pancake trả 422 cũ' });
  });

  it('tiến trình đẩy chết giữa chừng để lại PUSHING quá hạn thuê, rồi job gặp lỗi DATA trước claim: ghi DATA, FAILED và "Cần xử lý" (không kẹt PUSHING)', async () => {
    const x = await order();
    await prisma.order.update({
      where: { id: x.id },
      data: {
        pancakePushStatus: 'PUSHING',
        pancakeLastAttemptAt: new Date(Date.now() - PancakeOrderService.PUSH_LEASE_MS - 5_000),
        shippingAddress: { recipient: 'A', phone: '', street: 'S' },
      },
    });
    respond(() => ({ success: true, data: { id: 'pk-unused' } }));
    await service.enqueuePush(x.id);
    await until(async () => {
      const r = await prisma.order.findUniqueOrThrow({ where: { id: x.id } });
      return r.pancakeErrorKind === 'DATA' && r.pancakePushStatus === 'FAILED' && r.pancakeAttention != null;
    });
    expect(calls()).toBe(0);
  });

  it('"Đẩy lại" đọc xong quyết định thì lượt khác claim PUSHING trong hạn thuê: 409, không xếp job, createOrder đúng MỘT lần (không hai đơn kho)', async () => {
    const x = await order();
    await prisma.order.update({ where: { id: x.id }, data: { pancakePushStatus: 'FAILED', pancakePushAttempts: 2, createdAt: new Date(Date.now() - 20 * 60_000) } });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const pk = `pk-${randCode(8)}`;
    respond(async (code) => {
      if (code !== x.code) return { success: true, data: { id: `pk-${code}` } };
      n += 1;
      await gate;
      return { success: true, data: { id: pk } };
    });
    // Dịch vụ thứ hai bọc prisma: findFirst của retryPushByAdmin trả bản chụp (đơn chưa PUSHING), rồi job push thật claim đơn và vào createOrder
    // TRƯỚC khi bản chụp cũ về tay retryPushByAdmin. Đúng khe giữa "đọc quyết định" và "đặt PENDING".
    const racing = new PancakeOrderService(
      prismaStaleRead('findFirst', async () => {
        await service.enqueuePush(x.id);
        await until(async () => n >= 1);
      }),
      client as unknown as PancakeClient,
      queue,
      undefined,
      alerts as unknown as GomdonAlertService,
    );
    const enqueued = jest.spyOn(racing, 'enqueuePush');
    let other: Promise<unknown> = Promise.resolve();
    try {
      await expect(racing.retryPushByAdmin('admin-it', x.code)).rejects.toBeInstanceOf(ConflictException);
      expect(enqueued).not.toHaveBeenCalled();
      // Job thanh toán / cron chạm đơn ngay sau đó: nếu "Đẩy lại" đã đè PENDING thì lượt này claim được và tạo đơn kho lần hai.
      other = service.pushOrder(x.id).catch(() => undefined);
      await sleep(300);
    } finally {
      release(); // không nhả cổng thì lượt đang bay treo mãi và afterAll không đóng được worker khi ca đỏ
    }
    await other;
    await until(async () => (await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakeOrderId === pk);
    expect(n).toBe(1);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).toMatchObject({ pancakePushStatus: 'SYNCED', pancakePushAttempts: 3 });
  });

  it('"Đẩy lại" đọc xong quyết định thì một lượt gửi lệnh tạo bị hết giờ (dấu gửi vừa đóng): 409 "vừa được gửi", không xếp job, createOrder đúng MỘT lần', async () => {
    const x = await order();
    await prisma.order.update({ where: { id: x.id }, data: { pancakePushStatus: 'FAILED', pancakePushAttempts: 2, createdAt: new Date(Date.now() - 20 * 60_000) } });
    respond((code) => {
      if (code !== x.code) return { success: true, data: { id: `pk-${code}` } };
      throw new PancakeApiError('timeout of 15000ms exceeded', true);
    });
    const racing = new PancakeOrderService(
      prismaStaleRead('findFirst', async () => {
        await expect(service.pushOrder(x.id)).rejects.toMatchObject({ transient: true });
      }),
      client as unknown as PancakeClient,
      queue,
      undefined,
      alerts as unknown as GomdonAlertService,
    );
    const enqueued = jest.spyOn(racing, 'enqueuePush');
    const err = await racing.retryPushByAdmin('admin-it', x.code).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect((err as Error).message).toMatch(/^Đơn .+ vừa được gửi sang Pancake lúc \d\d:\d\d, Pancake có thể đang tạo đơn\. Thử lại sau \d\d:\d\d\.$/);
    expect(enqueued).not.toHaveBeenCalled();
    expect(calls()).toBe(1);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).toMatchObject({ pancakePushStatus: 'PENDING', pancakePushAttempts: 3 });
  });

  it('B đọc đơn lúc CHƯA thanh toán, khách trả tiền và job A claim PUSHING, B ghi trạng thái chờ, job C vào: createOrder đúng MỘT lần', async () => {
    const x = await order();
    await prisma.order.update({ where: { id: x.id }, data: { paymentMethod: 'ZALOPAY', paymentStatus: 'UNPAID', pancakePushStatus: null } });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const pk = `pk-${randCode(8)}`;
    respond(async (code) => {
      if (code !== x.code) return { success: true, data: { id: `pk-${code}` } };
      n += 1;
      await gate;
      return { success: true, data: { id: pk } };
    });
    const status = async () => (await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakePushStatus;
    let a: Promise<unknown> = Promise.resolve();
    let c: Promise<unknown> = Promise.resolve();
    try {
      // B: đọc đơn (chưa thanh toán → cổng WAIT_PAYMENT); trước khi B kịp ghi, khách trả tiền và job thanh toán A claim đơn, vào createOrder.
      const b = new PancakeOrderService(
        prismaStaleRead('findUniqueOrThrow', async () => {
          await prisma.order.update({ where: { id: x.id }, data: { paymentStatus: 'PAID' } });
          a = service.pushOrder(x.id).catch((e: unknown) => e);
          await until(async () => n >= 1);
        }),
        client as unknown as PancakeClient,
        queue,
        undefined,
        alerts as unknown as GomdonAlertService,
      );
      expect(await b.pushOrder(x.id)).toBeNull();
      // Lượt A còn giữ quyền đẩy: B không được ghi WAITING_PAYMENT đè PUSHING (mất lease thì C claim được).
      expect(await status()).toBe('PUSHING');
      // C (cron/hook) chạm đơn ngay sau đó: nếu lease đã mất thì C claim, `findOnPancake` chưa thấy đơn đang bay và tạo đơn kho lần hai.
      c = service.pushOrder(x.id).catch((e: unknown) => e);
      await sleep(300);
    } finally {
      release(); // không nhả cổng thì lượt đang bay treo mãi và afterAll không đóng được worker khi ca đỏ
    }
    await Promise.all([a, c]);
    await until(async () => (await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakeOrderId === pk);
    expect(n).toBe(1);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).toMatchObject({ pancakePushStatus: 'SYNCED', pancakeOrderId: pk });
  });

  it('lượt đẩy lỗi dứt khoát, đơn lên Pancake đúng giữa lúc đọc và lúc gắn nhắc: không còn "Chưa đẩy được…" nằm lại trên đơn đã SYNCED', async () => {
    const x = await order();
    await prisma.order.update({ where: { id: x.id }, data: { pancakePushStatus: 'PENDING' } });
    // Lệnh đọc của failureReminder (có include) trả bản chụp CŨ (chưa có mã Pancake), rồi đơn lên Pancake và saveCreated gỡ nhắc: lời gắn
    // sau đó phải bị câu ghi từ chối trong chính điều kiện `pancakeOrderId IS NULL`.
    const racing = new PancakeOrderService(
      prismaStaleRead(
        'findUnique',
        async () => {
          await prisma.order.update({ where: { id: x.id }, data: { pancakeOrderId: `pk-${randCode(8)}`, pancakePushStatus: 'SYNCED' } });
        },
        (args) => (args as { include?: unknown }).include !== undefined,
      ),
      client as unknown as PancakeClient,
      queue,
      undefined,
      alerts as unknown as GomdonAlertService,
    );
    alerts.alert.mockClear();
    await racing.markPushFailure(x.id, new PancakeApiError('Pancake trả 422 khi tạo đơn: x', false, false, 422), true);
    const after = await prisma.order.findUniqueOrThrow({ where: { id: x.id } });
    expect(after).toMatchObject({ pancakePushStatus: 'SYNCED', pancakeAttention: null });
    expect(alerts.alert.mock.calls.filter(([code]) => code === x.code)).toHaveLength(0);
  });

  it('lượt đẩy lỗi dứt khoát, markOverdue đánh STALE đúng giữa lúc đọc và lúc gắn nhắc: không còn câu "sửa rồi bấm Đẩy lại, hệ thống chỉ hỏi lại" nằm trên đơn STALE', async () => {
    const x = await order();
    await prisma.order.update({ where: { id: x.id }, data: { pancakePushStatus: 'PENDING' } });
    // Lệnh đọc của failureReminder (có include) trả bản chụp CŨ (PENDING), rồi markOverdue đánh STALE: câu ghi lời nhắc thường phải bị từ chối
    // trong chính điều kiện `pancakePushStatus <> 'STALE'`.
    const racing = new PancakeOrderService(
      prismaStaleRead(
        'findUnique',
        async () => {
          await prisma.order.update({ where: { id: x.id }, data: { pancakePushStatus: 'STALE' } });
        },
        (args) => (args as { include?: unknown }).include !== undefined,
      ),
      client as unknown as PancakeClient,
      queue,
      undefined,
      alerts as unknown as GomdonAlertService,
    );
    alerts.alert.mockClear();
    await racing.markPushFailure(x.id, new PancakeApiError('Pancake trả 422 khi tạo đơn: x', false, false, 422), true);
    const after = await prisma.order.findUniqueOrThrow({ where: { id: x.id } });
    expect(after.pancakePushStatus).toBe('STALE');
    expect(after.pancakeAttention ?? '').not.toMatch(/tự hỏi lại|tự thử lại|hệ thống chỉ hỏi lại/);
    expect(alerts.alert.mock.calls.filter(([code]) => code === x.code)).toHaveLength(0);
  });

  it('cron tự đẩy bỏ qua đơn STALE: không xếp job, không đóng dấu lần thử, không gọi createOrder', async () => {
    const x = await order();
    // Đóng dấu mọi đơn chưa từng thử khác để lô 50 đơn của pushStale (chưa thử đứng đầu) chắc chắn đủ chỗ cho X nếu X còn đủ điều kiện.
    await prisma.order.updateMany({ where: { pancakeOrderId: null, id: { not: x.id }, pancakeLastAttemptAt: null }, data: { pancakeLastAttemptAt: new Date() } });
    await prisma.order.update({ where: { id: x.id }, data: { createdAt: new Date(Date.now() - 30 * 60_000), pancakePushStatus: 'STALE', pancakeLastAttemptAt: null } });
    respond(() => ({ success: true, data: { id: 'pk-unused' } }));
    await reconcile.reconcile();
    await sleep(300);
    expect(await queue.getJob(x.id)).toBeUndefined();
    expect(await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).toMatchObject({ pancakePushStatus: 'STALE', pancakeLastAttemptAt: null });
    expect(client.createOrder.mock.calls.filter(([b]) => (b as { custom_id: string }).custom_id === x.code)).toHaveLength(0);
  });

  it('A1: createOrder hết giờ nhưng Pancake đã lưu đơn và tra theo mã chưa thấy ngay: thử lại TRONG cửa sổ chờ không tạo thêm, cron sau cửa sổ tra thấy và đơn SYNCED (tổng createOrder = 1)', async () => {
    const settle = 1_500;
    const visibleAfter = 500;
    const window = jest.replaceProperty(PancakeOrderService, 'SEND_SETTLE_MS', settle);
    const x = await order();
    await prisma.order.update({ where: { id: x.id }, data: { createdAt: new Date(Date.now() - 30 * 60_000) } });
    // Chừa chỗ trong lô 50 đơn của cron: đơn của spec khác chưa từng thử đứng trước X.
    await prisma.order.updateMany({ where: { pancakeOrderId: null, id: { not: x.id }, pancakeLastAttemptAt: null }, data: { pancakeLastAttemptAt: new Date() } });
    let storedAt = 0;
    const pk = `pk-${randCode(8)}`;
    respond((code) => {
      if (code !== x.code) return { success: true, data: { id: `pk-${code}` } };
      storedAt = Date.now();
      throw new PancakeApiError('timeout of 15000ms exceeded', true);
    });
    client.searchOrders.mockImplementation(async (code: string) =>
      code === x.code && storedAt > 0 && Date.now() >= storedAt + visibleAfter ? [{ id: pk, status: 0, custom_id: x.code }] : [],
    );
    // Cron kéo cả đơn tồn của các ca trên vào hàng đợi: chỉ đếm lệnh tạo của đơn X.
    const callsOfX = () => client.createOrder.mock.calls.filter(([b]) => (b as { custom_id: string }).custom_id === x.code).length;
    const searchesOfX = () => client.searchOrders.mock.calls.filter(([c]) => c === x.code).length;
    try {
      client.searchOrders.mockClear();
      await expect(service.pushOrder(x.id)).rejects.toMatchObject({ transient: true });
      const stamp = (await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakePushClaimedAt;
      expect(stamp).toBeInstanceOf(Date);

      // Thử lại ngay (tra theo mã chưa thấy đơn) rồi lần nữa khi tra đã thấy: cả hai còn trong cửa sổ nên không tra, không tạo.
      await expect(service.pushOrder(x.id)).rejects.toBeInstanceOf(PancakePushSettlingError);
      await sleep(visibleAfter + 100);
      await expect(service.pushOrder(x.id)).rejects.toBeInstanceOf(PancakePushSettlingError);
      expect(callsOfX()).toBe(1);
      expect(searchesOfX()).toBe(0);
      expect(await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).toMatchObject({
        pancakePushStatus: 'PENDING',
        pancakeErrorKind: 'TRANSIENT',
        pancakePushClaimedAt: stamp,
      });

      // Hết cửa sổ: cron nhặt đơn PENDING, job tra theo mã, thấy đơn đã lưu và nhận nó.
      await sleep(Math.max(0, stamp!.getTime() + settle - Date.now()) + 50);
      await reconcile.reconcile();
      await until(async () => (await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).pancakeOrderId === pk);
      expect(callsOfX()).toBe(1);
      expect(searchesOfX()).toBe(1);
      expect(await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).toMatchObject({ pancakePushStatus: 'SYNCED', pancakeOrderId: pk, pancakePushClaimedAt: null });
    } finally {
      window.restore();
      client.searchOrders.mockReset().mockResolvedValue([]);
    }
  });

  it('A2: lượt A chờ Pancake quá hạn thuê; B và C claim nhưng KHÔNG gửi (dấu còn trong cửa sổ); A trả lỗi: câu ghi cuối của A hụt hàng rào, không đè trạng thái (tổng createOrder = 1)', async () => {
    const lease = jest.replaceProperty(PancakeOrderService, 'PUSH_LEASE_MS', 150);
    const x = await order();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    respond(async (code) => {
      if (code !== x.code) return { success: true, data: { id: `pk-${code}` } };
      n += 1;
      await gate;
      throw new PancakeApiError('Pancake trả 503 khi tạo đơn', true, false, 503);
    });
    const row = () => prisma.order.findUniqueOrThrow({ where: { id: x.id } });
    let a: Promise<unknown> = Promise.resolve();
    try {
      a = service.pushOrder(x.id).catch((e: unknown) => e);
      await until(async () => n >= 1);
      await sleep(300); // quá hạn thuê (150ms): B vào được
      const b = await service.pushOrder(x.id).catch((e: unknown) => e);
      expect(b).toBeInstanceOf(PancakePushSettlingError);
      expect(await row()).toMatchObject({ pancakePushStatus: 'PENDING', pancakePushAttempts: 2 });
      const c = await service.pushOrder(x.id).catch((e: unknown) => e);
      expect(c).toBeInstanceOf(PancakePushSettlingError);
    } finally {
      release(); // không nhả cổng thì lượt A treo mãi và afterAll không đóng được worker khi ca đỏ
    }
    expect(await a).toMatchObject({ transient: true });
    lease.restore();
    // Lượt A lỗi 503 SAU khi mất quyền: nếu câu #5 không ghim token thì đơn mang TRANSIENT + lời lỗi của A và PENDING của lượt B bị đè.
    const after = await row();
    expect(after).toMatchObject({ pancakePushStatus: 'PENDING', pancakePushAttempts: 3, pancakeSyncError: null, pancakeOrderId: null });
    expect(after.pancakeErrorKind).toBeNull();
    expect(after.pancakePushClaimedAt).toBeInstanceOf(Date);
    expect(n).toBe(1);
  });

  it('cron dò khoá bị từ chối: đơn dò vừa được một lượt đẩy claim PUSHING giữa lúc chọn và lúc đóng dấu thì mốc lần thử của lượt đó giữ nguyên (token hàng rào)', async () => {
    const x = await order();
    await prisma.order.update({ where: { id: x.id }, data: { pancakeErrorKind: 'CONFIG', pancakePushStatus: 'FAILED', pancakeLastAttemptAt: new Date('2000-01-01T00:00:00Z') } });
    // Đơn lỗi cấu hình của spec khác không được đứng trước X trong lượt dò (cũ nhất trước).
    await prisma.order.updateMany({ where: { pancakeErrorKind: 'CONFIG', id: { not: x.id }, pancakeOrderId: null }, data: { pancakeLastAttemptAt: new Date() } });
    const claimedAt = new Date(Date.now() - 1_000);
    const enqueuePush = jest.fn().mockResolvedValue(undefined);
    const racing = new PancakePushReconcileService(
      prismaStaleRead(
        'findMany',
        async () => {
          await prisma.order.update({ where: { id: x.id }, data: { pancakePushStatus: 'PUSHING', pancakeLastAttemptAt: claimedAt } });
        },
        (args) => (args as { where?: { pancakeErrorKind?: string } }).where?.pancakeErrorKind === 'CONFIG',
      ),
      client as unknown as PancakeClient,
      { enqueuePush, enqueueCancel: jest.fn(), enqueuePayment: jest.fn(), sweepSettledFailedJobs: jest.fn().mockResolvedValue(0) } as unknown as PancakeOrderService,
      alerts as unknown as GomdonAlertService,
    );
    await racing.reconcile();
    expect(enqueuePush.mock.calls.map(([id]) => id)).toContain(x.id);
    expect(await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).toMatchObject({ pancakePushStatus: 'PUSHING', pancakeLastAttemptAt: claimedAt });
  });

  it('A3: Pancake trả lời chậm hơn cả cửa sổ chờ nên lượt sau đã tạo đơn khác: lượt chậm không đè mã đã lưu, đơn mang "Pancake có 2 đơn" nêu cả hai mã và ops được báo', async () => {
    const window = jest.replaceProperty(PancakeOrderService, 'SEND_SETTLE_MS', 100);
    const lease = jest.replaceProperty(PancakeOrderService, 'PUSH_LEASE_MS', 50);
    const x = await order();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const slow = `pk-slow-${randCode(6)}`;
    const quick = `pk-quick-${randCode(6)}`;
    respond(async (code) => {
      if (code !== x.code) return { success: true, data: { id: `pk-${code}` } };
      n += 1;
      if (n === 1) {
        await gate;
        return { success: true, data: { id: slow } };
      }
      return { success: true, data: { id: quick } };
    });
    alerts.alert.mockClear();
    let a: Promise<unknown> = Promise.resolve();
    try {
      a = service.pushOrder(x.id).catch((e: unknown) => e);
      await until(async () => n >= 1);
      await sleep(250); // quá cửa sổ chờ (100ms) và hạn thuê (50ms): lượt sau được tra rồi tạo
      expect(await service.pushOrder(x.id)).toBe(quick);
    } finally {
      release();
    }
    await a;
    window.restore();
    lease.restore();
    const reason = `Pancake có 2 đơn cho đơn ${x.code}: #${quick} và #${slow}. Huỷ #${slow} trên Pancake trước khi kho giao.`;
    expect(await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).toMatchObject({ pancakeOrderId: quick, pancakePushStatus: 'SYNCED', pancakeAttention: reason });
    expect(alerts.alert.mock.calls.filter(([code]) => code === x.code)).toHaveLength(1);
    expect(n).toBe(2);
  });

  it('markOverdue không đánh STALE đơn quá 72 giờ đang PUSHING trong hạn thuê quyền đẩy; hết hạn thuê thì lần quét sau mới đánh', async () => {
    const x = await order();
    // createdAt rất cũ để đơn đứng đầu lô markOverdue (xếp theo ngày đặt tăng dần) dù DB dùng chung có đơn quá hạn của spec khác.
    await prisma.order.update({ where: { id: x.id }, data: { createdAt: new Date('2000-01-01T00:00:00Z'), pancakePushStatus: 'PUSHING', pancakeLastAttemptAt: new Date() } });
    await reconcile.reconcile();
    expect(await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).toMatchObject({ pancakePushStatus: 'PUSHING', pancakeAttention: null });

    await prisma.order.update({ where: { id: x.id }, data: { pancakeLastAttemptAt: new Date(Date.now() - PancakeOrderService.PUSH_LEASE_MS - 5_000) } });
    await reconcile.reconcile();
    expect(await prisma.order.findUniqueOrThrow({ where: { id: x.id } })).toMatchObject({ pancakePushStatus: 'STALE' });
  });
});
