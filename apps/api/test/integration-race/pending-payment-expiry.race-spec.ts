import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { UnpaidPrepaidTransitionError } from '../../src/modules/orders/order-transition';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import {
  DEALER_PENDING_PAYMENT_TTL_KEY,
  ORDER_PAYMENT_REMINDER_TEMPLATE,
  PENDING_PAYMENT_TTL_KEY,
  PendingPaymentExpiryCron,
} from '../../src/modules/orders/pending-payment-expiry.cron';
import { AnalyticsEventsService } from '../../src/modules/analytics/analytics-events.service';
import type { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import type { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import type { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import type { CouponsService } from '../../src/modules/coupons/coupons.service';
import { BANK_TRANSFER_TO_CONFIRM_WHERE, PAYMENT_UNLINKED_CLOSED_WHERE, PAYMENT_UNLINKED_OPEN_WHERE } from '../../src/modules/admin/admin-order-filter';
import { pendingPaymentDeadline } from '../../src/modules/orders/pending-payment-ttl';
import { createOrder, createUser, orderNotices, randCode, setConfig, summarize, warmPool } from './helpers';

/**
 * Cron tự huỷ đơn trả trước quá hạn thanh toán (PendingPaymentExpiryCron) chạy chồng với tiền về
 * (OrderStatusService.markPaid — hàm chung của nút "Đã nhận tiền"; và lần lật kiểu callback cổng thanh
 * toán) trên Postgres THẬT: đơn đã PAID không bao giờ bị huỷ/hoàn kho, đơn bị huỷ thì hoàn kho đúng 1 lần
 * (C-024). Chỉ stub thông báo / điểm / hoa hồng / flash-sale / coupon.
 */
describe('Pending-payment expiry cron vs payment race (real Postgres)', () => {
  let prisma: PrismaService;
  let orderStatus: OrderStatusService;
  const notify = jest.fn().mockResolvedValue(undefined);
  const QTY = 2;
  const START_STOCK = 8; // tồn bán được sau khi đơn đã giữ QTY đơn vị

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    await setConfig(prisma, PENDING_PAYMENT_TTL_KEY, 24);
    await setConfig(prisma, DEALER_PENDING_PAYMENT_TTL_KEY, 72);
    const loyalty = {
      creditOrderPoints: jest.fn().mockResolvedValue(undefined),
      reverseOrderPoints: jest.fn().mockResolvedValue(undefined),
    } as unknown as LoyaltyService;
    const affiliate = {
      lockCommissionsForOrder: jest.fn().mockResolvedValue(undefined),
      grantReferralReward: jest.fn().mockResolvedValue(undefined),
      reverseCommissionsForOrder: jest.fn().mockResolvedValue(undefined),
    } as unknown as AffiliateService;
    const reversal = new OrderReversalService(
      { restore: jest.fn().mockResolvedValue(undefined) } as unknown as FlashSaleService,
      { release: jest.fn().mockResolvedValue(undefined) } as unknown as CouponsService,
    );
    orderStatus = new OrderStatusService(
      prisma,
      loyalty,
      affiliate,
      { notify, notifySafe: notify } as unknown as NotificationsService,
      reversal,
      undefined,
      new AnalyticsEventsService(prisma),
    );
  });

  // Đơn 2001 còn treo (PENDING_PAYMENT/CONFIRMED/PACKED) nằm đầu mọi danh sách kẹt cũ-trước-tiên của Sức khoẻ hệ thống
  // (ops-health, q6) nếu để lại trong DB dùng chung: xoá hết dữ liệu spec đã tạo.
  const created = { orderIds: [] as string[], userIds: [] as string[], productIds: [] as string[] };

  afterAll(async () => {
    if (prisma) {
      const { orderIds, userIds, productIds } = created;
      await prisma.$transaction([
        prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } }),
        prisma.order.deleteMany({ where: { id: { in: orderIds } } }),
        prisma.analyticsEvent.deleteMany({ where: { userId: { in: userIds } } }),
        prisma.user.deleteMany({ where: { id: { in: userIds } } }),
        prisma.product.deleteMany({ where: { id: { in: productIds } } }),
      ]);
    }
    await prisma?.$disconnect();
  });

  beforeEach(() => notify.mockClear());

  const newCron = () => new PendingPaymentExpiryCron(prisma, new SystemConfigService(prisma), orderStatus);

  // createdAt rất cũ: đơn của spec luôn nằm đầu lô quét (orderBy createdAt asc), không phụ thuộc đơn của spec khác.
  const ancient = () => new Date(Date.UTC(2001, 0, 1) + Math.floor(Math.random() * 86_400_000));

  async function variation() {
    const tag = randCode(8);
    const product = await prisma.product.create({
      data: {
        pancakeId: `itppx-p-${tag}`,
        brand: 'IT',
        slug: `itppx-${tag.toLowerCase()}`,
        name: `IT PPX ${tag}`,
        description: 'IT',
        basePrice: 100_000,
      },
    });
    created.productIds.push(product.id);
    return prisma.variation.create({
      data: {
        pancakeId: `itppx-v-${tag}`,
        productId: product.id,
        sku: `ITPPX-${tag}`,
        name: 'Mặc định',
        attributes: {},
        retailPrice: 100_000,
        stock: START_STOCK,
        reservedStock: QTY,
      },
    });
  }

  async function staleOrder(over: Partial<Prisma.OrderUncheckedCreateInput> = {}) {
    const user = await createUser(prisma, { role: 'CUSTOMER' });
    created.userIds.push(user.id);
    const v = await variation();
    const order = await createOrder(prisma, {
      userId: user.id,
      status: 'PENDING_PAYMENT',
      paymentMethod: 'BANK_TRANSFER',
      paymentStatus: 'UNPAID',
      total: 200_000,
      subtotal: 200_000,
      createdAt: ancient(),
      ...over,
      items: {
        create: [
          {
            variationId: v.id,
            productName: 'IT PPX',
            variationName: 'Mặc định',
            unitPrice: 100_000,
            quantity: QTY,
            total: 200_000,
          },
        ],
      },
    });
    created.orderIds.push(order.id);
    return { user, order, variationId: v.id };
  }

  async function state(orderId: string, variationId: string, userId: string) {
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const v = await prisma.variation.findUniqueOrThrow({ where: { id: variationId } });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const history = await prisma.orderStatusHistory.findMany({ where: { orderId }, orderBy: { createdAt: 'asc' } });
    return { order, stock: v.stock, reserved: v.reservedStock, wallet: user.walletBalance, history };
  }

  /** Bất biến tiền/kho: hoặc đã trả (giữ kho, không huỷ), hoặc đã huỷ chưa trả (hoàn kho đúng 1 lần). */
  function expectConsistent(s: Awaited<ReturnType<typeof state>>) {
    const cancels = s.history.filter((h) => h.toStatus === 'CANCELLED');
    if (s.order.paymentStatus === 'PAID') {
      expect(s.order.status).toBe('CONFIRMED');
      expect(s.stock).toBe(START_STOCK);
      expect(s.reserved).toBe(QTY);
      expect(cancels).toHaveLength(0);
    } else {
      expect(s.order).toMatchObject({ status: 'CANCELLED', paymentStatus: 'UNPAID' });
      expect(s.stock).toBe(START_STOCK + QTY);
      expect(s.reserved).toBe(0);
      expect(cancels).toHaveLength(1);
      expect(cancels[0]).toMatchObject({ fromStatus: 'PENDING_PAYMENT', actorType: 'SYSTEM' });
    }
    expect(s.wallet).toBe(0);
  }

  /** Lần đọc đơn đầu tiên của setStatus (cron) trả ảnh chụp cũ; `between` chạy & commit trước khi cron lật. */
  async function runCronWithPaymentBetween(between: () => Promise<unknown>) {
    const original = prisma.order.findFirst.bind(prisma.order);
    const spy = jest.spyOn(prisma.order, 'findFirst').mockImplementationOnce((async (args: Parameters<typeof original>[0]) => {
      const snap = await original(args);
      await between();
      return snap;
    }) as never);
    try {
      return await newCron().expireStale();
    } finally {
      spy.mockRestore();
    }
  }

  it('(a) cron đọc đơn quá hạn, tiền về (markPaid) chen giữa trước khi cron lật → đơn giữ PAID, không huỷ, không hoàn kho', async () => {
    const { order, variationId, user } = await staleOrder();
    let outcome: string | undefined;
    await runCronWithPaymentBetween(async () => {
      outcome = (await orderStatus.markPaid(order.id, { actorType: 'SYSTEM', note: 'callback' })).outcome;
    });

    expect(outcome).toBe('PAID');
    const s = await state(order.id, variationId, user.id);
    expect(s.order.paymentStatus).toBe('PAID');
    expectConsistent(s);
    const { customer, staff } = orderNotices(notify.mock.calls, order.code);
    expect(customer).toEqual(['ORDER_CONFIRMED']);
    expect(new Set(staff).size).toBe(staff.length);
  });

  it('(b) tiền về chỉ lật thanh toán (status vẫn PENDING_PAYMENT) chen giữa → guard onlyIfUnpaid chặn huỷ, không hoàn ví', async () => {
    const { order, variationId, user } = await staleOrder();
    await runCronWithPaymentBetween(() =>
      prisma.order.updateMany({ where: { id: order.id, paymentStatus: 'UNPAID' }, data: { paymentStatus: 'PAID', paidAt: new Date() } }),
    );

    const s = await state(order.id, variationId, user.id);
    expect(s.order).toMatchObject({ status: 'PENDING_PAYMENT', paymentStatus: 'PAID' });
    expect(s.history.filter((h) => h.toStatus === 'CANCELLED')).toHaveLength(0);
    expect(s.stock).toBe(START_STOCK);
    expect(s.wallet).toBe(0);
    const forThis = notify.mock.calls.filter((c) => (c[2] as { order_code?: string })?.order_code === order.code);
    expect(forThis).toHaveLength(0);
  });

  it('(c) 8 đơn quá hạn, cron và markPaid chạy ĐỒNG THỜI cho từng đơn → mỗi đơn hoặc PAID nguyên kho, hoặc CANCELLED hoàn kho 1 lần', async () => {
    const fixtures = await Promise.all(Array.from({ length: 8 }, () => staleOrder()));
    const results = await Promise.allSettled([
      newCron().expireStale(),
      ...fixtures.map(({ order }) => orderStatus.markPaid(order.id, { actorType: 'SYSTEM', note: 'callback' })),
    ]);
    const s = summarize(results);
    expect(s.errors).toEqual([]);

    for (const { order, variationId, user } of fixtures) {
      expectConsistent(await state(order.id, variationId, user.id));
    }
    // markPaid thua cron thì báo CLOSED (tiền thật đã về thì hoàn thủ công), không "hồi sinh" đơn đã huỷ.
    const outcomes = s.fulfilled.slice(1).map((r) => (r.value as { outcome: string }).outcome);
    for (const o of outcomes) expect(['PAID', 'CLOSED']).toContain(o);
  });

  it('(d) hai instance cron chạy cùng lúc → một bên bỏ lượt (khoá advisory), mỗi đơn huỷ + hoàn kho đúng 1 lần', async () => {
    const fixtures = await Promise.all(Array.from({ length: 5 }, () => staleOrder()));
    const [r1, r2] = await Promise.all([newCron().expireStale(), newCron().expireStale()]);
    expect([r1, r2].filter((r) => 'skipped' in r)).toEqual([{ skipped: 'LOCKED' }]);

    for (const { order, variationId, user } of fixtures) {
      const st = await state(order.id, variationId, user.id);
      expect(st.order.status).toBe('CANCELLED');
      expectConsistent(st);
    }
    const codes = new Set(fixtures.map((f) => f.order.code));
    const notices = notify.mock.calls.filter(
      (c) => c[1] === 'ORDER_PAYMENT_EXPIRED' && codes.has((c[2] as { order_code: string }).order_code),
    );
    expect(notices).toHaveLength(5);
  });

  // Review lượt 1: trước đây admin bấm "Xác nhận" đơn chưa trả → CONFIRMED+UNPAID, cron (chỉ quét
  // PENDING_PAYMENT) bỏ qua mãi mãi, kho bị giữ vĩnh viễn.
  it('(m) đơn có cờ chờ đối chiếu: hoãn tự huỷ trong 48 giờ kể từ khoản đầu tiên (47 giờ → không huỷ); quá 48 giờ (49 giờ) → huỷ, cờ còn', async () => {
    const H = 3_600_000;
    // 15:00 giờ Việt Nam: hết hoãn ban đêm thì được giữ tới trưa, có ca riêng bên dưới.
    const now = new Date('2001-06-10T15:00:00+07:00');
    const at = (h: number) => new Date(now.getTime() - h * H);
    const held = await staleOrder({ paymentUnlinkedAt: at(1), paymentUnlinkedFirstAt: at(47) });
    const expired = await staleOrder({ paymentUnlinkedAt: at(1), paymentUnlinkedFirstAt: at(49) });
    const legacy = await staleOrder({ paymentUnlinkedAt: at(52), paymentUnlinkedFirstAt: null });
    await newCron().expireStale(now);
    const a = await state(held.order.id, held.variationId, held.user.id);
    expect(a.order).toMatchObject({ status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID' });
    expect(a.order.paymentUnlinkedAt).not.toBeNull();
    const b = await state(expired.order.id, expired.variationId, expired.user.id);
    expect(b.order).toMatchObject({ status: 'CANCELLED', paymentStatus: 'UNPAID' });
    expect(b.order.paymentUnlinkedAt).not.toBeNull();
    expect(b.stock).toBe(START_STOCK + QTY);
    expect((await state(legacy.order.id, legacy.variationId, legacy.user.id)).order.status).toBe('CANCELLED');
    // Đơn đã huỷ mà cờ còn nằm ở hàng đợi ADMIN, không còn ở hàng đợi Kế toán.
    expect(await prisma.order.count({ where: { id: expired.order.id, ...PAYMENT_UNLINKED_CLOSED_WHERE } })).toBe(1);
    expect(await prisma.order.count({ where: { id: expired.order.id, ...PAYMENT_UNLINKED_OPEN_WHERE } })).toBe(0);
  });

  it('(f) admin bấm "Xác nhận" đơn chuyển khoản chưa trả → bị chặn, đơn vẫn PENDING_PAYMENT và cron vẫn huỷ + hoàn kho', async () => {
    const { order, variationId, user } = await staleOrder();
    await expect(orderStatus.setStatus(order.id, 'CONFIRMED', { actorType: 'ADMIN', actorId: 'admin-1' })).rejects.toThrow(
      UnpaidPrepaidTransitionError,
    );
    await expect(orderStatus.setStatus(order.id, 'PACKED', { actorType: 'ADMIN' })).rejects.toThrow(UnpaidPrepaidTransitionError);
    await newCron().expireStale();
    const st = await state(order.id, variationId, user.id);
    expect(st.order.status).toBe('CANCELLED');
    expectConsistent(st);
  });

  it('(g) đơn bị đẩy sang CONFIRMED (vẫn UNPAID) giữa lúc cron quét danh sách và lúc huỷ → cron không huỷ (expectedStatus)', async () => {
    const { order, variationId, user } = await staleOrder();
    // Chen giữa findMany của cron và lần đọc lại của setStatus (khác runCronWithPaymentBetween: chen sau lần đọc lại).
    const original = prisma.order.findMany.bind(prisma.order);
    const spy = jest.spyOn(prisma.order, 'findMany').mockImplementationOnce((async (args: Parameters<typeof original>[0]) => {
      const rows = await original(args);
      await prisma.order.updateMany({ where: { id: order.id, status: 'PENDING_PAYMENT' }, data: { status: 'CONFIRMED' } });
      return rows;
    }) as never);
    try {
      await newCron().expireStale();
    } finally {
      spy.mockRestore();
    }
    const st = await state(order.id, variationId, user.id);
    expect(st.order).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'UNPAID' });
    expect(st.history.filter((h) => h.toStatus === 'CANCELLED')).toHaveLength(0);
    expect(st.stock).toBe(START_STOCK);
  });

  it('(h) webhook vận chuyển báo DELIVERED cho đơn chưa trả (2 lần song song + 1 lần lặp) → bị chặn, mục cần xử lý có đúng 1 dấu, ghi chú của khách giữ nguyên', async () => {
    const { order } = await staleOrder({ createdAt: new Date(), status: 'PACKED', note: 'Giao giờ hành chính' });
    const calls = [
      orderStatus.setStatus(order.id, 'DELIVERED', { actorType: 'PANCAKE' }),
      orderStatus.setStatus(order.id, 'DELIVERED', { actorType: 'PANCAKE' }),
    ];
    const settled = await Promise.allSettled(calls);
    await orderStatus.setStatus(order.id, 'DELIVERED', { actorType: 'PANCAKE' }).catch(() => undefined);
    for (const r of settled) {
      expect(r.status).toBe('rejected');
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(UnpaidPrepaidTransitionError);
    }
    const after = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(after.status).toBe('PACKED');
    expect(after.note).toBe('Giao giờ hành chính');
    expect(after.pancakeAttention?.split('vận chuyển đã báo DELIVERED')).toHaveLength(2);
    expect(after.pancakeAttentionAt).not.toBeNull();
  });

  it('(e) phạm vi: đơn mới đặt, đơn đại lý còn trong hạn riêng, đơn COD, đơn đã PAID → không bị đụng tới', async () => {
    const fresh = await staleOrder({ createdAt: new Date() });
    // Quá hạn khách lẻ (24 giờ) nhưng còn trong hạn đơn đại lý (72 giờ).
    const dealer = await staleOrder({ type: 'DEALER', createdAt: new Date(Date.now() - 48 * 3_600_000) });
    // Đơn COD của web vào thẳng CONFIRMED; COD còn PENDING_PAYMENT là đơn Mini App chờ xác nhận trong Zalo (zalo-cod.race-spec.ts).
    const cod = await staleOrder({ paymentMethod: 'COD', status: 'CONFIRMED' });
    const paid = await staleOrder({ paymentStatus: 'PAID' });
    await newCron().expireStale();
    for (const f of [fresh, dealer, cod, paid]) {
      const st = await state(f.order.id, f.variationId, f.user.id);
      expect(st.order.status).toBe(f.order.status);
      expect(st.stock).toBe(START_STOCK);
      expect(st.history).toHaveLength(0);
    }
  });

  it('(i) đơn đại lý chuyển khoản quá hạn riêng (SELLER-7) → huỷ và hoàn kho đúng 1 lần, chạy cron lặp không huỷ lại', async () => {
    const dealer = await staleOrder({ type: 'DEALER' });
    await Promise.all([newCron().expireStale(), newCron().expireStale()]);
    await newCron().expireStale();
    const st = await state(dealer.order.id, dealer.variationId, dealer.user.id);
    expect(st.order.status).toBe('CANCELLED');
    expect(st.history.filter((h) => h.toStatus === 'CANCELLED')).toHaveLength(1);
    expectConsistent(st);
  });

  it('(j) mốc hạn: đơn khách lẻ còn 1 giây tới hạn 24 giờ giữ nguyên, quá hạn 1 giây thì huỷ; lượt sau khi qua hạn huỷ nốt', async () => {
    // 10:00 giờ Việt Nam: hạn rơi ban đêm thì được giữ tới trưa, có ca riêng bên dưới.
    const base = new Date('2001-01-01T10:00:00+07:00');
    const justInside = await staleOrder({ createdAt: new Date(base.getTime() + 1_000) });
    const justOver = await staleOrder({ createdAt: new Date(base.getTime() - 1_000) });
    const now = new Date(base.getTime() + 24 * 3_600_000);
    await newCron().expireStale(now);
    const inside = await state(justInside.order.id, justInside.variationId, justInside.user.id);
    expect(inside.order.status).toBe('PENDING_PAYMENT');
    expect(inside.stock).toBe(START_STOCK);
    expect(inside.history).toHaveLength(0);
    expectConsistent(await state(justOver.order.id, justOver.variationId, justOver.user.id));

    await newCron().expireStale(new Date(now.getTime() + 2_000));
    const later = await state(justInside.order.id, justInside.variationId, justInside.user.id);
    expect(later.order.status).toBe('CANCELLED');
    expectConsistent(later);
  });

  it('(k) cùng một lượt: chuyển khoản và ZaloPay quá hạn đều huỷ (ZaloPay đã mở lệnh thì lịch sử ghi đối chiếu cổng), COD không đụng', async () => {
    const bank = await staleOrder();
    const zaloOpened = await staleOrder({ paymentMethod: 'ZALOPAY' });
    await prisma.paymentAttempt.create({
      data: { orderId: zaloOpened.order.id, provider: 'ZALOPAY', appTransId: `it-ppx-${randCode(12)}`, amount: 200_000 },
    });
    const zaloNoAttempt = await staleOrder({ paymentMethod: 'ZALOPAY' });
    const cod = await staleOrder({ paymentMethod: 'COD', status: 'CONFIRMED' });
    await newCron().expireStale();

    const cancelNote = async (f: { order: { id: string }; variationId: string; user: { id: string } }) => {
      const st = await state(f.order.id, f.variationId, f.user.id);
      expect(st.order.status).toBe('CANCELLED');
      expectConsistent(st);
      return st.history.find((h) => h.toStatus === 'CANCELLED')!.note;
    };
    expect(await cancelNote(bank)).toBe('Tự huỷ: quá 24 giờ chưa thanh toán');
    expect(await cancelNote(zaloOpened)).toBe(
      'Tự huỷ: quá 24 giờ chưa thanh toán — đã mở lệnh ZALOPAY: đối chiếu ZALOPAY, đã trừ tiền thì hoàn thủ công',
    );
    expect(await cancelNote(zaloNoAttempt)).toBe('Tự huỷ: quá 24 giờ chưa thanh toán');
    const codSt = await state(cod.order.id, cod.variationId, cod.user.id);
    expect(codSt.order).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'UNPAID' });
    expect(codSt.stock).toBe(START_STOCK);
    expect(codSt.history).toHaveLength(0);
  });

  it('(l) lượt cron lỗi giữa lô (một đơn ném lỗi) → đơn khác vẫn huỷ; lượt thử lại huỷ đơn lỗi đúng 1 lần, báo khách đúng 1 lần mỗi đơn', async () => {
    const fixtures = await Promise.all(Array.from({ length: 3 }, () => staleOrder()));
    const victim = fixtures[1]!.order.id;
    const original = orderStatus.setStatus.bind(orderStatus);
    const spy = jest.spyOn(orderStatus, 'setStatus').mockImplementation((async (id: string, ...rest: unknown[]) => {
      if (id === victim) throw new Error('mất kết nối giả lập');
      return (original as (...a: unknown[]) => unknown)(id, ...rest);
    }) as never);
    let first;
    try {
      first = await newCron().expireStale();
    } finally {
      spy.mockRestore();
    }
    expect(first).toMatchObject({ failed: 1 });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: victim } })).status).toBe('PENDING_PAYMENT');

    await newCron().expireStale();
    await newCron().expireStale();
    const codes = new Set(fixtures.map((f) => f.order.code));
    for (const f of fixtures) {
      const st = await state(f.order.id, f.variationId, f.user.id);
      expect(st.order.status).toBe('CANCELLED');
      expectConsistent(st);
    }
    const notices = notify.mock.calls.filter(
      (c) => c[1] === 'ORDER_PAYMENT_EXPIRED' && codes.has((c[2] as { order_code: string }).order_code),
    );
    expect(notices).toHaveLength(3);
  });

  it('(m) đơn đã đánh dấu không tự huỷ được (đã bàn giao vận chuyển) → mọi lượt sau bỏ qua, không lịch sử, không hoàn kho', async () => {
    const blocked = await staleOrder({ autoCancelBlockedAt: new Date() });
    await newCron().expireStale();
    await newCron().expireStale();
    const st = await state(blocked.order.id, blocked.variationId, blocked.user.id);
    expect(st.order.status).toBe('PENDING_PAYMENT');
    expect(st.stock).toBe(START_STOCK);
    expect(st.history).toHaveLength(0);
  });

  // Khách chuyển khoản sát nửa đêm thì sáng hôm sau nhân viên mới xác nhận được: hệ thống không được huỷ trong đêm.
  describe('hạn chuyển khoản rơi vào ban đêm: giữ tới 12:00 trưa', () => {
    /** Giờ Việt Nam đầu tháng 6 năm 2001: đơn của ca luôn cũ hơn mọi đơn khác trong DB dùng chung. */
    const vn = (day: 1 | 2 | 3, hhmm: string) => new Date(`2001-06-0${day}T${hhmm}:00+07:00`);
    const sweep = async (now: Date) => {
      await newCron().expireFlashHolds(now);
      await newCron().expireStale(now);
    };
    const flashNight = () => staleOrder({ createdAt: vn(1, '23:58'), paymentHoldUntil: vn(2, '00:13') });
    const statusOf = async (id: string) => (await prisma.order.findUniqueOrThrow({ where: { id } })).status;

    it('đơn Giá sốc đặt 23:58: cả đêm và cả sáng còn trong hàng đợi chờ xác nhận tiền, khách thấy hạn 12:00; không ai xác nhận thì sau trưa mới huỷ', async () => {
      const { order, variationId, user } = await flashNight();
      for (const at of [vn(2, '00:44'), vn(2, '03:00'), vn(2, '07:59'), vn(2, '08:44'), vn(2, '11:59'), vn(2, '12:29')]) {
        await sweep(at);
        expect([at.toISOString(), await statusOf(order.id)]).toEqual([at.toISOString(), 'PENDING_PAYMENT']);
      }
      expect(await prisma.order.count({ where: { AND: [{ id: order.id }, BANK_TRANSFER_TO_CONFIRM_WHERE] } })).toBe(1);
      expect(await pendingPaymentDeadline(order, new SystemConfigService(prisma))).toBe(vn(2, '12:00').toISOString());

      await sweep(vn(2, '12:31'));
      const s = await state(order.id, variationId, user.id);
      expect(s.order.status).toBe('CANCELLED');
      expectConsistent(s);
    });

    it('sáng hôm sau nhân viên xác nhận tiền: đơn được nhận, giữ kho, lượt quét sau trưa không đụng tới', async () => {
      const { order, variationId, user } = await flashNight();
      await sweep(vn(2, '08:30'));
      expect((await orderStatus.markPaid(order.id, { actorType: 'ADMIN' })).outcome).toBe('PAID');
      await sweep(vn(2, '12:31'));
      const s = await state(order.id, variationId, user.id);
      expect(s.order).toMatchObject({ paymentStatus: 'PAID', total: 200_000 });
      expectConsistent(s);
    });

    it('đơn Giá sốc đặt từ 20:15: lượt huỷ rơi từ 21:00 nên chờ tới trưa; đặt 20:14 huỷ lúc 20:59; hạn 08:00 huỷ lúc 08:30', async () => {
      const placedAt = (day: 1 | 2, hhmm: string) => staleOrder({ createdAt: vn(day, hhmm), paymentHoldUntil: new Date(vn(day, hhmm).getTime() + 15 * 60_000) });
      const before = await placedAt(1, '20:14');
      const held = await Promise.all(['20:15', '20:29', '20:30', '20:44', '20:45', '21:00'].map((t) => placedAt(1, t)));
      const morning = await placedAt(2, '07:45');
      const heldStatuses = () => Promise.all(held.map(({ order }) => statusOf(order.id)));

      await sweep(vn(1, '20:58'));
      expect(await statusOf(before.order.id)).toBe('PENDING_PAYMENT');
      await sweep(vn(1, '20:59'));
      expect(await statusOf(before.order.id)).toBe('CANCELLED');
      for (const now of [vn(1, '21:00'), vn(1, '21:14'), vn(1, '21:29'), vn(1, '21:46'), vn(2, '03:00'), vn(2, '08:29'), vn(2, '12:29')]) {
        await sweep(now);
        expect([now.toISOString(), await heldStatuses()]).toEqual([now.toISOString(), held.map(() => 'PENDING_PAYMENT')]);
        expect(await statusOf(morning.order.id)).toBe(now < vn(2, '08:30') ? 'PENDING_PAYMENT' : 'CANCELLED');
      }
      await sweep(vn(2, '12:31'));
      expect(await heldStatuses()).toEqual(held.map(() => 'CANCELLED'));
    });

    it('đơn Giá sốc đặt 20:14:45: lượt quét ở giây 30 chỉ kịp huỷ lúc 21:00:30 nên chờ tới trưa', async () => {
      const second = (hhmm: string, s: number) => new Date(vn(1, hhmm).getTime() + s * 1_000);
      const { order } = await staleOrder({ createdAt: second('20:14', 45), paymentHoldUntil: second('20:29', 45) });
      for (const now of [second('20:59', 30), second('21:00', 30), vn(2, '12:29')]) {
        await sweep(now);
        expect([now.toISOString(), await statusOf(order.id)]).toEqual([now.toISOString(), 'PENDING_PAYMENT']);
      }
      await sweep(vn(2, '12:31'));
      expect(await statusOf(order.id)).toBe('CANCELLED');
    });

    it('Pancake đã báo tiền mà chưa gắn được đơn: hết 48 giờ hoãn lúc 21:55 thì chờ tới trưa; hết hoãn lúc 09:00 thì huỷ từ 09:00', async () => {
      const unlinkedFrom = (endsAt: Date) => new Date(endsAt.getTime() - 48 * 3_600_000);
      const night = await staleOrder({ createdAt: vn(1, '10:00'), paymentUnlinkedAt: vn(1, '10:00'), paymentUnlinkedFirstAt: unlinkedFrom(vn(2, '21:55')) });
      const legacy = await staleOrder({ createdAt: vn(1, '10:00'), paymentUnlinkedAt: unlinkedFrom(vn(2, '21:55')), paymentUnlinkedFirstAt: null });
      const morning = await staleOrder({ createdAt: vn(1, '10:00'), paymentUnlinkedAt: vn(1, '10:00'), paymentUnlinkedFirstAt: unlinkedFrom(vn(3, '09:00')) });
      const statuses = () => Promise.all([night, legacy, morning].map(({ order }) => statusOf(order.id)));
      for (const now of [vn(2, '22:00'), vn(3, '07:50'), vn(3, '08:50')]) {
        await sweep(now);
        expect([now.toISOString(), await statuses()]).toEqual([now.toISOString(), ['PENDING_PAYMENT', 'PENDING_PAYMENT', 'PENDING_PAYMENT']]);
      }
      await sweep(vn(3, '09:10'));
      expect(await statuses()).toEqual(['PENDING_PAYMENT', 'PENDING_PAYMENT', 'CANCELLED']);
      await sweep(vn(3, '12:01'));
      expect(await statuses()).toEqual(['CANCELLED', 'CANCELLED', 'CANCELLED']);
    });

    it('đơn thường hạn 20:55: lượt huỷ 10 phút kế tiếp là 21:00 nên chờ tới trưa', async () => {
      const { order } = await staleOrder({ createdAt: vn(1, '20:55') });
      for (const now of [vn(2, '20:50'), vn(2, '21:00'), vn(3, '11:59')]) {
        await sweep(now);
        expect([now.toISOString(), await statusOf(order.id)]).toEqual([now.toISOString(), 'PENDING_PAYMENT']);
      }
      await sweep(vn(3, '12:01'));
      expect(await statusOf(order.id)).toBe('CANCELLED');
    });

    it('đơn thường: hạn 24 giờ rơi 23:50 thì chờ tới 12:00; hạn 20:29 và 08:00 huỷ đúng giờ như cũ; đơn ZaloPay không được giữ', async () => {
      const night = await staleOrder({ createdAt: vn(1, '23:50') });
      const zalo = await staleOrder({ createdAt: vn(1, '23:50'), paymentMethod: 'ZALOPAY' });
      const evening = await staleOrder({ createdAt: vn(1, '20:29') });
      const morning = await staleOrder({ createdAt: vn(2, '08:00') });
      await sweep(vn(2, '21:00'));
      expect(await statusOf(evening.order.id)).toBe('CANCELLED');
      await sweep(vn(2, '23:51'));
      expect([await statusOf(zalo.order.id), await statusOf(night.order.id)]).toEqual(['CANCELLED', 'PENDING_PAYMENT']);
      await sweep(vn(3, '08:01'));
      expect([await statusOf(morning.order.id), await statusOf(night.order.id)]).toEqual(['CANCELLED', 'PENDING_PAYMENT']);
      await sweep(vn(3, '11:59'));
      expect(await statusOf(night.order.id)).toBe('PENDING_PAYMENT');
      await sweep(vn(3, '12:01'));
      expect(await statusOf(night.order.id)).toBe('CANCELLED');
    });

    it('đơn hoa có hạn trả 06:00, hạn chung 24 giờ rơi 09:30: lượt theo hạn chung cũng chờ tới trưa', async () => {
      const { order } = await staleOrder({ createdAt: vn(1, '09:30'), paymentHoldUntil: vn(2, '06:00'), fulfiller: 'MERCHANT' });
      for (const at of [vn(2, '06:31'), vn(2, '09:31'), vn(2, '11:59')]) await sweep(at);
      expect(await statusOf(order.id)).toBe('PENDING_PAYMENT');
      await sweep(vn(2, '12:31'));
      expect(await statusOf(order.id)).toBe('CANCELLED');
    });

    it('tin nhắc: đơn hạn 23:50 không bị nhắc lúc tối, được nhắc từ 10:00 sáng với hạn 12:00; đơn hạn 11:00 vẫn nhắc trước 2 giờ', async () => {
      await prisma.notificationTemplate.upsert({
        where: { code: ORDER_PAYMENT_REMINDER_TEMPLATE },
        create: { id: 'nt-order-payment-reminder', code: ORDER_PAYMENT_REMINDER_TEMPLATE, channel: 'INAPP', bodyTemplate: '{{order_code}} {{deadline}}' },
        update: {},
      });
      const night = await staleOrder({ createdAt: vn(1, '23:50') });
      const day = await staleOrder({ createdAt: vn(2, '11:00') });
      const notifySafe = jest.fn().mockResolvedValue(true);
      const cron = new PendingPaymentExpiryCron(prisma, new SystemConfigService(prisma), orderStatus, { notifySafe } as unknown as NotificationsService);
      const remindedAt = async (now: Date) => {
        notifySafe.mockClear();
        await cron.remindBeforeExpiry(now);
        return notifySafe.mock.calls.map((c) => c[2] as { order_code: string; deadline: string }).filter((d) => [night.order.code, day.order.code].includes(d.order_code)).map((d) => [d.order_code, d.deadline]);
      };
      for (const at of [vn(2, '22:00'), vn(2, '23:40'), vn(3, '07:30')]) expect(await remindedAt(at)).toEqual([]);
      expect(await remindedAt(vn(3, '09:10'))).toEqual([[day.order.code, '11:00 03/06/2001']]);
      expect(await remindedAt(vn(3, '10:00'))).toEqual([[night.order.code, '12:00 03/06/2001'], [day.order.code, '11:00 03/06/2001']]);
      expect(await remindedAt(vn(3, '12:00'))).toEqual([]);
    });

    it('các lượt cron cùng lúc sau trưa: huỷ một lần, hoàn kho một lần, một tin cho khách', async () => {
      const fixtures = await Promise.all(Array.from({ length: 4 }, () => flashNight()));
      const at = vn(2, '12:31');
      await Promise.all([newCron().expireFlashHolds(at), newCron().expireFlashHolds(at), newCron().expireStale(at)]);
      for (const { order, variationId, user } of fixtures) {
        const s = await state(order.id, variationId, user.id);
        expect(s.order.status).toBe('CANCELLED');
        expectConsistent(s);
        expect(notify.mock.calls.filter((c) => c[1] === 'ORDER_PAYMENT_EXPIRED' && (c[2] as { order_code: string }).order_code === order.code)).toHaveLength(1);
      }
    });

    it('tiền về đúng lúc lượt sau trưa đang huỷ: đơn hoặc đã trả và còn kho, hoặc đã huỷ và hoàn kho một lần', async () => {
      const fixtures = await Promise.all(Array.from({ length: 8 }, () => flashNight()));
      const at = vn(2, '12:31');
      const s = summarize(
        await Promise.allSettled([newCron().expireFlashHolds(at), ...fixtures.map(({ order }) => orderStatus.markPaid(order.id, { actorType: 'SYSTEM', note: 'callback' }))]),
      );
      expect(s.errors).toEqual([]);
      for (const { order, variationId, user } of fixtures) expectConsistent(await state(order.id, variationId, user.id));
    });
  });
});
