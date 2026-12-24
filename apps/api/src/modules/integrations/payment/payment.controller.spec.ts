import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createValidationPipe } from '../../../common/validation-pipe';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { PaymentController } from './payment.controller';
import { ZalopayService } from './zalopay.service';
import { ZaloCheckoutService } from './zalo-checkout.service';
import { BankTransferService } from './bank-transfer.service';
import { ZaloCodService } from './zalo-cod.service';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';

const KEY2 = 'controller-key2';

/**
 * R2-LIFECYCLE-1: callback thật của ZaloPay là `{ data, mac, type }` (type 1 = đơn, 2 = agreement). Đi qua HTTP + đúng
 * ValidationPipe toàn cục của main.ts (whitelist + chặn trường lạ) thì không được 400 vì trường `type`.
 */
describe('POST /webhooks/zalopay qua ValidationPipe toàn cục', () => {
  let app: INestApplication;
  const order = { id: 'o1', code: 'TUBU1', userId: 'u1', paymentStatus: 'UNPAID', status: 'PENDING_PAYMENT', total: 285000 };
  const attempt = { id: 'a1', orderId: 'o1', appTransId: '261014_TUBU1_abc123', amount: 285000, order };
  const updateMany = jest.fn();
  const attemptUpdateMany = jest.fn();
  const notify = jest.fn();

  beforeAll(async () => {
    const prisma: Record<string, unknown> = {
      order: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn().mockResolvedValue(order), updateMany },
      paymentAttempt: { findUnique: jest.fn().mockResolvedValue(attempt), updateMany: attemptUpdateMany, update: jest.fn().mockResolvedValue({}) },
      orderStatusHistory: { create: jest.fn().mockResolvedValue({}) },
      $queryRaw: jest.fn().mockResolvedValue([{ status: 'PENDING_PAYMENT' }]),
      $transaction: jest.fn((cb: (tx: unknown) => unknown): unknown => cb(prisma)),
    };
    const config = {
      get: (k: string) =>
        ({ ZALOPAY_APP_ID: '2553', ZALOPAY_KEY1: 'k1', ZALOPAY_KEY2: KEY2, ZALOPAY_ENDPOINT: 'http://127.0.0.1:9' })[k] ?? '',
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [PaymentController],
      providers: [
        ZalopayService,
        { provide: PrismaService, useValue: prisma },
        { provide: NotificationsService, useValue: { notify, notifyWithRetry: (u: string, c: string, d: unknown) => notify(u, c, d) } },
        { provide: ConfigService, useValue: config },
        { provide: BankTransferService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(createValidationPipe());
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    updateMany.mockReset().mockResolvedValue({ count: 1 });
    attemptUpdateMany.mockReset().mockResolvedValue({ count: 1 });
    notify.mockReset().mockResolvedValue(undefined);
  });

  function callbackBody(extra: Record<string, unknown> = {}) {
    const data = JSON.stringify({
      app_id: 2553,
      app_trans_id: attempt.appTransId,
      app_time: 1760400000000,
      app_user: 'u1',
      amount: 285000,
      embed_data: '{"orderCode":"TUBU1"}',
      item: '[]',
      zp_trans_id: 251014000000123,
      server_time: 1760400060000,
      channel: 38,
      merchant_user_id: 'mu',
      user_fee_amount: 0,
      discount_amount: 0,
    });
    return { data, mac: createHmac('sha256', KEY2).update(data).digest('hex'), type: 1, ...extra };
  }

  async function post(body: unknown) {
    const res = await fetch(`${await app.getUrl()}/webhooks/zalopay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }

  it('body đúng mẫu ZaloPay {data, mac, type:1} → 200 return_code 1, đơn lật PAID/CONFIRMED', async () => {
    const res = await post(callbackBody());
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ return_code: 1, return_message: 'success' });
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ paymentStatus: 'PAID', status: 'CONFIRMED' }) }),
    );
    expect(notify).toHaveBeenCalledWith('u1', 'ORDER_CONFIRMED', { order_code: 'TUBU1', payment_note: ' Tubu Tree đã nhận đủ thanh toán.' });
  });

  it('ZaloPay thêm trường mới vào body → vẫn nhận (không 400 vì trường lạ)', async () => {
    const res = await post(callbackBody({ version: 2 }));
    expect(res.status).toBe(200);
    expect(res.json.return_code).toBe(1);
  });

  it('MAC sai → return_code -1, không đụng đơn', async () => {
    const res = await post({ ...callbackBody(), mac: 'x'.repeat(64) });
    expect(res.status).toBe(200);
    expect(res.json.return_code).toBe(-1);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('thiếu data/mac → 400, không đụng đơn', async () => {
    const res = await post({ type: 1 });
    expect(res.status).toBe(400);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('callback agreement (type 2) → ghi nhận, không xử lý như thanh toán đơn', async () => {
    const res = await post(callbackBody({ type: 2 }));
    expect(res.status).toBe(200);
    expect(res.json.return_code).toBe(1);
    expect(updateMany).not.toHaveBeenCalled();
  });
});

describe('POST /webhooks/zalo-checkout/notify và cấu hình Mini App', () => {
  const handleNotify = jest.fn().mockResolvedValue({ returnCode: 1, returnMessage: 'success' });
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PaymentController],
      providers: [
        { provide: ZalopayService, useValue: {} },
        { provide: BankTransferService, useValue: {} },
        { provide: ZaloCodService, useValue: { handleNotify } },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(createValidationPipe());
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
  });

  it('notify là @Public, trả 200 và chuyển nguyên thân (kể cả trường lạ) cho handleNotify', async () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, PaymentController.prototype.checkoutNotify)).toBe(true);
    const body = { data: { appId: '1', orderId: 'ZMP-1', method: 'COD', extra: 'x' }, mac: 'm', version: 2 };
    const res = await fetch(`${await app.getUrl()}/webhooks/zalo-checkout/notify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ returnCode: 1, returnMessage: 'success' });
    expect(handleNotify).toHaveBeenCalledWith(body);
  });

  it.each([
    [{ configured: true }, { enabled: true, methods: ['COD'] }],
    [{ configured: false }, { enabled: false, methods: [] }],
    [undefined, { enabled: false, methods: [] }],
  ])('config với máy chủ %j', (checkout, expected) => {
    const controller = new PaymentController({} as never, {} as never, checkout as never);
    expect(controller.checkoutConfig()).toEqual(expected);
  });
});

describe('GET /payments/bank-qr/:code (khách đăng nhập)', () => {
  it("thẻ Zalo xét theo tài khoản: getBankQr nhận friendScope 'account', không ghi đè trần COD", async () => {
    const qr = { orderCode: 'TB8495', zaloFriendCard: false };
    const getBankQr = jest.fn().mockResolvedValue(qr);
    const controller = new PaymentController({} as never, { getBankQr } as never);
    await expect(controller.bankQr('u1', 'TB8495')).resolves.toBe(qr);
    expect(getBankQr).toHaveBeenCalledWith('TB8495', 'u1', { friendScope: 'account' });
  });
});

/**
 * Callback Checkout SDK đi qua HTTP + ValidationPipe toàn cục: Zalo có thể thêm trường vào `data` hay vỏ ngoài, không được 400;
 * sai chữ ký → 401 và không ghi gì; gửi lại cùng callback vẫn nhận returnCode 1 mà không áp tiền lần hai.
 */
describe('POST /webhooks/zalo-checkout qua ValidationPipe toàn cục', () => {
  const KEY = 'checkout-private-key';
  const APP = '1234567890';
  const T = 'zc_TUBU1_aaaaaa';
  let app: INestApplication;
  const attempt: Record<string, unknown> = { id: 'a1', orderId: 'o1', appTransId: T, amount: 250000, gatewayOrderId: null, gatewayTransId: null, gatewayMethod: null, succeededAt: null, failedAt: null };
  const applyGatewayPayment = jest.fn();
  const flagNeedsReview = jest.fn();
  const attemptUpdateMany = jest.fn();

  beforeAll(async () => {
    const prisma = {
      paymentAttempt: { findUnique: jest.fn(async () => ({ ...attempt })), updateMany: attemptUpdateMany },
      order: { findUnique: jest.fn().mockResolvedValue({ paymentStatus: 'UNPAID' }) },
    };
    const config = { get: (k: string) => ({ ZALO_CHECKOUT_PRIVATE_KEY: KEY, ZALO_MINIAPP_ID: APP, NODE_ENV: 'production' })[k] ?? '' };
    const moduleRef = await Test.createTestingModule({
      controllers: [PaymentController],
      providers: [
        ZaloCheckoutService,
        { provide: ZalopayService, useValue: { applyGatewayPayment, flagNeedsReview, recordOverpayment: jest.fn() } },
        { provide: PrismaService, useValue: prisma },
        { provide: ConfigService, useValue: config },
        { provide: BankTransferService, useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(createValidationPipe());
    await app.listen(0, '127.0.0.1');
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    applyGatewayPayment.mockReset().mockResolvedValue(undefined);
    flagNeedsReview.mockReset().mockResolvedValue(undefined);
    attemptUpdateMany.mockReset().mockResolvedValue({ count: 1 });
    attempt.succeededAt = null;
  });

  const hmac = (s: string) => createHmac('sha256', KEY).update(s).digest('hex');
  function signed(over: Record<string, unknown> = {}) {
    const data: Record<string, unknown> = {
      appId: APP, orderId: 'ZMP-1', transId: 'T-1', method: 'ZALOPAY', amount: 250000, description: 'Tubu Tree - Thanh toán đơn TUBU1',
      resultCode: 1, message: 'ok', extradata: encodeURIComponent(JSON.stringify({ orderCode: 'TUBU1', t: T })), ...over,
    };
    const simple = ['appId', 'amount', 'description', 'orderId', 'message', 'resultCode', 'transId'].map((k) => `${k}=${data[k]}`).join('&');
    const overall = Object.keys(data).sort().map((k) => `${k}=${data[k]}`).join('&');
    return { data, mac: hmac(simple), overallMac: hmac(overall) };
  }
  async function post(body: unknown) {
    const res = await fetch(`${await app.getUrl()}/webhooks/zalo-checkout`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  }

  it('callback ZALOPAY đúng chữ ký (kèm trường lạ ở vỏ ngoài và trong data) → 200 returnCode 1, áp tiền một lần', async () => {
    const res = await post({ ...signed({ extraField: 'x' }), version: 2 });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ returnCode: 1, returnMessage: 'success' });
    expect(applyGatewayPayment).toHaveBeenCalledWith(T, 250000, 'callback');
  });

  it('gửi lại callback của lần thử đã thành công → vẫn 200 returnCode 1, không báo lệch (cùng mã đơn Zalo)', async () => {
    attempt.succeededAt = new Date();
    attempt.gatewayOrderId = 'ZMP-1';
    const res = await post(signed());
    expect(res.status).toBe(200);
    expect(res.json.returnCode).toBe(1);
    expect(flagNeedsReview).not.toHaveBeenCalled();
    attempt.gatewayOrderId = null;
  });

  it('chữ ký sai (mac hoặc overallMac) → 401, không áp tiền, không ghi', async () => {
    const good = signed();
    expect((await post({ ...good, mac: 'f'.repeat(64) })).status).toBe(401);
    expect((await post({ ...good, overallMac: 'f'.repeat(64) })).status).toBe(401);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(attemptUpdateMany).not.toHaveBeenCalled();
  });

  it('sửa số tiền sau khi ký → 401', async () => {
    const body = signed();
    expect((await post({ ...body, data: { ...body.data, amount: 1000 } })).status).toBe(401);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('thiếu data/mac/overallMac → 400', async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ data: {}, mac: 'x' })).status).toBe(400);
  });

  it('Sandbox test order ở production (ZALOPAY_SANDBOX) → không PAID, đánh dấu cần xem', async () => {
    const res = await post(signed({ method: 'ZALOPAY_SANDBOX' }));
    expect(res.status).toBe(200);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).toHaveBeenCalled();
  });

  it('COD và chuyển khoản (BANK) → không tự PAID', async () => {
    await post(signed({ method: 'COD' }));
    await post(signed({ method: 'BANK' }));
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).toHaveBeenCalledTimes(2);
  });
});
