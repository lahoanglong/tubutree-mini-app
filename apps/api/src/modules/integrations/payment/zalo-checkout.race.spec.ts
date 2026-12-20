import { createHmac } from 'node:crypto';
import axios from 'axios';

jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn() } }));
const axiosGet = (axios as unknown as { get: jest.Mock }).get;
import { RaceDb, tick } from '../../../../test/fakes/race-db.fake';
import { ZalopayService } from './zalopay.service';
import { ZaloCheckoutService } from './zalo-checkout.service';

/**
 * Checkout SDK của Zalo: callback gửi lại, khách bấm nhanh (hai phiên ký), Mini App đồng bộ và cron đối soát cùng chạm một đơn.
 * Chạy ZaloCheckoutService + ZalopayService THẬT trên cơ sở dữ liệu giả có khoá dòng và unique (test/fakes/race-db.fake.ts), nên lỗ hổng
 * "đọc rồi ghi" hay thiếu ràng buộc unique sẽ làm test đỏ thay vì xanh giả như bản mock từng hàm.
 */
const KEY = 'race-private-key';
const APP = '1234567890';
const sign = (s: string) => createHmac('sha256', KEY).update(s).digest('hex');

const order = (over: Record<string, unknown> = {}) => ({
  id: 'o1',
  code: 'TUBU1',
  userId: 'u1',
  status: 'PENDING_PAYMENT',
  paymentStatus: 'UNPAID',
  paymentMethod: 'ZALOPAY',
  paymentTxnId: null,
  total: 100_000,
  platform: 'miniapp',
  hasRecyclingPickup: false,
  placedForCustomer: false,
  endCustomerKey: null,
  shippingAddress: null,
  ...over,
});

const attempt = (id: string, appTransId: string, over: Record<string, unknown> = {}) => ({
  id,
  orderId: 'o1',
  provider: 'ZALO_CHECKOUT',
  appTransId,
  amount: 100_000,
  gatewayOrderId: null,
  gatewayTransId: null,
  gatewayMethod: null,
  succeededAt: null,
  failedAt: null,
  failMessage: null,
  resolvedAt: null,
  createdAt: new Date(Date.now() - 3_600_000),
  ...over,
});

const extradata = (t: string) => encodeURIComponent(JSON.stringify({ orderCode: 'TUBU1', t }));

function callbackBody(
  t: string,
  zaloOrderId: string,
  transId: string,
  over: Record<string, unknown> = {},
) {
  const data: Record<string, unknown> = {
    appId: APP,
    orderId: zaloOrderId,
    transId,
    method: 'ZALOPAY',
    amount: 100_000,
    description: 'Tubu Tree - Thanh toán đơn TUBU1',
    resultCode: 1,
    message: 'Payment successful',
    extradata: extradata(t),
    ...over,
  };
  const simple = ['appId', 'amount', 'description', 'orderId', 'message', 'resultCode', 'transId']
    .map((k) => `${k}=${data[k]}`)
    .join('&');
  const overall = Object.keys(data)
    .sort()
    .map((k) => `${k}=${data[k]}`)
    .join('&');
  return { data, mac: sign(simple), overallMac: sign(overall) };
}

function setup(attempts: Record<string, unknown>[], orderOver: Record<string, unknown> = {}) {
  const db = new RaceDb({
    order: {},
    paymentAttempt: {
      unique: [
        { fields: ['appTransId'] },
        { fields: ['gatewayOrderId'], when: (r) => r.gatewayOrderId != null },
      ],
      relations: { order: { table: 'order', fk: 'orderId' } },
    },
    orderCustomerRefund: { unique: [{ fields: ['orderId', 'kind', 'refKey'] }] },
    analyticsEvent: {},
    orderStatusHistory: {},
    user: {},
  });
  db.seed('order', [order(orderOver)]);
  db.seed('paymentAttempt', attempts);
  db.handlers.push({
    match: /SELECT 1 FROM "orders" WHERE "id"/,
    run: async (c) => {
      if (c.locking) await c.lockRow('order', c.params[0] as string);
      return [{ '?column?': 1 }];
    },
  });
  db.handlers.push({
    match: /SELECT "status" FROM "orders" WHERE "id"/,
    run: async (c) => {
      const id = c.params[0] as string;
      if (c.locking) await c.lockRow('order', id);
      return [{ status: db.rows('order').find((o) => o.id === id)?.status }];
    },
  });
  const notifyMock = jest.fn().mockResolvedValue(undefined);
  const notifications = {
    notify: notifyMock,
    notifySafe: jest.fn().mockResolvedValue(true),
    notifyWithRetry: (u: string, c: string, d: unknown) => notifyMock(u, c, d),
  };
  const afterPaid = jest.fn().mockResolvedValue(undefined);
  const analytics = {
    record: async (tx: any, e: { eventName: string; props: Record<string, unknown> }) => {
      await tx.analyticsEvent.create({
        data: { eventName: e.eventName, orderId: e.props.orderId },
      });
    },
  };
  const zpConfig = {
    get: (k: string) => (k === 'ZALOPAY_ENDPOINT' ? 'https://zalopay.test' : `v-${k}`),
  };
  const zalopay = new ZalopayService(
    db.client,
    notifications as never,
    zpConfig as never,
    undefined,
    analytics as never,
    { afterPaid } as never,
  );
  const cfg: Record<string, string> = {
    ZALO_CHECKOUT_PRIVATE_KEY: KEY,
    ZALO_MINIAPP_ID: APP,
    NODE_ENV: 'test',
  };
  const svc = new ZaloCheckoutService(db.client, zalopay, {
    get: (k: string) => cfg[k] ?? '',
  } as never);
  return {
    db,
    svc,
    notifications,
    afterPaid,
    refunds: () => db.rows('orderCustomerRefund'),
    paidEvents: () => db.rows('analyticsEvent').filter((e) => e.eventName === 'order_paid'),
  };
}

/** get-status của Zalo: trả giao dịch thành công của đúng mã đơn Zalo được hỏi. */
const zaloStatusFor = (byOrderId: Record<string, { t: string; transId: string }>) =>
  axiosGet.mockImplementation(async (_url: string, cfg: { params: { orderId: string } }) => {
    await tick();
    const hit = byOrderId[cfg.params.orderId];
    return {
      data: hit
        ? {
            returnCode: 1,
            amount: 100_000,
            method: 'ZALOPAY',
            transId: hit.transId,
            extradata: extradata(hit.t),
          }
        : { returnCode: 0 },
    };
  });

beforeEach(() => axiosGet.mockReset());

describe('Zalo Checkout — callback / đồng bộ / cron cùng chạm một lần trả', () => {
  it('năm callback giống hệt chạy chồng (Zalo gọi lại): đúng MỘT lần PAID, một sự kiện, một tin, không khoản hoàn, cả năm đều returnCode 1', async () => {
    const { db, svc, notifications, afterPaid, refunds, paidEvents } = setup([
      attempt('a1', 'zc_TUBU1_aaaaaa'),
    ]);
    const body = callbackBody('zc_TUBU1_aaaaaa', 'ZMP-1', 'T-1');
    const out = await Promise.all(Array.from({ length: 5 }, () => svc.handleCallback(body)));
    expect(out.every((o) => o.returnCode === 1)).toBe(true);
    expect(db.row('order', 'o1')).toMatchObject({ paymentStatus: 'PAID', status: 'CONFIRMED' });
    expect(paidEvents()).toHaveLength(1);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(afterPaid).toHaveBeenCalledTimes(1);
    expect(refunds()).toHaveLength(0);
    expect(db.row('paymentAttempt', 'a1')).toMatchObject({
      gatewayOrderId: 'ZMP-1',
      gatewayTransId: 'T-1',
    });
    expect(db.stats.lockWaits).toBeGreaterThan(0);
  });

  it('callback + /sync của Mini App + cron đối soát cùng một lúc: đúng MỘT lần PAID, không khoản hoàn', async () => {
    const { db, svc, notifications, refunds, paidEvents } = setup([
      attempt('a1', 'zc_TUBU1_aaaaaa', { gatewayOrderId: 'ZMP-1' }),
    ]);
    zaloStatusFor({ 'ZMP-1': { t: 'zc_TUBU1_aaaaaa', transId: 'T-1' } });
    await Promise.all([
      svc.handleCallback(callbackBody('zc_TUBU1_aaaaaa', 'ZMP-1', 'T-1')),
      svc.syncFromClient('u1', 'TUBU1', 'ZMP-1'),
      svc.reconcileAttempt('zc_TUBU1_aaaaaa', 'ZMP-1'),
      svc.handleCallback(callbackBody('zc_TUBU1_aaaaaa', 'ZMP-1', 'T-1')),
    ]);
    expect(db.row('order', 'o1')).toMatchObject({ paymentStatus: 'PAID', status: 'CONFIRMED' });
    expect(paidEvents()).toHaveLength(1);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(refunds()).toHaveLength(0);
  });

  it('khách bấm nhanh mở hai phiên ký và trả cả hai (hai mã đơn Zalo, hai transId), mỗi callback gửi lại hai lần: một PAID, đúng MỘT khoản hoàn OVERPAYMENT', async () => {
    const { db, svc, notifications, refunds, paidEvents } = setup([
      attempt('a1', 'zc_TUBU1_aaaaaa'),
      attempt('a2', 'zc_TUBU1_bbbbbb'),
    ]);
    const b1 = callbackBody('zc_TUBU1_aaaaaa', 'ZMP-1', 'T-1');
    const b2 = callbackBody('zc_TUBU1_bbbbbb', 'ZMP-2', 'T-2');
    await Promise.all([
      svc.handleCallback(b1),
      svc.handleCallback(b2),
      svc.handleCallback(b2),
      svc.handleCallback(b1),
    ]);
    expect(db.row('order', 'o1')).toMatchObject({ paymentStatus: 'PAID' });
    expect(paidEvents()).toHaveLength(1);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(db.rows('paymentAttempt').filter((a) => a.succeededAt)).toHaveLength(1);
    expect(refunds()).toHaveLength(1);
    expect(refunds()[0]).toMatchObject({ kind: 'OVERPAYMENT', amount: 100_000, orderId: 'o1' });
  });

  it('Zalo gọi lại callback thành công của lần trả đã ghi sau khi xong: không thêm PAID, tin hay khoản hoàn', async () => {
    const { db, svc, notifications, refunds, paidEvents } = setup([
      attempt('a1', 'zc_TUBU1_aaaaaa'),
    ]);
    const body = callbackBody('zc_TUBU1_aaaaaa', 'ZMP-1', 'T-1');
    await svc.handleCallback(body);
    await Promise.all([svc.handleCallback(body), svc.handleCallback(body)]);
    expect(paidEvents()).toHaveLength(1);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(refunds()).toHaveLength(0);
    expect(db.row('order', 'o1')).toMatchObject({ paymentStatus: 'PAID' });
  });

  it('khách huỷ đơn đúng lúc callback tới: không bao giờ CANCELLED + PAID; tiền thành đúng MỘT khoản LATE_PAYMENT dù callback gửi lại', async () => {
    const { db, svc, notifications, refunds, paidEvents } = setup([
      attempt('a1', 'zc_TUBU1_aaaaaa'),
    ]);
    let cancelApplied!: () => void;
    const applied = new Promise<void>((resolve) => (cancelApplied = resolve));
    const cancel = db.client.$transaction(async (tx: any) => {
      const res = await tx.order.updateMany({
        where: { id: 'o1', status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID' },
        data: { status: 'CANCELLED' },
      });
      cancelApplied();
      for (let i = 0; i < 5; i++) await tick();
      return res.count;
    });
    await applied;
    const body = callbackBody('zc_TUBU1_aaaaaa', 'ZMP-1', 'T-1');
    await Promise.all([cancel, svc.handleCallback(body), svc.handleCallback(body)]);
    expect(db.row('order', 'o1')).toMatchObject({ status: 'CANCELLED', paymentStatus: 'UNPAID' });
    expect(paidEvents()).toHaveLength(0);
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(refunds()).toHaveLength(1);
    expect(refunds()[0]).toMatchObject({ kind: 'LATE_PAYMENT', amount: 100_000 });
  });

  it('callback thất bại và thành công của cùng lệnh chạy chồng: thành công thắng, lần thử không bị hạ xuống thất bại', async () => {
    const { db, svc, refunds, paidEvents } = setup([attempt('a1', 'zc_TUBU1_aaaaaa')]);
    await Promise.all([
      svc.handleCallback(
        callbackBody('zc_TUBU1_aaaaaa', 'ZMP-1', 'T-1', {
          resultCode: -1,
          message: 'fail',
          method: 'ZALOPAY',
        }),
      ),
      svc.handleCallback(callbackBody('zc_TUBU1_aaaaaa', 'ZMP-1', 'T-1')),
    ]);
    expect(db.row('order', 'o1')).toMatchObject({ paymentStatus: 'PAID' });
    expect(db.row('paymentAttempt', 'a1')!.succeededAt).toBeInstanceOf(Date);
    expect(paidEvents()).toHaveLength(1);
    expect(refunds()).toHaveLength(0);
  });

  it('callback có số tiền lệch (chữ ký đúng): không PAID, không khoản hoàn, lần gửi lại vẫn nhận returnCode 1', async () => {
    const { db, svc, refunds, paidEvents } = setup([attempt('a1', 'zc_TUBU1_aaaaaa')]);
    const body = callbackBody('zc_TUBU1_aaaaaa', 'ZMP-1', 'T-1', { amount: 1000 });
    const out = await Promise.all([svc.handleCallback(body), svc.handleCallback(body)]);
    expect(out.every((o) => o.returnCode === 1)).toBe(true);
    expect(db.row('order', 'o1')).toMatchObject({
      paymentStatus: 'UNPAID',
      status: 'PENDING_PAYMENT',
    });
    expect(paidEvents()).toHaveLength(0);
    expect(refunds()).toHaveLength(0);
  });
});
