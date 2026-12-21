import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuthService } from '../../src/modules/auth/auth.service';
import { lockMergeRows } from '../../src/modules/auth/account-merge-core';
import type { ZaloService } from '../../src/modules/auth/zalo.service';
import type { RbacService } from '../../src/modules/staff/rbac/rbac.service';
import type { Env } from '../../src/config/env.validation';
import { PrismaModule } from '../../src/prisma/prisma.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { OrderReturnsService } from '../../src/modules/orders/order-returns.service';
import { OrdersService } from '../../src/modules/orders/orders.service';
import { CartService } from '../../src/modules/cart/cart.service';
import { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import { LifecycleService } from '../../src/modules/lifecycle/lifecycle.service';
import { CouponsService } from '../../src/modules/coupons/coupons.service';
import { PricingService } from '../../src/modules/pricing/pricing.service';
import { PancakeOrderService } from '../../src/modules/integrations/pancake/pancake-order.service';
import { ORDER_199K } from '../../src/modules/event-wheel/event-wheel.rules';
import { createOrder, createUser, deleteItData, randCode, setConfig, sleep, summarize, warmPool } from './helpers';

const PRICE = 100_000;
const ROUNDS = 3;

/**
 * Đảo tiền đơn đã giao (duyệt trả cả đơn, trả một phần, lật DELIVERED → RETURNED) thu lượt vòng quay dưới khoá `event-wheel:user:<chủ đơn>`.
 * Gộp tài khoản lấy khoá đó của nguồn và đích TRƯỚC khi khoá return_requests/orders của nguồn (lockMergeRows), nên đường đảo phải lấy
 * khoá vòng quay của chủ HIỆN TẠI trước mọi khoá dòng. Chủ đọc ngoài tx có thể đã cũ: khách G đã gộp vào T ngay sau lần đọc đó (ở đây
 * giả lập bằng lần đọc trả userId G). Khoá theo G là khoá vô dụng; lần đảo giữ dòng yêu cầu trả/đơn của T rồi mới chờ khoá vòng quay
 * của T, trong khi lần gộp T → Z đang giữ khoá vòng quay của T và chờ chính các dòng đó ⇒ 40P01.
 *
 * Tx thứ ba giữ FOR UPDATE dòng đơn để ép thứ tự: lần đảo chạy tới chỗ chờ đơn; lần gộp chạy tới chỗ chờ (dòng yêu cầu trả, dòng đơn
 * hoặc khoá vòng quay); thả ra thì vòng chờ (nếu có) khép lại.
 */
describe('Gộp tài khoản ‖ đảo tiền đơn đã giao khi chủ đơn đọc ngoài tx đã cũ: khoá vòng quay theo chủ hiện tại (real Postgres)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let returns: OrderReturnsService;
  let status: OrderStatusService;
  let auth: AuthService;
  let admin: { id: string };
  let zaloIdForNextCall = '';
  const CONFIG_KEYS = ['returns.window_days'];
  let savedConfig: { key: string; value: unknown }[] = [];
  const created = { userIds: [] as string[], productIds: [] as string[] };
  const eventIds: string[] = [];

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [PrismaModule],
      providers: [
        SystemConfigService,
        LoyaltyService,
        OrderReversalService,
        OrderStatusService,
        OrderReturnsService,
        OrdersService,
        FlashSaleService,
        { provide: CartService, useValue: {} },
        {
          provide: AffiliateService,
          useValue: {
            reverseCommissionsForOrder: jest.fn().mockResolvedValue(undefined),
            alertPaidCommissionOfReversedOrder: jest.fn().mockResolvedValue(undefined),
            lockCommissionsForOrder: jest.fn().mockResolvedValue(undefined),
            grantReferralReward: jest.fn().mockResolvedValue(undefined),
          },
        },
        { provide: PricingService, useValue: { calcShippingFee: jest.fn().mockResolvedValue(0) } },
        { provide: PancakeOrderService, useValue: { enqueuePush: jest.fn().mockResolvedValue(undefined) } },
        { provide: NotificationsService, useValue: { notify: jest.fn().mockResolvedValue(undefined), notifySafe: jest.fn().mockResolvedValue(true) } },
        { provide: LifecycleService, useValue: { notifyWishlistPriceDrop: jest.fn().mockResolvedValue(undefined) } },
        { provide: CouponsService, useValue: { release: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    await warmPool(prisma);
    returns = moduleRef.get(OrderReturnsService);
    status = moduleRef.get(OrderStatusService);
    savedConfig = await prisma.systemConfig.findMany({ where: { key: { in: CONFIG_KEYS } } });
    await setConfig(prisma, 'returns.window_days', 7);
    admin = await createUser(prisma, { role: 'ADMIN' });
    created.userIds.push(admin.id);
    // Mùa vòng quay có nhiệm vụ đơn: không có mùa nào khớp thì revokeOrderMissionTickets thoát trước khi lấy khoá vòng quay.
    const now = Date.now();
    const event = await prisma.seasonalEvent.create({
      data: {
        slug: `it-mrwl-${randCode(8).toLowerCase()}`,
        title: 'Vòng quay IT',
        startsAt: new Date(now - 86_400_000),
        endsAt: new Date(now + 86_400_000),
        isActive: true,
        freeshipThresholdVnd: PRICE,
        missions: { create: [{ code: ORDER_199K, title: 'Đơn đủ ngưỡng', ticketsReward: 1, maxCompletions: 3 }] },
      },
    });
    eventIds.push(event.id);

    const cfg: Record<string, unknown> = { JWT_ACCESS_SECRET: 'it-secret-mrwl', JWT_ACCESS_TTL: '15m', JWT_REFRESH_TTL_DAYS: 30 };
    const config = { get: (k: string) => cfg[k] } as unknown as ConfigService<Env, true>;
    const zalo = {
      getUserInfo: async () => ({ zaloId: zaloIdForNextCall, name: 'Zalo IT' }),
      resolvePhoneNumber: async () => null,
    } as unknown as ZaloService;
    const rbac = { applyGrants: async <T>(u: T) => u } as unknown as RbacService;
    auth = new AuthService(prisma, new JwtService(), config, zalo, rbac);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    if (prisma) {
      await prisma.seasonalEventTicketLedger.deleteMany({ where: { eventId: { in: eventIds } } });
      await prisma.seasonalEvent.deleteMany({ where: { id: { in: eventIds } } });
      await prisma.user.updateMany({ where: { id: { in: created.userIds } }, data: { mergedIntoId: null } });
      await deleteItData(prisma, created);
      await prisma.systemConfig.deleteMany({ where: { key: { in: CONFIG_KEYS.filter((k) => !savedConfig.some((c) => c.key === k)) } } });
      for (const c of savedConfig) await setConfig(prisma, c.key, c.value as never);
    }
    await moduleRef?.close();
  });

  /** G đã gộp vào T (phiên khách thứ hai của cùng người); T là phiên khách sắp gộp vào Z; T có đơn đã giao 2 món. */
  async function scenario() {
    const target = await createUser(prisma, { role: 'CUSTOMER', zaloId: `zalo_${randCode(10)}` });
    const source = await createUser(prisma, { zaloId: `guest_dev_${randCode(8)}` });
    const old = await createUser(prisma, { zaloId: `guest_dev_${randCode(8)}_merged_${randCode(4)}`, mergedIntoId: source.id });
    created.userIds.push(target.id, source.id, old.id);
    const tag = randCode(8).toLowerCase();
    const product = await prisma.product.create({
      data: { pancakeId: `itmrwl-p-${tag}`, brand: 'IT', slug: `itmrwl-sp-${tag}`, name: `SP ${tag}`, description: 'IT', basePrice: PRICE },
    });
    created.productIds.push(product.id);
    const v = await prisma.variation.create({
      data: { pancakeId: `itmrwl-v-${tag}`, productId: product.id, sku: `ITMRWL-${tag}`, name: 'Chai', attributes: {}, retailPrice: PRICE, stock: 100 },
    });
    const total = 2 * PRICE;
    const order = await createOrder(prisma, {
      userId: source.id,
      status: 'DELIVERED',
      paymentMethod: 'COD',
      paymentStatus: 'UNPAID',
      deliveredAt: new Date(),
      subtotal: total,
      shippingFee: 0,
      total,
      items: {
        create: [{ variationId: v.id, productName: 'Nước giặt', variationName: 'Chai', unitPrice: PRICE, quantity: 2, total, paidTotal: total }],
      },
    });
    return { target, source, old, order };
  }

  /** Lần đọc chủ đơn/yêu cầu trả ngoài tx trả về G: lần gộp G → T commit ngay sau lần đọc đó. */
  function staleOwnerOnce<T extends { userId: string | null }>(obj: object, method: string, oldId: string) {
    const real = (obj as Record<string, (...a: unknown[]) => Promise<T | null>>)[method]!.bind(obj);
    jest.spyOn(obj as never, method as never).mockImplementationOnce((async (...args: unknown[]) => {
      const row = await real(...args);
      return row ? { ...row, userId: oldId } : row;
    }) as never);
  }

  async function holdOrder(orderId: string) {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const held = new Promise<void>((resolve) => (locked = resolve));
    let pid = 0;
    const done = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${orderId} FOR UPDATE`;
        [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS "pid"`;
        locked();
        await gate;
      },
      { timeout: 30_000 },
    );
    await held;
    return { release, done, pid };
  }

  async function lockWaiters(holderPid: number) {
    const [row] = await prisma.$queryRaw<{ n: number }[]>`
      WITH RECURSIVE "w" AS (
        SELECT "pid" FROM pg_stat_activity WHERE ${holderPid}::int = ANY(pg_blocking_pids("pid"))
        UNION
        SELECT a."pid" FROM pg_stat_activity a JOIN "w" ON "w"."pid" = ANY(pg_blocking_pids(a."pid"))
      )
      SELECT count(*)::int AS "n" FROM "w"`;
    return row?.n ?? 0;
  }

  async function waitUntil(cond: () => Promise<boolean> | boolean, what: string) {
    for (let i = 0; !(await cond()); i++) {
      if (i > 200) throw new Error(`${what} không tới chỗ chờ khoá`);
      await sleep(25);
    }
  }

  async function raceReversalWithMerge(s: Awaited<ReturnType<typeof scenario>>, reverse: () => Promise<unknown>) {
    const deadlockRetries = jest.spyOn(Logger.prototype, 'warn');
    const hold = await holdOrder(s.order.id);
    let reverseSettled = false;
    const reversing = reverse().finally(() => (reverseSettled = true));
    await waitUntil(async () => reverseSettled || (await lockWaiters(hold.pid)) >= 1, 'lần đảo');
    let mergeSettled = false;
    zaloIdForNextCall = s.target.zaloId!;
    const merging = auth.ensurePhoneForCurrentUser(s.source.id, 'code', 'access').finally(() => (mergeSettled = true));
    await waitUntil(async () => mergeSettled || (await lockWaiters(hold.pid)) >= (reverseSettled ? 1 : 2), 'lần gộp');
    hold.release();
    await hold.done;
    const r = summarize(await Promise.allSettled([reversing, merging]));
    // Lần duyệt trả tự chạy lại một lần khi là nạn nhân deadlock: không có lỗi trả về nhưng vòng khoá vẫn có.
    const retried = deadlockRetries.mock.calls.map((c) => String(c[0])).filter((m) => /deadlock/i.test(m));
    return { ...r, retried };
  }

  /** Gộp là nạn nhân deadlock thì AuthService đổi 40P01 thành 503 "đang bận" (isMergeBusy): cũng là vòng khoá. */
  function expectNoLockCycle(r: { errors: string[]; retried: string[] }) {
    expect(r.errors.filter((e) => e.includes('40P01') || e.includes('đang bận') || /deadlock/i.test(e))).toEqual([]);
    expect(r.retried).toEqual([]);
    expect(r.errors).toEqual([]);
  }

  async function expectMergedIntoTarget(s: Awaited<ReturnType<typeof scenario>>) {
    expect((await prisma.user.findUniqueOrThrow({ where: { id: s.source.id } })).zaloId).toContain('_merged_');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: s.order.id } })).userId).toBe(s.target.id);
    expect(await prisma.returnRequest.count({ where: { orderId: s.order.id, userId: { not: s.target.id } } })).toBe(0);
  }

  async function requestReturn(s: Awaited<ReturnType<typeof scenario>>, quantity: number) {
    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: s.order.id } });
    return returns.request(s.source.id, s.order.code, {
      reasonCode: 'OTHER',
      reason: 'Không còn nhu cầu dùng nữa',
      items: [{ orderItemId: item.id, quantity }],
    });
  }

  it(`(a) duyệt trả cả đơn ‖ gộp chủ đơn sang tài khoản khác → không 40P01 (${ROUNDS} vòng)`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const s = await scenario();
      const req = await requestReturn(s, 2);
      staleOwnerOnce(prisma.returnRequest, 'findUnique', s.old.id);
      const r = await raceReversalWithMerge(s, () => returns.review(admin.id, req.id, { approve: true }));
      expectNoLockCycle(r);
      expect((await prisma.returnRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('APPROVED');
      expect((await prisma.order.findUniqueOrThrow({ where: { id: s.order.id } })).status).toBe('RETURNED');
      await expectMergedIntoTarget(s);
    }
  });

  it(`(b) duyệt trả một phần ‖ gộp chủ đơn sang tài khoản khác → không 40P01 (${ROUNDS} vòng)`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const s = await scenario();
      const req = await requestReturn(s, 1);
      staleOwnerOnce(prisma.returnRequest, 'findUnique', s.old.id);
      const r = await raceReversalWithMerge(s, () => returns.review(admin.id, req.id, { approve: true }));
      expectNoLockCycle(r);
      expect((await prisma.returnRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('APPROVED');
      expect((await prisma.order.findUniqueOrThrow({ where: { id: s.order.id } })).status).toBe('DELIVERED');
      await expectMergedIntoTarget(s);
    }
  });

  /**
   * Vòng đuổi chủ trên Postgres thật: lần gộp G → T (M1) đang giữ khoá chung và khoá vòng quay của G, T; lần duyệt trả đơn của G đọc chủ G
   * trong tx và chờ khoá của G; khách bấm đúp nên lần gộp trùng M2 xếp hàng ở khoá chung. M1 commit: lần duyệt nhận khoá G, đọc lại ra T
   * rồi khoá T; M2 thấy G đã gộp nên không lấy khoá G. T có id nhỏ hơn G: M2 lấy khoá G theo thứ tự id thì chờ ngược chiều với lần duyệt.
   */
  it(`(d) gộp commit lúc lần duyệt trả đang chờ khoá của chủ cũ, kèm lần gộp trùng → đuổi theo chủ mới, không 40P01 (${ROUNDS} vòng)`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const target = await createUser(prisma, { role: 'CUSTOMER', zaloId: `zalo_${randCode(10)}` });
      let guest = await createUser(prisma, { zaloId: `guest_dev_${randCode(8)}` });
      created.userIds.push(target.id, guest.id);
      for (let i = 0; target.id > guest.id && i < 5; i++) {
        guest = await createUser(prisma, { zaloId: `guest_dev_${randCode(8)}` });
        created.userIds.push(guest.id);
      }
      expect(target.id < guest.id).toBe(true);
      const s = await scenario();
      await prisma.order.update({ where: { id: s.order.id }, data: { userId: guest.id } });
      const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: s.order.id } });
      const req = await returns.request(guest.id, s.order.code, {
        reasonCode: 'OTHER',
        reason: 'Không còn nhu cầu dùng nữa',
        items: [{ orderItemId: item.id, quantity: 2 }],
      });

      const deadlockRetries = jest.spyOn(Logger.prototype, 'warn');
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const held = new Promise<void>((resolve) => (locked = resolve));
      let pid = 0;
      const firstMerge = prisma.$transaction(
        async (tx) => {
          await lockMergeRows(tx, guest.id, target.id);
          [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS "pid"`;
          locked();
          await gate;
          await tx.order.updateMany({ where: { userId: guest.id }, data: { userId: target.id } });
          await tx.returnRequest.updateMany({ where: { userId: guest.id }, data: { userId: target.id } });
          await tx.user.update({ where: { id: guest.id }, data: { mergedIntoId: target.id, zaloId: `${guest.zaloId}_merged_${randCode(4)}` } });
        },
        { timeout: 30_000 },
      );
      await held;
      let reviewSettled = false;
      const reviewing = returns.review(admin.id, req.id, { approve: true }).finally(() => (reviewSettled = true));
      await waitUntil(async () => reviewSettled || (await lockWaiters(pid)) >= 1, 'lần duyệt');
      let dupSettled = false;
      zaloIdForNextCall = target.zaloId!;
      const duplicate = auth.ensurePhoneForCurrentUser(guest.id, 'code', 'access').finally(() => (dupSettled = true));
      await waitUntil(async () => dupSettled || (await lockWaiters(pid)) >= (reviewSettled ? 1 : 2), 'lần gộp trùng');
      release();
      await firstMerge;
      const r = summarize(await Promise.allSettled([reviewing, duplicate]));
      const retried = deadlockRetries.mock.calls.map((c) => String(c[0])).filter((m) => /deadlock/i.test(m));
      expectNoLockCycle({ ...r, retried });
      deadlockRetries.mockRestore();

      expect((await prisma.returnRequest.findUniqueOrThrow({ where: { id: req.id } })).status).toBe('APPROVED');
      const order = await prisma.order.findUniqueOrThrow({ where: { id: s.order.id } });
      expect([order.status, order.userId]).toEqual(['RETURNED', target.id]);
    }
  });

  it(`(c) lật đơn đã giao sang RETURNED ‖ gộp chủ đơn sang tài khoản khác → không 40P01 (${ROUNDS} vòng)`, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const s = await scenario();
      staleOwnerOnce(prisma.order, 'findFirst', s.old.id);
      const r = await raceReversalWithMerge(s, () => status.setStatus(s.order.id, 'RETURNED', { actorType: 'ADMIN', actorId: admin.id }));
      expectNoLockCycle(r);
      expect((await prisma.order.findUniqueOrThrow({ where: { id: s.order.id } })).status).toBe('RETURNED');
      await expectMergedIntoTarget(s);
    }
  });
});
