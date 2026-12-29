import { createHmac, randomBytes } from 'node:crypto';
import axios from 'axios';
import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import type { Queue } from 'bullmq';

jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

import { PrismaService } from '../../src/prisma/prisma.service';
import type { Env } from '../../src/config/env.validation';
import { ZalopayService } from '../../src/modules/integrations/payment/zalopay.service';
import { ZaloCheckoutService } from '../../src/modules/integrations/payment/zalo-checkout.service';
import { ZaloCodService } from '../../src/modules/integrations/payment/zalo-cod.service';
import { ZaloOrderStatusService } from '../../src/modules/integrations/payment/zalo-order-status.service';
import { OrderStatusService } from '../../src/modules/orders/order-status.service';
import { OrderReversalService } from '../../src/modules/orders/order-reversal.service';
import { PENDING_PAYMENT_TTL_KEY, PendingPaymentExpiryCron } from '../../src/modules/orders/pending-payment-expiry.cron';
import { SystemConfigService } from '../../src/modules/system-config/system-config.service';
import type { LoyaltyService } from '../../src/modules/loyalty/loyalty.service';
import type { AffiliateService } from '../../src/modules/affiliate/affiliate.service';
import type { NotificationsService } from '../../src/modules/notifications/notifications.service';
import type { FlashSaleService } from '../../src/modules/flash-sale/flash-sale.service';
import type { CouponsService } from '../../src/modules/coupons/coupons.service';
import { createOrder, createUser, setConfig, summarize, warmPool } from './helpers';

/**
 * Đơn COD của Mini App đi qua Checkout SDK của Zalo, trên Postgres THẬT: webhook notify, đồng bộ của Mini App, cron và cron tự huỷ chạy chồng
 * nhau thì đơn rời PENDING_PAYMENT đúng một lần; COD không bao giờ thành PAID; updateOrderStatus mỗi kết quả gửi đúng một lần và gửi lại khi lỗi.
 */
const KEY = 'race-private-key';
const APP = '1234567890';
const http = axios as unknown as { get: jest.Mock; post: jest.Mock };
const sign = (s: string) => createHmac('sha256', KEY).update(s).digest('hex');
const gid = () => `zmp${randomBytes(8).toString('hex')}`;

interface ZaloTx {
  extradata: string;
  amount: number;
  method: string;
  returnCode: number;
}

describe('Zalo Checkout COD (real Postgres)', () => {
  let prisma: PrismaService;
  let checkout: ZaloCheckoutService;
  let cod: ZaloCodService;
  let reports: ZaloOrderStatusService;
  let orderStatus: OrderStatusService;
  let zalopay: ZalopayService;
  const notify = jest.fn().mockResolvedValue(true);
  const pancakeAdd = jest.fn().mockResolvedValue(undefined);
  const zalo = new Map<string, ZaloTx>();
  const orderIds: string[] = [];
  const userIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    await warmPool(prisma);
    await setConfig(prisma, PENDING_PAYMENT_TTL_KEY, 24);
    const config = { get: (k: string) => ({ ZALO_CHECKOUT_PRIVATE_KEY: KEY, ZALO_MINIAPP_ID: APP, NODE_ENV: 'test' })[k] ?? '' } as unknown as ConfigService<Env, true>;
    const notifications = { notify, notifySafe: notify, notifyWithRetry: notify } as unknown as NotificationsService;
    zalopay = new ZalopayService(prisma, notifications, config);
    const queue = { add: pancakeAdd, getJob: jest.fn().mockResolvedValue(null) } as unknown as Queue;
    cod = new ZaloCodService(prisma, zalopay, notifications, config, queue, queue);
    checkout = new ZaloCheckoutService(prisma, zalopay, config, cod);
    reports = new ZaloOrderStatusService(prisma, zalopay, config);
    const reversal = new OrderReversalService(
      { restore: jest.fn().mockResolvedValue(undefined) } as unknown as FlashSaleService,
      { release: jest.fn().mockResolvedValue(undefined) } as unknown as CouponsService,
    );
    orderStatus = new OrderStatusService(
      prisma,
      { reverseOrderPoints: jest.fn().mockResolvedValue(undefined) } as unknown as LoyaltyService,
      { reverseCommissionsForOrder: jest.fn().mockResolvedValue(undefined) } as unknown as AffiliateService,
      notifications,
      reversal,
    );
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.zaloCheckoutNotify.deleteMany({ where: { gatewayOrderId: { in: [...zalo.keys()] } } });
    await prisma.paymentAttempt.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderCustomerRefund.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  });

  beforeEach(() => {
    notify.mockClear();
    pancakeAdd.mockClear();
    http.get.mockReset();
    http.post.mockReset();
    http.get.mockImplementation(async (_url: string, opts: { params: { orderId: string } }) => {
      const t = zalo.get(opts.params.orderId);
      if (!t) return { data: { error: -1, msg: 'order not found' } };
      return { data: { returnCode: t.returnCode, isProcessing: t.returnCode === 0, method: t.method, amount: t.amount, extradata: encodeURIComponent(t.extradata) } };
    });
    http.post.mockResolvedValue({ data: { err: 0, msg: 'Success' } });
  });

  async function codOrder(over: Partial<Prisma.OrderUncheckedCreateInput> = {}) {
    const userId = over.userId ?? (await createUser(prisma, { role: 'CUSTOMER' })).id;
    if (!over.userId) userIds.push(userId);
    const order = await createOrder(prisma, { status: 'PENDING_PAYMENT', paymentMethod: 'COD', platform: 'miniapp', total: 120_000, ...over, userId });
    orderIds.push(order.id);
    return order;
  }

  /** Khách mở SDK: máy chủ ký phiên, Zalo cấp mã đơn. Trả mã đơn bên Zalo (Mini App chưa kịp báo về). */
  async function openSdk(order: { userId: string; code: string }) {
    const s = await checkout.createSession(order.userId, order.code);
    const id = gid();
    zalo.set(id, { extradata: s.extradata, amount: s.amount, method: 'COD', returnCode: 0 });
    return { session: s, id };
  }

  const notifyBody = (orderId: string, over: { appId?: string; method?: string; mac?: string } = {}) => {
    const appId = over.appId ?? APP;
    const method = over.method ?? 'COD';
    return { data: { appId, orderId, method }, mac: over.mac ?? sign(`appId=${appId}&orderId=${orderId}&method=${method}`) };
  };
  /** Webhook rồi chờ phần khớp lần thử chạy nền xong. */
  const hook = async (body: unknown) => {
    const r = await cod.handleNotify(body as never);
    await cod.idle();
    return r;
  };
  const fresh = (id: string) => prisma.order.findUniqueOrThrow({ where: { id } });
  const confirms = (orderId: string) => prisma.orderStatusHistory.count({ where: { orderId, toStatus: 'CONFIRMED' } });

  it('phiên ký: đúng chủ đơn, đúng số tiền, cách trả cố định COD, chữ ký đúng công thức của Zalo', async () => {
    const order = await codOrder({ total: 254_000 });
    const s = await checkout.createSession(order.userId, order.code);
    expect(s.amount).toBe(254_000);
    expect(s.method).toBe('{"id":"COD","isCustom":false}');
    expect(s.mac).toBe(sign(`amount=${s.amount}&desc=${s.desc}&extradata=${s.extradata}&item=${JSON.stringify(s.item)}&method=${s.method}`));
    const other = await createUser(prisma, { role: 'CUSTOMER' });
    userIds.push(other.id);
    await expect(checkout.createSession(other.id, order.code)).rejects.toMatchObject({ status: 404 });
  });

  it('mở phiên KHÔNG làm đơn sang xử lý: chưa đẩy kho, chưa báo khách', async () => {
    const order = await codOrder();
    await openSdk(order);
    expect((await fresh(order.id)).status).toBe('PENDING_PAYMENT');
    expect(pancakeAdd).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('notify sai chữ ký: 401, không ghi gì', async () => {
    const order = await codOrder();
    const { id } = await openSdk(order);
    await expect(cod.handleNotify(notifyBody(id, { mac: 'f'.repeat(64) }))).rejects.toMatchObject({ status: 401 });
    expect(await prisma.zaloCheckoutNotify.count({ where: { gatewayOrderId: id } })).toBe(0);
    expect((await fresh(order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('notify đúng chữ ký nhưng appId của Mini App khác: 400, không ghi gì', async () => {
    const order = await codOrder();
    const { id } = await openSdk(order);
    await expect(cod.handleNotify(notifyBody(id, { appId: '999' }))).rejects.toMatchObject({ status: 400 });
    expect(await prisma.zaloCheckoutNotify.count({ where: { gatewayOrderId: id } })).toBe(0);
  });

  it('notify tới TRƯỚC khi Mini App báo mã đơn Zalo: đơn vẫn sang xử lý, đẩy kho và báo khách đúng một lần, vẫn UNPAID', async () => {
    const order = await codOrder();
    const { id } = await openSdk(order);
    expect(await hook(notifyBody(id))).toEqual({ returnCode: 1, returnMessage: 'success' });
    const o = await fresh(order.id);
    expect([o.status, o.paymentStatus, o.paidAt]).toEqual(['CONFIRMED', 'UNPAID', null]);
    expect(pancakeAdd).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls.filter((c) => c[1] === 'ORDER_CONFIRMED')).toHaveLength(1);
    const a = await prisma.paymentAttempt.findUniqueOrThrow({ where: { gatewayOrderId: id } });
    expect(a.codConfirmedAt).not.toBeNull();
    expect(a.succeededAt).toBeNull();
    expect(await checkout.bindFromClient(order.userId, order.code, id)).toEqual({ bound: false });
    expect(await checkout.syncFromClient(order.userId, order.code, id)).toEqual({ status: 'CONFIRMED' });
  });

  it('notify lặp và chạy chồng với đồng bộ của Mini App: đúng một lần đổi trạng thái, luôn trả returnCode 1', async () => {
    const order = await codOrder();
    const { id } = await openSdk(order);
    const results = await Promise.allSettled([
      ...Array.from({ length: 6 }, () => cod.handleNotify(notifyBody(id))),
      checkout.syncFromClient(order.userId, order.code, id),
      checkout.bindFromClient(order.userId, order.code, id),
    ]);
    await cod.idle();
    await cod.resolvePending(new Date(Date.now() + 3_600_000));
    expect(summarize(results).rejected).toEqual([]);
    expect(await confirms(order.id)).toBe(1);
    expect(pancakeAdd).toHaveBeenCalledTimes(1);
    expect(await hook(notifyBody(id))).toMatchObject({ returnCode: 1 });
    expect(await confirms(order.id)).toBe(1);
    expect(await prisma.zaloCheckoutNotify.count({ where: { gatewayOrderId: id } })).toBe(1);
  });

  it('khách gắn mã giao dịch của người khác: đơn của kẻ gắn không được xác nhận, đơn của chủ thật vẫn được', async () => {
    const victim = await codOrder();
    const attacker = await codOrder();
    const { id } = await openSdk(victim);
    await openSdk(attacker);
    expect(await checkout.bindFromClient(attacker.userId, attacker.code, id)).toEqual({ bound: true });
    await expect(checkout.syncFromClient(attacker.userId, attacker.code, id)).rejects.toMatchObject({ status: 404 });
    await hook(notifyBody(id));
    expect((await fresh(attacker.id)).status).toBe('PENDING_PAYMENT');
    expect((await fresh(victim.id)).status).toBe('CONFIRMED');
    const a = await prisma.paymentAttempt.findUniqueOrThrow({ where: { gatewayOrderId: id } });
    expect(a.orderId).toBe(victim.id);
  });

  it('khách thoát SDK rồi mở lại: phiên mới được cấp, chọn COD ở phiên nào cũng xác nhận đúng một lần', async () => {
    const order = await codOrder();
    const first = await openSdk(order);
    await checkout.bindFromClient(order.userId, order.code, first.id);
    expect(await checkout.syncFromClient(order.userId, order.code, first.id)).toEqual({ status: 'PENDING' });
    const second = await openSdk(order);
    await hook(notifyBody(second.id));
    await hook(notifyBody(first.id));
    expect(await confirms(order.id)).toBe(1);
    await expect(checkout.createSession(order.userId, order.code)).rejects.toMatchObject({ status: 400 });
  });

  it('get-status báo thành công bằng COD (không có notify): xác nhận đơn, không bao giờ PAID', async () => {
    const order = await codOrder();
    const { id } = await openSdk(order);
    zalo.get(id)!.returnCode = 1;
    expect(await checkout.syncFromClient(order.userId, order.code, id)).toEqual({ status: 'CONFIRMED' });
    const o = await fresh(order.id);
    expect([o.status, o.paymentStatus]).toEqual(['CONFIRMED', 'UNPAID']);
  });

  it('đơn COD mà Zalo báo trả bằng ZALOPAY: không PAID, không xác nhận, đưa người đối soát xem', async () => {
    const order = await codOrder();
    const { id, session } = await openSdk(order);
    zalo.set(id, { ...zalo.get(id)!, method: 'ZALOPAY', returnCode: 1 });
    expect(await checkout.syncFromClient(order.userId, order.code, id)).toMatchObject({ status: 'PENDING' });
    const t = (JSON.parse(session.extradata) as { t: string }).t;
    await zalopay.applyGatewayPayment(t, order.total, 'callback');
    const o = await fresh(order.id);
    expect([o.status, o.paymentStatus]).toEqual(['PENDING_PAYMENT', 'UNPAID']);
    expect(o.pancakeAttention).toBeTruthy();
  });

  it('get-status sập lúc notify tới: vẫn trả returnCode 1, cron khớp lại sau và đơn sang xử lý', async () => {
    const order = await codOrder();
    const { id } = await openSdk(order);
    http.get.mockRejectedValueOnce(new Error('timeout'));
    expect(await hook(notifyBody(id))).toMatchObject({ returnCode: 1 });
    expect((await fresh(order.id)).status).toBe('PENDING_PAYMENT');
    await cod.resolvePending(new Date(Date.now() + 3_600_000));
    expect((await fresh(order.id)).status).toBe('CONFIRMED');
  });

  it('giỏ tách hai đơn: một phiên ký tổng tiền, notify xác nhận cả hai', async () => {
    const a = await codOrder({ total: 100_000 });
    const b = await codOrder({ userId: a.userId, total: 70_000 });
    await prisma.order.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { checkoutGroup: a.code } });
    const { id, session } = await openSdk(b);
    expect(session.amount).toBe(170_000);
    await hook(notifyBody(id));
    expect([(await fresh(a.id)).status, (await fresh(b.id)).status]).toEqual(['CONFIRMED', 'CONFIRMED']);
  });

  it('quá hạn không xác nhận: cron tự huỷ đơn COD của Mini App, notify tới muộn không hồi sinh đơn và báo Zalo -1', async () => {
    const order = await codOrder({ createdAt: new Date(Date.UTC(2001, 0, 1)) });
    const { id } = await openSdk(order);
    const cron = new PendingPaymentExpiryCron(prisma, new SystemConfigService(prisma), orderStatus);
    await cron.expireStale();
    expect((await fresh(order.id)).status).toBe('CANCELLED');
    expect(notify.mock.calls.some((c) => c[1] === 'ORDER_PAYMENT_EXPIRED')).toBe(false);
    await hook(notifyBody(id));
    expect((await fresh(order.id)).status).toBe('CANCELLED');
    await reports.collect();
    const row = await prisma.zaloOrderStatusReport.findFirstOrThrow({ where: { gatewayOrderId: id } });
    expect(row.resultCode).toBe(-1);
  });

  it('khách đã chọn COD nhưng máy chủ chưa khớp được: cron tự huỷ chừa đơn đó lại', async () => {
    const order = await codOrder({ createdAt: new Date(Date.UTC(2001, 0, 1)) });
    const { id } = await openSdk(order);
    await checkout.bindFromClient(order.userId, order.code, id);
    http.get.mockRejectedValue(new Error('timeout'));
    await hook(notifyBody(id));
    await new PendingPaymentExpiryCron(prisma, new SystemConfigService(prisma), orderStatus).expireStale();
    expect((await fresh(order.id)).status).toBe('PENDING_PAYMENT');
  });

  it('đơn có hạn giữ hàng đã qua mà Zalo đã báo khách chọn COD: cron hạn giữ chừa lại; đơn chưa ai báo thì vẫn huỷ', async () => {
    const past = { paymentHoldUntil: new Date(Date.now() - 60_000) };
    const told = await codOrder();
    const silent = await codOrder();
    const { id } = await openSdk(told);
    await checkout.bindFromClient(told.userId, told.code, id);
    http.get.mockRejectedValue(new Error('timeout'));
    await hook(notifyBody(id));
    await prisma.order.updateMany({ where: { id: { in: [told.id, silent.id] } }, data: past });
    await new PendingPaymentExpiryCron(prisma, new SystemConfigService(prisma), orderStatus).expireFlashHolds();
    expect((await fresh(told.id)).status).toBe('PENDING_PAYMENT');
    expect((await fresh(silent.id)).status).toBe('CANCELLED');
  });

  it('giỏ tách hết hạn giữ hàng lúc khách đang mở màn Zalo: cron chừa cả giỏ, khách xác nhận thì cả hai đơn đi; bỏ dở quá ân hạn thì huỷ cả hai', async () => {
    const basket = async () => {
      const a = await codOrder({ total: 100_000 });
      const b = await codOrder({ userId: a.userId, total: 70_000 });
      const both = { id: { in: [a.id, b.id] } };
      await prisma.order.updateMany({ where: both, data: { checkoutGroup: a.code } });
      const { id } = await openSdk(a);
      await prisma.order.updateMany({ where: both, data: { paymentHoldUntil: new Date(Date.now() - 60_000) } });
      return { id, statuses: async () => [(await fresh(a.id)).status, (await fresh(b.id)).status] };
    };
    const cron = new PendingPaymentExpiryCron(prisma, new SystemConfigService(prisma), orderStatus);
    const paying = await basket();
    await cron.expireFlashHolds();
    expect(await paying.statuses()).toEqual(['PENDING_PAYMENT', 'PENDING_PAYMENT']);
    await hook(notifyBody(paying.id));
    expect(await paying.statuses()).toEqual(['CONFIRMED', 'CONFIRMED']);

    const left = await basket();
    await cron.expireFlashHolds(new Date(Date.now() + 21 * 60_000));
    expect(await left.statuses()).toEqual(['CANCELLED', 'CANCELLED']);
  });

  it('xác nhận sau giờ chốt của ngày giao: đơn thực phẩm không vào xử lý, cron huỷ; đơn Tubu cùng giỏ vẫn đi; báo Zalo theo cả giỏ', async () => {
    const a = await codOrder();
    const b = await codOrder({ userId: a.userId });
    await prisma.order.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { checkoutGroup: a.code } });
    const { id } = await openSdk(a);
    await prisma.order.update({ where: { id: b.id }, data: { shippingAddress: { food: { date: '2026-01-02', cutoff: '21:00' } } } });
    await expect(checkout.createSession(b.userId, b.code)).rejects.toMatchObject({ status: 400 });
    await hook(notifyBody(id));
    expect([(await fresh(a.id)).status, (await fresh(b.id)).status]).toEqual(['CONFIRMED', 'PENDING_PAYMENT']);
    await new PendingPaymentExpiryCron(prisma, new SystemConfigService(prisma), orderStatus).expireFlashHolds(new Date(Date.now() + 1_000));
    expect(await fresh(b.id)).toMatchObject({ status: 'CANCELLED', paymentStatus: 'UNPAID' });
    expect((await fresh(a.id)).status).toBe('CONFIRMED');
    await prisma.order.update({ where: { id: a.id }, data: { status: 'DELIVERED', deliveredAt: new Date(), deliveredEffectsAt: new Date() } });
    await reports.collect();
    const rows = await prisma.zaloOrderStatusReport.findMany({ where: { gatewayOrderId: id } });
    expect(rows.map((r) => r.resultCode)).toEqual([1]);
  });

  it('khách chọn COD, app tắt trước khi báo mã, get-status lỗi: cron chưa huỷ; khớp được thì đơn được xác nhận', async () => {
    const order = await codOrder({ createdAt: new Date(Date.UTC(2001, 0, 1)) });
    const { id } = await openSdk(order);
    http.get.mockRejectedValueOnce(new Error('timeout'));
    await hook(notifyBody(id));
    await new PendingPaymentExpiryCron(prisma, new SystemConfigService(prisma), orderStatus).expireStale();
    expect((await fresh(order.id)).status).toBe('PENDING_PAYMENT');
    await cod.resolvePending(new Date(Date.now() + 3_600_000));
    expect(await fresh(order.id)).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'UNPAID' });
  });

  it('notify chạy chồng với huỷ đơn: hoặc huỷ hoặc xác nhận, không bao giờ cả hai', async () => {
    for (let i = 0; i < 8; i++) {
      const order = await codOrder();
      const { id } = await openSdk(order);
      await Promise.allSettled([
        hook(notifyBody(id)),
        orderStatus.setStatus(order.id, 'CANCELLED', { actorType: 'SYSTEM', expectedStatus: 'PENDING_PAYMENT', onlyIfUnpaid: true }),
      ]);
      const history = await prisma.orderStatusHistory.findMany({ where: { orderId: order.id }, select: { fromStatus: true, toStatus: true } });
      expect(history.filter((h) => h.fromStatus === 'PENDING_PAYMENT')).toHaveLength(1);
    }
  });

  describe('updateOrderStatus', () => {
    async function confirmed(over: Partial<Prisma.OrderUncheckedCreateInput> = {}) {
      const order = await codOrder(over);
      const { id } = await openSdk(order);
      await hook(notifyBody(id));
      return { order, id };
    }
    const mine = (id: string) => http.post.mock.calls.filter((c) => (c[1] as { orderId: string }).orderId === id).map((c) => (c[1] as { resultCode: number }).resultCode);
    const later = () => new Date(Date.now() + 48 * 3_600_000);

    it('giao xong: gửi resultCode 1 đúng một lần dù nhiều lượt chạy chồng; thân và chữ ký đúng tài liệu', async () => {
      const { order, id } = await confirmed();
      await reports.collect();
      expect(mine(id)).toEqual([]);
      await prisma.order.update({ where: { id: order.id }, data: { status: 'DELIVERED', deliveredAt: new Date(), deliveredEffectsAt: new Date() } });
      await Promise.all([reports.collect(), reports.collect()]);
      await Promise.all([reports.send(), reports.send(), reports.send()]);
      await reports.send(later());
      expect(mine(id)).toEqual([1]);
      const [url, body] = http.post.mock.calls.find((c) => (c[1] as { orderId: string }).orderId === id)!;
      expect(url).toBe(`https://payment-mini.zalo.me/api/transaction/${APP}/cod-callback-payment`);
      expect(body).toEqual({ appId: APP, orderId: id, resultCode: 1, mac: sign(`appId=${APP}&orderId=${id}&resultCode=1&privateKey=${KEY}`) });
    });

    it('huỷ hay giao hỏng: gửi -1; trả hàng sau khi đã giao: gửi 1 rồi 2, đúng thứ tự', async () => {
      const a = await confirmed();
      const b = await confirmed();
      await prisma.order.update({ where: { id: a.order.id }, data: { status: 'CANCELLED', reversalEffectsAt: new Date() } });
      await prisma.order.update({ where: { id: b.order.id }, data: { status: 'RETURNED', deliveredAt: new Date(), reversalEffectsAt: new Date() } });
      await reports.collect();
      await reports.collect();
      await reports.send();
      await reports.send();
      expect(mine(a.id)).toEqual([-1]);
      expect(mine(b.id)).toEqual([1, 2]);
    });

    it('Zalo lỗi: giữ trong hàng đợi, gửi lại sau, thành công thì thôi; đơn không bị ảnh hưởng', async () => {
      const { order, id } = await confirmed();
      await prisma.order.update({ where: { id: order.id }, data: { status: 'CANCELLED', reversalEffectsAt: new Date() } });
      await reports.collect();
      http.post.mockRejectedValueOnce(new Error('timeout'));
      await reports.send();
      let row = await prisma.zaloOrderStatusReport.findFirstOrThrow({ where: { gatewayOrderId: id } });
      expect(row).toMatchObject({ status: 'PENDING', attempts: 1 });
      http.post.mockResolvedValueOnce({ data: { err: -2003, msg: 'too many requests' } });
      await reports.send(later());
      row = await prisma.zaloOrderStatusReport.findFirstOrThrow({ where: { gatewayOrderId: id } });
      expect(row).toMatchObject({ status: 'PENDING', attempts: 2 });
      await prisma.zaloOrderStatusReport.update({ where: { id: row.id }, data: { nextAttemptAt: new Date(0) } });
      await reports.send();
      await reports.send(later());
      row = await prisma.zaloOrderStatusReport.findFirstOrThrow({ where: { gatewayOrderId: id } });
      expect(row.status).toBe('SENT');
      expect(mine(id)).toHaveLength(3);
      expect((await fresh(order.id)).status).toBe('CANCELLED');
    });

    it('đơn không qua SDK (web COD): không gửi gì', async () => {
      const order = await codOrder({ status: 'DELIVERED', platform: 'web', deliveredAt: new Date() });
      await reports.collect();
      expect(await prisma.zaloOrderStatusReport.count({ where: { attempt: { orderId: order.id } } })).toBe(0);
    });

    it('giỏ tách: chờ mọi đơn xong mới báo; một đơn giao được là 1', async () => {
      const a = await codOrder();
      const b = await codOrder({ userId: a.userId });
      await prisma.order.updateMany({ where: { id: { in: [a.id, b.id] } }, data: { checkoutGroup: a.code } });
      const { id } = await openSdk(a);
      await hook(notifyBody(id));
      await prisma.order.update({ where: { id: a.id }, data: { status: 'CANCELLED', reversalEffectsAt: new Date() } });
      await reports.collect();
      expect(await prisma.zaloOrderStatusReport.count({ where: { gatewayOrderId: id } })).toBe(0);
      await prisma.order.update({ where: { id: b.id }, data: { status: 'DELIVERED', deliveredAt: new Date(), deliveredEffectsAt: new Date() } });
      await reports.collect();
      const rows = await prisma.zaloOrderStatusReport.findMany({ where: { gatewayOrderId: id } });
      expect(rows.map((r) => r.resultCode)).toEqual([1]);
    });
  });
});
