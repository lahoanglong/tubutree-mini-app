import { createHmac } from 'node:crypto';
import axios from 'axios';
import { BadRequestException, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import { ZaloCheckoutService } from './zalo-checkout.service';
import { ZaloCodService } from './zalo-cod.service';
import type { ZalopayService } from './zalopay.service';

jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('../mss/mss-order-mirror.touch', () => ({ touchOrderMirror: jest.fn() }));
const mockPancake = jest.fn();
jest.mock('../pancake/pancake-queue', () => ({ enqueuePancakePush: (...a: unknown[]) => mockPancake(...a) }));
const mockStaffNotice = jest.fn();
jest.mock('../../orders/staff-order-notify', () => ({ notifyStaffNewOrder: (...a: unknown[]) => mockStaffNotice(...a) }));
const axiosGet = (axios as unknown as { get: jest.Mock }).get;

const KEY = 'test-private-key';
const APP = '1234567890';
const sign = (s: string) => createHmac('sha256', KEY).update(s).digest('hex');

type Row = Record<string, unknown>;

/** Đủ cho các phép so của service: bằng, null, not, in, gte, lte. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) => {
    const x = row[k] ?? null;
    if (v === null || typeof v !== 'object' || v instanceof Date) return x === v;
    const c = v as { not?: unknown; in?: unknown[]; gte?: Date; lte?: Date };
    if ('not' in c) return x !== c.not;
    if (c.in) return c.in.includes(x);
    if (c.gte) return (x as Date) >= c.gte;
    if (c.lte) return (x as Date) <= c.lte;
    return false;
  });
}

function table(rows: Row[], defaults: Row = {}) {
  let n = rows.length;
  const find = (where: Row) => rows.filter((r) => matches(r, where));
  const apply = (r: Row, data: Row) => {
    for (const [k, v] of Object.entries(data)) r[k] = v && typeof v === 'object' && 'increment' in v ? (r[k] as number) + (v as { increment: number }).increment : v;
  };
  const insert = (data: Row) => {
    const row = { id: `n${++n}`, ...defaults, ...data };
    rows.push(row);
    return row;
  };
  return {
    rows,
    findUnique: jest.fn(async ({ where }: { where: Row }) => (find(where)[0] ? { ...find(where)[0] } : null)),
    findUniqueOrThrow: jest.fn(async ({ where }: { where: Row }) => ({ ...find(where)[0]! })),
    findFirst: jest.fn(async ({ where }: { where: Row }) => (find(where)[0] ? { ...find(where)[0] } : null)),
    findMany: jest.fn(async ({ where }: { where: Row }) => find(where).map((r) => ({ ...r }))),
    count: jest.fn(async ({ where }: { where: Row }) => find(where).length),
    create: jest.fn(async ({ data }: { data: Row }) => insert(data)),
    createMany: jest.fn(async ({ data }: { data: Row[] }) => {
      const fresh = data.filter((d) => !rows.some((r) => r.gatewayOrderId === d.gatewayOrderId && r.resultCode === d.resultCode));
      fresh.forEach(insert);
      return { count: fresh.length };
    }),
    update: jest.fn(async ({ where, data }: { where: Row; data: Row }) => apply(find(where)[0]!, data)),
    updateMany: jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
      const hit = find(where);
      hit.forEach((r) => apply(r, data));
      return { count: hit.length };
    }),
  };
}

const order = (over: Row = {}): Row => ({
  id: 'o1', code: 'TB1', userId: 'u1', total: 250000, status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', paymentMethod: 'COD',
  checkoutGroup: null, paymentHoldUntil: null, fulfiller: 'TUBU', hasRecyclingPickup: false, gomdonStatus: null, referrerUserId: null, ...over,
});
const attemptRow = (over: Row = {}): Row => ({
  id: 'a1', orderId: 'o1', provider: 'ZALO_CHECKOUT', appTransId: 'zc_TB1_a', amount: 250000, gatewayOrderId: null, gatewayTransId: null,
  gatewayMethod: null, succeededAt: null, failedAt: null, failMessage: null, resolvedAt: null, codConfirmedAt: null, codReportCode: null,
  createdAt: new Date(), ...over,
});

function setup(opts: { configured?: boolean; production?: boolean; orders?: Row[]; attempts?: Row[] } = {}) {
  const orders = table(opts.orders ?? [order()]);
  const attempts = table(opts.attempts ?? [attemptRow()]);
  const notifies = table([], { attempts: 0, resolvedAt: null, lastError: null });
  const reports = table([]);
  const history = table([]);
  const findAttempt = attempts.findUnique;
  const withOrder = jest.fn(async (args: { where: Row; include?: unknown }) => {
    const a = await findAttempt(args);
    return a && args.include ? { ...a, order: orders.rows.find((o) => o.id === a.orderId) } : a;
  });
  const prisma = {
    order: orders,
    paymentAttempt: { ...attempts, findUnique: withOrder },
    zaloCheckoutNotify: {
      ...notifies,
      createMany: jest.fn(async ({ data }: { data: Row[] }) => {
        const fresh = data.filter((d) => !notifies.rows.some((r) => r.gatewayOrderId === d.gatewayOrderId));
        for (const d of fresh) await notifies.create({ data: d });
        return { count: fresh.length };
      }),
    },
    zaloOrderStatusReport: reports,
    orderStatusHistory: history,
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown): Promise<unknown> => fn(prisma)),
  };
  const zalopay = { flagNeedsReview: jest.fn().mockResolvedValue(undefined), applyGatewayPayment: jest.fn(), recordOverpayment: jest.fn() };
  const notifications = { notifyWithRetry: jest.fn().mockResolvedValue(undefined) };
  const cfg: Record<string, string> = opts.configured === false ? {} : { ZALO_CHECKOUT_PRIVATE_KEY: KEY, ZALO_MINIAPP_ID: APP };
  cfg.NODE_ENV = opts.production ? 'production' : 'test';
  const config = { get: (k: string) => cfg[k] ?? '' } as unknown as ConfigService<never, true>;
  const cod = new ZaloCodService(
    prisma as unknown as PrismaService,
    zalopay as unknown as ZalopayService,
    notifications as unknown as NotificationsService,
    config,
    {} as never,
  );
  const checkout = new ZaloCheckoutService(prisma as unknown as PrismaService, zalopay as unknown as ZalopayService, config, cod);
  return { cod, checkout, prisma, orders: orders.rows, attempts: attempts.rows, notifies: notifies.rows, reports: reports.rows, history: history.rows, zalopay, notifications };
}

const extradata = (t: string) => JSON.stringify({ orderCode: 'TB1', t });
/** get-status của Zalo theo mã đơn Zalo. */
function zaloSays(byOrder: Record<string, Row>) {
  axiosGet.mockImplementation(async (_url: string, { params }: { params: { orderId: string } }) => ({ data: byOrder[params.orderId] ?? {} }));
}
function notify(orderId = 'ZMP-1', over: Row = {}) {
  const data: Row = { appId: APP, orderId, method: 'COD', ...over };
  return { data, mac: sign(`appId=${data.appId}&orderId=${data.orderId}&method=${data.method}`) };
}

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  for (const level of ['log', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')));
  }
  axiosGet.mockReset();
  mockPancake.mockReset().mockResolvedValue(undefined);
  mockStaffNotice.mockReset().mockResolvedValue('SENT');
});
afterEach(() => jest.restoreAllMocks());

function expectNoSecretIn(texts: string[], ...extra: string[]) {
  for (const t of texts) for (const secret of [KEY, ...extra]) expect(t).not.toContain(secret);
}

describe('ZaloCodService.handleNotify', () => {
  it('sai chữ ký: 401, không ghi gì, không hỏi Zalo; log không lộ khoá, chữ ký hay thân webhook', async () => {
    const { cod, prisma, orders } = setup();
    const body = { ...notify(), mac: 'f'.repeat(64) };
    await expect(cod.handleNotify(body)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.zaloCheckoutNotify.createMany).not.toHaveBeenCalled();
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
    expect(axiosGet).not.toHaveBeenCalled();
    expect(orders[0]!.status).toBe('PENDING_PAYMENT');
    expectNoSecretIn(logs, body.mac, sign(`appId=${APP}&orderId=ZMP-1&method=COD`), 'ZMP-1');
  });

  it('appId của Mini App khác (chữ ký đúng): 400, không ghi gì', async () => {
    const { cod, prisma, notifies } = setup();
    await expect(cod.handleNotify(notify('ZMP-1', { appId: '999' }))).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.zaloCheckoutNotify.createMany).not.toHaveBeenCalled();
    expect(notifies).toHaveLength(0);
  });

  it('thiếu data/mac → 400; chưa cấu hình → returnCode -1, không ghi', async () => {
    await expect(setup().cod.handleNotify({})).rejects.toBeInstanceOf(BadRequestException);
    const { cod, notifies } = setup({ configured: false });
    expect((await cod.handleNotify(notify())).returnCode).toBe(-1);
    expect(notifies).toHaveLength(0);
  });

  it('cách trả không phải COD: nhận (returnCode 1), không đổi đơn', async () => {
    const { cod, orders, notifies } = setup();
    expect((await cod.handleNotify(notify('ZMP-1', { method: 'ZALOPAY' }))).returnCode).toBe(1);
    await cod.idle();
    expect(notifies[0]).toMatchObject({ outcome: 'IGNORED_METHOD' });
    expect(orders[0]!.status).toBe('PENDING_PAYMENT');
    expect(axiosGet).not.toHaveBeenCalled();
  });

  it('notify tới TRƯỚC khi Mini App báo mã đơn: khớp theo extradata máy chủ ký, đơn CONFIRMED vẫn UNPAID, đẩy kho và báo khách', async () => {
    const { cod, orders, attempts, notifies, history, notifications } = setup();
    zaloSays({ 'ZMP-1': { returnCode: 0, extradata: extradata('zc_TB1_a'), amount: 250000 } });
    expect(await cod.handleNotify(notify())).toEqual({ returnCode: 1, returnMessage: 'success' });
    await cod.idle();
    expect(orders[0]).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'UNPAID' });
    expect(attempts[0]).toMatchObject({ gatewayOrderId: 'ZMP-1', gatewayMethod: 'COD', succeededAt: null });
    expect(attempts[0]!.codConfirmedAt).toBeInstanceOf(Date);
    expect(notifies[0]).toMatchObject({ outcome: 'CONFIRMED' });
    expect(history).toHaveLength(1);
    expect(mockPancake).toHaveBeenCalledTimes(1);
    expect(notifications.notifyWithRetry).toHaveBeenCalledTimes(1);
  });

  it('khách xác nhận COD: báo nhân viên đơn mới đúng một lần mỗi đơn của giỏ, chưa xác nhận thì chưa báo', async () => {
    const { cod } = setup({
      orders: [order({ checkoutGroup: 'g1' }), order({ id: 'o2', code: 'TB2', checkoutGroup: 'g1', total: 100000, fulfiller: 'MERCHANT' })],
      attempts: [attemptRow({ amount: 350000 })],
    });
    axiosGet.mockRejectedValueOnce(new Error('timeout'));
    await cod.handleNotify(notify());
    await cod.idle();
    expect(mockStaffNotice).not.toHaveBeenCalled();
    zaloSays({ 'ZMP-1': { returnCode: 0, extradata: extradata('zc_TB1_a'), amount: 350000 } });
    await cod.resolvePending(new Date(Date.now() + 3_600_000));
    await cod.handleNotify(notify());
    await cod.idle();
    expect(mockStaffNotice.mock.calls.map((c) => c[1])).toEqual(['o1', 'o2']);
  });

  it('notify gửi lại: vẫn returnCode 1, chỉ xử lý một lần', async () => {
    const { cod, history, notifications, notifies } = setup();
    zaloSays({ 'ZMP-1': { returnCode: 0, extradata: extradata('zc_TB1_a') } });
    await cod.handleNotify(notify());
    await cod.idle();
    expect((await cod.handleNotify(notify())).returnCode).toBe(1);
    await cod.idle();
    await cod.resolvePending(new Date(Date.now() + 3_600_000));
    expect(notifies).toHaveLength(1);
    expect(history).toHaveLength(1);
    expect(mockPancake).toHaveBeenCalledTimes(1);
    expect(notifications.notifyWithRetry).toHaveBeenCalledTimes(1);
  });

  it('get-status lỗi: giữ notify để cron làm lại, log và lastError không lộ khoá hay chữ ký; lượt sau xác nhận', async () => {
    const { cod, orders, notifies } = setup();
    axiosGet.mockRejectedValueOnce(new Error('timeout'));
    await cod.handleNotify(notify());
    await cod.idle();
    expect(orders[0]!.status).toBe('PENDING_PAYMENT');
    expect(notifies[0]).toMatchObject({ resolvedAt: null, attempts: 1 });
    expectNoSecretIn([...logs, String(notifies[0]!.lastError)], notify().mac);
    zaloSays({ 'ZMP-1': { returnCode: 0, extradata: extradata('zc_TB1_a') } });
    await cod.resolvePending(new Date(Date.now() + 3_600_000));
    expect(orders[0]!.status).toBe('CONFIRMED');
  });

  it('giỏ tách nhiều đơn: một xác nhận đưa mọi đơn COD còn chờ sang CONFIRMED', async () => {
    const { cod, orders } = setup({
      orders: [order({ checkoutGroup: 'g1' }), order({ id: 'o2', code: 'TB2', checkoutGroup: 'g1', total: 100000 })],
      attempts: [attemptRow({ amount: 350000 })],
    });
    zaloSays({ 'ZMP-1': { returnCode: 0, extradata: extradata('zc_TB1_a'), amount: 350000 } });
    await cod.handleNotify(notify());
    await cod.idle();
    expect(orders.map((o) => [o.status, o.paymentStatus])).toEqual([['CONFIRMED', 'UNPAID'], ['CONFIRMED', 'UNPAID']]);
  });

  it('notify đã ký thắng get-status báo thất bại: đơn được xác nhận, vẫn UNPAID', async () => {
    const { cod, orders, attempts } = setup();
    zaloSays({ 'ZMP-1': { returnCode: -1, extradata: extradata('zc_TB1_a'), amount: 250000 } });
    await cod.handleNotify(notify());
    await cod.idle();
    expect(orders[0]).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'UNPAID' });
    expect(attempts[0]).toMatchObject({ failedAt: null, succeededAt: null });
  });

  it('số tiền Zalo trả lệch đơn: không xác nhận, đánh dấu cần xem', async () => {
    const { cod, orders, zalopay } = setup();
    zaloSays({ 'ZMP-1': { returnCode: 0, extradata: extradata('zc_TB1_a'), amount: 1000 } });
    await cod.handleNotify(notify());
    await cod.idle();
    expect(orders[0]!.status).toBe('PENDING_PAYMENT');
    expect(zalopay.flagNeedsReview).toHaveBeenCalledTimes(1);
  });
});

describe('Đơn có ngày giao: xác nhận sau hạn đặt', () => {
  const food = (date: string) => ({ shippingAddress: { food: { date, cutoff: '21:00' } } });
  const zalo = () => zaloSays({ 'ZMP-1': { returnCode: 0, amount: 250000, extradata: extradata('zc_TB1_a') } });

  it('mở phiên sau hạn: từ chối, bảo khách đặt lại, không tạo lần thử', async () => {
    const { checkout, attempts } = setup({ orders: [order(food('2026-12-01'))], attempts: [] });
    await expect(checkout.createSession('u1', 'TB1')).rejects.toThrow('Đơn đã quá hạn xác nhận');
    expect(attempts).toHaveLength(0);
  });

  it('giỏ tách: đơn thực phẩm quá hạn ở lại chờ huỷ ngay, đơn Tubu vẫn vào xử lý; chỉ đơn Tubu được đẩy kho và báo khách', async () => {
    const { cod, orders, attempts, notifications } = setup({
      orders: [order({ checkoutGroup: 'TB1' }), order({ id: 'o2', code: 'TB2', checkoutGroup: 'TB1', fulfiller: 'MERCHANT', ...food('2026-12-01') })],
    });
    zalo();
    await cod.handleNotify(notify());
    await cod.idle();
    expect(orders[0]!.status).toBe('CONFIRMED');
    expect(orders[1]).toMatchObject({ status: 'PENDING_PAYMENT', paymentStatus: 'UNPAID', paymentHoldUntil: expect.any(Date) });
    expect(attempts[0]!.codConfirmedAt).toBeInstanceOf(Date);
    expect(mockPancake).toHaveBeenCalledTimes(1);
    expect(notifications.notifyWithRetry).toHaveBeenCalledTimes(1);
  });

  it('còn hạn: xác nhận như thường', async () => {
    const { cod, orders } = setup({ orders: [order(food('2099-01-02'))] });
    zalo();
    await cod.handleNotify(notify());
    await cod.idle();
    expect(orders[0]!.status).toBe('CONFIRMED');
  });
});

describe('Đơn COD qua lối của Mini App', () => {
  it('returnCode 0 không bao giờ xác nhận (chưa có notify)', async () => {
    const { checkout, orders } = setup();
    zaloSays({ 'ZMP-1': { returnCode: 0, method: 'COD', extradata: extradata('zc_TB1_a') } });
    await checkout.bindFromClient('u1', 'TB1', 'ZMP-1');
    expect(await checkout.syncFromClient('u1', 'TB1', 'ZMP-1')).toEqual({ status: 'PENDING' });
    expect(orders[0]!.status).toBe('PENDING_PAYMENT');
  });

  it('get-status returnCode 1 + COD: xác nhận, không bao giờ PAID, không đi đường ghi nhận tiền', async () => {
    const { checkout, orders, zalopay } = setup();
    zaloSays({ 'ZMP-1': { returnCode: 1, method: 'COD', extradata: extradata('zc_TB1_a') } });
    expect(await checkout.syncFromClient('u1', 'TB1', 'ZMP-1')).toEqual({ status: 'CONFIRMED' });
    expect(orders[0]).toMatchObject({ status: 'CONFIRMED', paymentStatus: 'UNPAID' });
    expect(zalopay.applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('gắn mã giao dịch của người khác rồi đồng bộ: 404, đơn không được xác nhận', async () => {
    const { checkout, orders } = setup({
      orders: [order(), order({ id: 'o2', code: 'TB2', userId: 'u2' })],
      attempts: [attemptRow(), attemptRow({ id: 'a2', orderId: 'o2', appTransId: 'zc_TB2_b' })],
    });
    zaloSays({ 'ZMP-OTHER': { returnCode: 1, method: 'COD', extradata: extradata('zc_TB2_b') } });
    await checkout.bindFromClient('u1', 'TB1', 'ZMP-OTHER');
    await expect(checkout.syncFromClient('u1', 'TB1', 'ZMP-OTHER')).rejects.toBeInstanceOf(NotFoundException);
    expect(orders.map((o) => o.status)).toEqual(['PENDING_PAYMENT', 'PENDING_PAYMENT']);
  });

  it('mở lại SDK khi mã đã gắn thuộc giao dịch khác: không xác nhận, vẫn cấp phiên mới ký sẵn COD', async () => {
    const { checkout, orders } = setup({ attempts: [attemptRow({ gatewayOrderId: 'ZMP-OTHER' })] });
    zaloSays({ 'ZMP-OTHER': { returnCode: 1, method: 'COD', extradata: extradata('zc_TB2_b') } });
    const s = await checkout.createSession('u1', 'TB1');
    expect(orders[0]!.status).toBe('PENDING_PAYMENT');
    expect(s).toMatchObject({ amount: 250000, method: JSON.stringify({ id: 'COD', isCustom: false }) });
    expect(s.mac).toBe(sign(`amount=250000&desc=${s.desc}&extradata=${s.extradata}&item=${JSON.stringify(s.item)}&method=${s.method}`));
  });

  it.each([1, -1])('callback ký resultCode %s của đơn COD không bao giờ đặt PAID hay áp tiền', async (resultCode) => {
    const { checkout, orders, zalopay } = setup();
    const data: Row = {
      appId: APP, orderId: 'ZMP-1', transId: 'T-1', method: 'COD', amount: 250000, description: 'd', resultCode, message: 'm',
      extradata: extradata('zc_TB1_a'),
    };
    const simple = ['appId', 'amount', 'description', 'orderId', 'message', 'resultCode', 'transId'].map((k) => `${k}=${data[k]}`).join('&');
    const overall = Object.keys(data).sort().map((k) => `${k}=${data[k]}`).join('&');
    await checkout.handleCallback({ data, mac: sign(simple), overallMac: sign(overall) });
    expect(orders[0]!.paymentStatus).toBe('UNPAID');
    expect(orders[0]!.status).toBe(resultCode === 1 ? 'CONFIRMED' : 'PENDING_PAYMENT');
    expect(zalopay.applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('đơn đã huỷ trước khi xác nhận tới: giữ CANCELLED, không đẩy kho', async () => {
    const { cod, orders } = setup({ orders: [order({ status: 'CANCELLED' })] });
    zaloSays({ 'ZMP-1': { returnCode: 0, extradata: extradata('zc_TB1_a') } });
    await cod.handleNotify(notify());
    await cod.idle();
    expect(orders[0]!.status).toBe('CANCELLED');
    expect(mockPancake).not.toHaveBeenCalled();
  });

  it('khách xác nhận ở phiên thứ hai của cùng đơn: đơn không đẩy lần nữa, đơn Zalo tới sau được xếp báo huỷ một lần', async () => {
    const { cod, attempts, reports } = setup({ attempts: [attemptRow(), attemptRow({ id: 'a2', appTransId: 'zc_TB1_b' })] });
    zaloSays({ 'ZMP-1': { returnCode: 0, extradata: extradata('zc_TB1_a') }, 'ZMP-2': { returnCode: 0, extradata: extradata('zc_TB1_b') } });
    await cod.handleNotify(notify('ZMP-1'));
    await cod.idle();
    await cod.handleNotify(notify('ZMP-2'));
    await cod.idle();
    await cod.handleNotify(notify('ZMP-2'));
    await cod.idle();
    expect(mockPancake).toHaveBeenCalledTimes(1);
    expect(reports).toEqual([expect.objectContaining({ attemptId: 'a2', gatewayOrderId: 'ZMP-2', resultCode: -1 })]);
    expect(attempts[1]!.codReportCode).toBe(-1);
  });
});
