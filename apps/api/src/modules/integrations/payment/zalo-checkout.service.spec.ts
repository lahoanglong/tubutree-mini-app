import { createHmac } from 'node:crypto';
import axios from 'axios';

jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn() } }));
const axiosGet = (axios as unknown as { get: jest.Mock }).get;
import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ZaloCheckoutService } from './zalo-checkout.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { ZalopayService } from './zalopay.service';

const KEY = 'test-private-key';
const APP = '1234567890';
const sign = (s: string) => createHmac('sha256', KEY).update(s).digest('hex');

interface Attempt {
  id: string;
  orderId: string;
  appTransId: string;
  amount: number;
  gatewayOrderId: string | null;
  gatewayTransId: string | null;
  gatewayMethod: string | null;
  succeededAt: Date | null;
  failedAt: Date | null;
  failMessage: string | null;
  resolvedAt: Date | null;
  provider: string;
  createdAt: Date;
}

const ORDER = { id: 'o1', code: 'TUBU1', userId: 'u1', paymentStatus: 'UNPAID', paymentMethod: 'ZALOPAY', status: 'PENDING_PAYMENT', total: 250000 };

function setup(opts: { configured?: boolean; production?: boolean; attempt?: Partial<Attempt> | null } = {}) {
  const attempts: Attempt[] = [];
  if (opts.attempt !== null) {
    attempts.push({
      id: 'a1', orderId: 'o1', appTransId: 'zc_TUBU1_aaaaaa', amount: 250000, gatewayOrderId: null, gatewayTransId: null, gatewayMethod: null,
      succeededAt: null, failedAt: null, failMessage: null, resolvedAt: null, provider: 'ZALO_CHECKOUT', createdAt: new Date(Date.now() - 3_600_000), ...opts.attempt,
    });
  }
  const prisma = {
    order: {
      findUnique: jest.fn(async ({ where }: { where: { code?: string; id?: string } }) => (where.code === 'TUBU1' || where.id === 'o1' ? { ...ORDER } : null)),
      update: jest.fn().mockResolvedValue({}),
    },
    paymentAttempt: {
      findUnique: jest.fn(async ({ where }: { where: { id?: string; appTransId?: string; gatewayOrderId?: string } }) =>
        attempts.find((a) => (where.id ? a.id === where.id : where.appTransId ? a.appTransId === where.appTransId : a.gatewayOrderId === where.gatewayOrderId)) ?? null),
      findFirst: jest.fn(async () => attempts.find((a) => a.provider === 'ZALO_CHECKOUT' && a.gatewayOrderId === null && a.succeededAt === null) ?? null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Attempt> }) => {
        const hit = attempts.filter(
          (a) =>
            (where.id === undefined || a.id === where.id) &&
            (where.appTransId === undefined || a.appTransId === where.appTransId) &&
            (where.gatewayOrderId !== null || a.gatewayOrderId === null) &&
            (typeof where.gatewayOrderId !== 'string' || a.gatewayOrderId === where.gatewayOrderId) &&
            (where.gatewayTransId !== null || a.gatewayTransId === null) &&
            (where.gatewayMethod !== null || a.gatewayMethod === null) &&
            (where.succeededAt === null ? a.succeededAt === null : where.succeededAt === undefined || a.succeededAt !== null) &&
            (where.failedAt !== null || a.failedAt === null),
        );
        hit.forEach((a) => Object.assign(a, data));
        return { count: hit.length };
      }),
    },
  };
  const applyGatewayPayment = jest.fn(async (appTransId: string) => {
    const a = attempts.find((x) => x.appTransId === appTransId);
    if (a && !a.succeededAt) a.succeededAt = new Date();
  });
  const flagNeedsReview = jest.fn().mockResolvedValue(undefined);
  const recordOverpayment = jest.fn().mockResolvedValue(undefined);
  const cfg: Record<string, string> = opts.configured === false ? {} : { ZALO_CHECKOUT_PRIVATE_KEY: KEY, ZALO_MINIAPP_ID: APP };
  cfg.NODE_ENV = opts.production ? 'production' : 'test';
  const config = { get: (k: string) => cfg[k] ?? '' };
  const svc = new ZaloCheckoutService(
    prisma as unknown as PrismaService,
    { applyGatewayPayment, flagNeedsReview, recordOverpayment } as unknown as ZalopayService,
    config as unknown as ConfigService<never, true>,
  );
  return { svc, prisma, attempts, applyGatewayPayment, flagNeedsReview, recordOverpayment };
}

function callbackBody(over: Record<string, unknown> = {}, tamper?: { mac?: string; overallMac?: string }) {
  const data: Record<string, unknown> = {
    appId: APP, orderId: 'ZMP-1', transId: 'T-1', method: 'ZALOPAY', transTime: 1710832784000, merchantTransId: 'MT1', amount: 250000,
    description: 'Tubu Tree - Thanh toán đơn TUBU1', resultCode: 1, message: 'Payment successful',
    extradata: encodeURIComponent(JSON.stringify({ orderCode: 'TUBU1', t: 'zc_TUBU1_aaaaaa' })), ...over,
  };
  const simple = ['appId', 'amount', 'description', 'orderId', 'message', 'resultCode', 'transId'].map((k) => `${k}=${data[k]}`).join('&');
  const overall = Object.keys(data).sort().map((k) => `${k}=${data[k]}`).join('&');
  return { data, mac: tamper?.mac ?? sign(simple), overallMac: tamper?.overallMac ?? sign(overall) };
}

describe('ZaloCheckoutService.createSession', () => {
  it('máy chủ chọn số tiền từ đơn và ký đúng công thức createOrder', async () => {
    const { svc, prisma } = setup();
    const s = await svc.createSession('u1', 'TUBU1');
    expect(s.amount).toBe(250000);
    expect(s.mac).toBe(sign(`amount=250000&desc=${s.desc}&extradata=${s.extradata}&item=${JSON.stringify(s.item)}`));
    expect(prisma.paymentAttempt.create).toHaveBeenCalledWith({ data: expect.objectContaining({ orderId: 'o1', provider: 'ZALO_CHECKOUT', amount: 250000 }) });
    expect(JSON.parse(s.extradata).orderCode).toBe('TUBU1');
  });

  it('đơn của người khác → 404; đơn không chọn Zalo → 400; chưa cấu hình → 503', async () => {
    await expect(setup().svc.createSession('u2', 'TUBU1')).rejects.toBeInstanceOf(NotFoundException);
    const { svc, prisma } = setup();
    (prisma.order.findUnique as jest.Mock).mockResolvedValueOnce({ ...ORDER, paymentMethod: 'COD' });
    await expect(svc.createSession('u1', 'TUBU1')).rejects.toBeInstanceOf(BadRequestException);
    await expect(setup({ configured: false }).svc.createSession('u1', 'TUBU1')).rejects.toMatchObject({ status: 503 });
  });
});

describe('ZaloCheckoutService.handleCallback', () => {
  it('chữ ký đúng + resultCode 1: lật PAID qua đường chung và trả returnCode 1', async () => {
    const { svc, applyGatewayPayment, attempts } = setup();
    expect(await svc.handleCallback(callbackBody())).toEqual({ returnCode: 1, returnMessage: 'success' });
    expect(applyGatewayPayment).toHaveBeenCalledWith('zc_TUBU1_aaaaaa', 250000, 'callback');
    expect(attempts[0]!).toMatchObject({ gatewayOrderId: 'ZMP-1', gatewayTransId: 'T-1', gatewayMethod: 'ZALOPAY' });
    expect(attempts[0]!.succeededAt).not.toBeNull();
    expect(attempts[0]!.failedAt).toBeNull();
  });

  it('chữ ký đúng + resultCode -1: ghi THẤT BẠI, không lật PAID, đơn vẫn chờ thanh toán', async () => {
    const { svc, applyGatewayPayment, attempts, prisma } = setup();
    expect((await svc.handleCallback(callbackBody({ resultCode: -1, message: 'Giao dịch thất bại' }))).returnCode).toBe(1);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(attempts[0]!.failedAt).not.toBeNull();
    expect(attempts[0]!.resolvedAt).toBeNull();
    expect(attempts[0]!.failMessage).toBe('Giao dịch thất bại');
    expect(attempts[0]!.succeededAt).toBeNull();
    expect(prisma.order.update).not.toHaveBeenCalled();
  });

  it('thất bại đến sau thành công không hạ lần thử đã thành công', async () => {
    const { svc, attempts } = setup({ attempt: { succeededAt: new Date(), gatewayOrderId: 'ZMP-OLD' } });
    await svc.handleCallback(callbackBody({ resultCode: -1 }));
    expect(attempts[0]!.failedAt).toBeNull();
    expect(attempts[0]!.succeededAt).not.toBeNull();
  });

  it('mac sai → 401, không ghi gì', async () => {
    const { svc, applyGatewayPayment, prisma } = setup();
    await expect(svc.handleCallback(callbackBody({}, { mac: 'x'.repeat(64) }))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(svc.handleCallback(callbackBody({}, { overallMac: 'x'.repeat(64) }))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(prisma.paymentAttempt.updateMany).not.toHaveBeenCalled();
  });

  it('sửa số tiền sau khi ký → 401 (overallMac phủ mọi trường)', async () => {
    const { svc, applyGatewayPayment } = setup();
    const body = callbackBody();
    (body.data as Record<string, unknown>).amount = 1000;
    await expect(svc.handleCallback(body)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('thiếu trường → 400; chưa cấu hình → không ghi', async () => {
    await expect(setup().svc.handleCallback({ data: {} })).rejects.toBeInstanceOf(BadRequestException);
    const { svc, applyGatewayPayment } = setup({ configured: false });
    expect((await svc.handleCallback(callbackBody())).returnCode).toBe(-1);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('callback thành công trùng của lần đã ghi → vẫn trả returnCode 1 (Zalo chỉ định nghĩa 1), không áp lại, không tạo khoản hoàn', async () => {
    const { svc, applyGatewayPayment, recordOverpayment } = setup({ attempt: { succeededAt: new Date(), gatewayOrderId: 'ZMP-1', gatewayTransId: 'T-1', gatewayMethod: 'ZALOPAY' } });
    expect(await svc.handleCallback(callbackBody())).toEqual({ returnCode: 1, returnMessage: 'success' });
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(recordOverpayment).not.toHaveBeenCalled();
  });

  it('callback thất bại trùng → returnCode 1, không ghi lại', async () => {
    const { svc, prisma } = setup({ attempt: { failedAt: new Date(), gatewayOrderId: 'ZMP-1' } });
    expect((await svc.handleCallback(callbackBody({ resultCode: -1 }))).returnCode).toBe(1);
    expect(prisma.paymentAttempt.updateMany).not.toHaveBeenCalled();
  });

  it('appId đúng chữ ký nhưng không phải của Mini App này → 400, không ghi', async () => {
    const { svc, applyGatewayPayment } = setup();
    await expect(svc.handleCallback(callbackBody({ appId: '999' }))).rejects.toBeInstanceOf(BadRequestException);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('extradata không mang mã lần thử → nhận (không để Zalo gọi lại), không ghi', async () => {
    const { svc, applyGatewayPayment } = setup();
    expect((await svc.handleCallback(callbackBody({ extradata: 'khong-phai-json' }))).returnCode).toBe(1);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });
});

describe('Opus LOW: extradata không đọc được và mã đơn Zalo bị chiếm', () => {
  it('callback THÀNH CÔNG ký đúng nhưng extradata hỏng, mã đơn Zalo đã gắn ở lần thử chưa ghi tiền → đánh dấu cần xem, vẫn trả 1', async () => {
    const { svc, flagNeedsReview, applyGatewayPayment } = setup({ attempt: { gatewayOrderId: 'ZMP-1' } });
    expect((await svc.handleCallback(callbackBody({ extradata: 'khong-phai-json' }))).returnCode).toBe(1);
    expect(flagNeedsReview).toHaveBeenCalledTimes(1);
    expect(flagNeedsReview.mock.calls[0]![0]).toBe('o1');
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('extradata hỏng nhưng callback THẤT BẠI, hoặc mã chưa gắn ở đâu → không đánh dấu', async () => {
    const a = setup({ attempt: { gatewayOrderId: 'ZMP-1' } });
    await a.svc.handleCallback(callbackBody({ extradata: 'khong-phai-json', resultCode: -1 }));
    expect(a.flagNeedsReview).not.toHaveBeenCalled();
    const b = setup();
    await b.svc.handleCallback(callbackBody({ extradata: 'khong-phai-json' }));
    expect(b.flagNeedsReview).not.toHaveBeenCalled();
  });

  it('người khác bind trước mã đơn Zalo của mình: /sync không 404, extradata ký quyết định, mã nhả về lần thử thật, PAID, không cờ trùng mã', async () => {
    const { svc, attempts, applyGatewayPayment, flagNeedsReview } = setup();
    attempts.push({
      ...attempts[0]!, id: 'a2', orderId: 'o2', appTransId: 'zc_KHAC_cccccc', gatewayOrderId: 'ZMP-1', gatewayTransId: null, succeededAt: null,
    });
    attempts[0]!.gatewayOrderId = null;
    axiosGet.mockResolvedValueOnce(wire());
    expect(await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).toEqual({ status: 'PAID' });
    expect(attempts.find((a) => a.id === 'a2')!.gatewayOrderId).toBeNull();
    expect(attempts[0]!.gatewayOrderId).toBe('ZMP-1');
    expect(applyGatewayPayment).toHaveBeenCalledTimes(1);
    expect(flagNeedsReview).not.toHaveBeenCalled();
  });

  it('mã đơn Zalo đang giữ bởi lần thử ĐÃ ghi tiền thì không bị nhả', async () => {
    const { svc, attempts } = setup();
    attempts.push({ ...attempts[0]!, id: 'a2', orderId: 'o2', appTransId: 'zc_KHAC_cccccc', gatewayOrderId: 'ZMP-1', succeededAt: new Date() });
    attempts[0]!.gatewayOrderId = null;
    axiosGet.mockResolvedValueOnce(wire());
    await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1');
    expect(attempts.find((a) => a.id === 'a2')!.gatewayOrderId).toBe('ZMP-1');
  });
});

describe('ZaloCheckoutService.syncFromClient', () => {
  const status = (over: Record<string, unknown> = {}) => ({
    data: { returnCode: 1, transId: 'T-1', method: 'ZALOPAY', amount: 250000, extradata: encodeURIComponent(JSON.stringify({ orderCode: 'TUBU1', t: 'zc_TUBU1_aaaaaa' })), ...over },
  });

  it('Zalo báo thành công → PAID; hỏi get-status có mac đúng, không tin máy khách', async () => {
    const { svc, applyGatewayPayment } = setup();
    axiosGet.mockResolvedValueOnce(status());
    expect(await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).toEqual({ status: 'PAID' });
    expect(applyGatewayPayment).toHaveBeenCalledWith('zc_TUBU1_aaaaaa', 250000, 'query');
    expect(axiosGet.mock.calls.at(-1)![1].params).toEqual({ appId: APP, orderId: 'ZMP-1', mac: sign(`appId=${APP}&orderId=ZMP-1&privateKey=${KEY}`) });
  });

  it('Zalo báo thất bại → FAILED có lời nhắn, lần thử đóng, không PAID', async () => {
    const { svc, applyGatewayPayment, attempts } = setup();
    axiosGet.mockResolvedValueOnce(status({ returnCode: -1, returnMessage: 'Số dư không đủ' }));
    expect(await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).toEqual({ status: 'FAILED', message: 'Số dư không đủ' });
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(attempts[0]!.failedAt).not.toBeNull();
  });

  it('Zalo còn xử lý → PENDING, không ghi thất bại', async () => {
    const { svc, attempts } = setup();
    axiosGet.mockResolvedValueOnce(status({ returnCode: 0, isProcessing: true }));
    expect((await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).status).toBe('PENDING');
    expect(attempts[0]!.failedAt).toBeNull();
  });

  it('đã ghi từ trước → trả luôn, không hỏi Zalo lại (idempotent)', async () => {
    axiosGet.mockClear();
    const { svc } = setup({ attempt: { succeededAt: new Date(), gatewayOrderId: 'ZMP-1' } });
    expect(await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).toEqual({ status: 'PAID' });
    expect(axiosGet).not.toHaveBeenCalled();
  });

  it('mã đơn Zalo thuộc đơn khác hoặc người khác → 404', async () => {
    const { svc, applyGatewayPayment } = setup();
    axiosGet.mockResolvedValueOnce(status({ extradata: encodeURIComponent(JSON.stringify({ t: 'zc_OTHER_bbbbbb' })) }));
    await expect(svc.syncFromClient('u1', 'TUBU1', 'ZMP-X')).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup().svc.syncFromClient('u2', 'TUBU1', 'ZMP-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('Zalo không trả lời → 502 với câu cho khách, không đổi trạng thái', async () => {
    const { svc, attempts } = setup();
    axiosGet.mockRejectedValueOnce(new Error('timeout'));
    await expect(svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).rejects.toMatchObject({ status: 502 });
    expect(attempts[0]!.failedAt).toBeNull();
  });
});

const extra = (t = 'zc_TUBU1_aaaaaa') => encodeURIComponent(JSON.stringify({ orderCode: 'TUBU1', t }));
const wire = (over: Record<string, unknown> = {}) => ({ data: { returnCode: 1, transId: 'T-1', method: 'ZALOPAY', amount: 250000, extradata: extra(), ...over } });

describe('cách trả không thu tiền KHÔNG được đánh PAID (HIGH 1)', () => {
  it.each(['COD', 'COD_SANDBOX', 'cod', 'MYSTERY'])('callback thành công bằng "%s": không applyGatewayPayment, ghi cách trả, đánh dấu cần xem, vẫn trả returnCode 1', async (method) => {
    const { svc, applyGatewayPayment, flagNeedsReview, attempts } = setup();
    expect((await svc.handleCallback(callbackBody({ method }))).returnCode).toBe(1);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).toHaveBeenCalledTimes(1);
    expect(flagNeedsReview.mock.calls[0]![1]).toContain(method);
    expect(attempts[0]!.succeededAt).toBeNull();
    expect(attempts[0]!.gatewayMethod).toBe(method);
    expect(attempts[0]!.failedAt).not.toBeNull();
  });

  it('thiếu cách trả (callback và lần thử chưa biết) → không PAID', async () => {
    const { svc, applyGatewayPayment, flagNeedsReview } = setup();
    await svc.handleCallback(callbackBody({ method: undefined }));
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).toHaveBeenCalled();
  });

  it('ZALOPAY_SANDBOX ở production → không PAID (bản Testing của Zalo trỏ vào API thật)', async () => {
    const { svc, applyGatewayPayment, flagNeedsReview } = setup({ production: true });
    await svc.handleCallback(callbackBody({ method: 'ZALOPAY_SANDBOX' }));
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).toHaveBeenCalled();
  });

  it('ZALOPAY_SANDBOX ngoài production (dev/test) → PAID để thử được', async () => {
    const { svc, applyGatewayPayment } = setup({ production: false });
    await svc.handleCallback(callbackBody({ method: 'ZALOPAY_SANDBOX' }));
    expect(applyGatewayPayment).toHaveBeenCalledTimes(1);
  });

  it.each(['ZALOPAY', 'MOMO', 'VNPAY'])('%s thật → PAID', async (method) => {
    const { svc, applyGatewayPayment } = setup({ production: true });
    await svc.handleCallback(callbackBody({ method }));
    expect(applyGatewayPayment).toHaveBeenCalledTimes(1);
  });

  it.each(['BANK', 'bank'])('%s: chưa chốt là tiền đã về → KHÔNG PAID ở cả callback lẫn get-status, đánh dấu cần xem, khách thấy "đang xử lý"', async (method) => {
    const { svc, applyGatewayPayment, flagNeedsReview, attempts } = setup({ production: true });
    expect((await svc.handleCallback(callbackBody({ method }))).returnCode).toBe(1);
    expect(flagNeedsReview).toHaveBeenCalledTimes(1);
    axiosGet.mockResolvedValueOnce(wire({ method }));
    expect(await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).toEqual({ status: 'PENDING', held: true });
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(attempts[0]!.failedAt).toBeNull();
    expect(attempts[0]!.gatewayMethod).toBe(method);
  });

  it('đồng bộ từ Mini App: COD → FAILED kèm câu cho khách, không PAID; đối soát (cron) cùng quy tắc', async () => {
    const { svc, applyGatewayPayment } = setup();
    axiosGet.mockResolvedValueOnce(wire({ method: 'COD' }));
    const r = await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1');
    expect(r.status).toBe('FAILED');
    expect(r.message).toMatch(/chưa thu tiền/);
    axiosGet.mockResolvedValueOnce(wire({ method: 'COD_SANDBOX' }));
    expect(await svc.reconcileAttempt('zc_TUBU1_aaaaaa', 'ZMP-1')).toBe('FAILED');
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });
});

describe('thành công luôn tới applyGatewayPayment, không bị thất bại trước đó nuốt (HIGH 2)', () => {
  it('callback thất bại rồi callback thành công cùng orderId → PAID', async () => {
    const { svc, applyGatewayPayment, attempts } = setup();
    await svc.handleCallback(callbackBody({ resultCode: -1, message: 'tạm lỗi' }));
    expect(attempts[0]!.failedAt).not.toBeNull();
    await svc.handleCallback(callbackBody());
    expect(applyGatewayPayment).toHaveBeenCalledTimes(1);
    expect(attempts[0]!.succeededAt).not.toBeNull();
  });

  it('đồng bộ ghi thất bại rồi Zalo báo thành công cho cùng lệnh → hỏi lại và PAID (không trả FAILED đã lưu)', async () => {
    const { svc, attempts } = setup();
    axiosGet.mockResolvedValueOnce(wire({ returnCode: -1, returnMessage: 'đang hoàn' }));
    expect((await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).status).toBe('FAILED');
    expect(attempts[0]!.failedAt).not.toBeNull();
    axiosGet.mockClear();
    axiosGet.mockResolvedValueOnce(wire());
    expect(await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).toEqual({ status: 'PAID' });
    expect(axiosGet).toHaveBeenCalledTimes(1);
    expect(attempts[0]!.succeededAt).not.toBeNull();
  });

  it('thất bại KHÔNG đặt resolvedAt (cron/settleOpenAttempts còn tra được thành công muộn)', async () => {
    const { svc, attempts } = setup();
    await svc.handleCallback(callbackBody({ resultCode: -1 }));
    expect(attempts[0]!.resolvedAt).toBeNull();
  });
});

describe('phiên ký dùng lại: lần trả thứ hai thành hoàn tiền dư (MED)', () => {
  const paid = { succeededAt: new Date(), gatewayOrderId: 'ZMP-1', gatewayTransId: 'T-1', gatewayMethod: 'ZALOPAY' };

  it('cùng lệnh, mã đơn/giao dịch Zalo KHÁC, đúng số tiền → recordOverpayment (không bị coi là gửi lại)', async () => {
    const { svc, applyGatewayPayment, recordOverpayment } = setup({ attempt: paid });
    expect((await svc.handleCallback(callbackBody({ orderId: 'ZMP-2', transId: 'T-2' }))).returnCode).toBe(1);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(recordOverpayment).toHaveBeenCalledWith('o1', 250000, 'zc_TUBU1_aaaaaa:ZMP-2');
  });

  it('lần trả thứ hai lệch số tiền → đánh dấu cần xem, không tạo khoản hoàn', async () => {
    const { svc, recordOverpayment, flagNeedsReview } = setup({ attempt: paid });
    await svc.handleCallback(callbackBody({ orderId: 'ZMP-2', transId: 'T-2', amount: 100000 }));
    expect(recordOverpayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).toHaveBeenCalled();
  });

  it('cùng giao dịch báo lại → không hoàn', async () => {
    const { svc, recordOverpayment } = setup({ attempt: paid });
    await svc.handleCallback(callbackBody());
    expect(recordOverpayment).not.toHaveBeenCalled();
  });

  it('HIGH (Opus 08/12): máy khách đổi dạng mã đơn Zalo ở /sync (Zalo vẫn trả đúng giao dịch cũ) → KHÔNG tạo khoản hoàn, chỉ đánh dấu cần xem', async () => {
    const { svc, recordOverpayment, flagNeedsReview } = setup({ attempt: paid });
    axiosGet.mockResolvedValue({ data: { returnCode: 1, transId: 'T-1', method: 'ZALOPAY', amount: 250000, extradata: encodeURIComponent(JSON.stringify({ orderCode: 'TUBU1', t: 'zc_TUBU1_aaaaaa' })) } });
    for (const variant of ['0ZMP-1', '+ZMP-1', 'zmp-1', ' ZMP-1']) await svc.syncFromClient('u1', 'TUBU1', variant);
    expect(recordOverpayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).toHaveBeenCalled();
    axiosGet.mockReset();
  });

  it('HIGH (Opus 08/12 lượt 2): /sync trước bằng dạng mã X\' ghi PAID, callback ký mang mã X tới sau → cùng giao dịch (cùng transId), KHÔNG hoàn', async () => {
    const { svc, recordOverpayment } = setup();
    axiosGet.mockResolvedValue({ data: { returnCode: 1, transId: 'T-1', method: 'ZALOPAY', amount: 250000, extradata: encodeURIComponent(JSON.stringify({ orderCode: 'TUBU1', t: 'zc_TUBU1_aaaaaa' })) } });
    await svc.syncFromClient('u1', 'TUBU1', '0ZMP-1');
    axiosGet.mockReset();
    await svc.handleCallback(callbackBody({ orderId: 'ZMP-1', transId: 'T-1' }));
    expect(recordOverpayment).not.toHaveBeenCalled();
  });

  it('MED (Opus lượt 3): /sync ghi PAID trước với transId T_q (get-status), callback ký tới sau với transId T_cb KHÁC định dạng → KHÔNG hoàn; transId chỉ lưu từ callback', async () => {
    const { svc, recordOverpayment, attempts } = setup();
    axiosGet.mockResolvedValue({ data: { returnCode: 1, transId: 'T-QUERY', method: 'ZALOPAY', amount: 250000, extradata: encodeURIComponent(JSON.stringify({ orderCode: 'TUBU1', t: 'zc_TUBU1_aaaaaa' })) } });
    await svc.syncFromClient('u1', 'TUBU1', '0ZMP-1');
    axiosGet.mockReset();
    expect(attempts[0]!.gatewayTransId).toBeNull();
    await svc.handleCallback(callbackBody({ orderId: 'ZMP-1', transId: 'T-CALLBACK' }));
    expect(recordOverpayment).not.toHaveBeenCalled();
  });

  it('lần trả đầu chưa lưu được transId: callback mang mã đơn khác chỉ đánh dấu cần xem, không hoàn (không chứng minh được là giao dịch khác)', async () => {
    const { svc, recordOverpayment, flagNeedsReview } = setup({ attempt: { succeededAt: new Date(), gatewayOrderId: 'ZMP-1', gatewayTransId: null, gatewayMethod: 'ZALOPAY' } });
    await svc.handleCallback(callbackBody({ orderId: 'ZMP-2', transId: 'T-2' }));
    expect(recordOverpayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).toHaveBeenCalled();
  });

  it('lần trả thứ nhất đã bind mã đơn A (thất bại), thành công ở mã đơn B → PAID và khoá B; B báo lại không thành hoàn', async () => {
    const { svc, applyGatewayPayment, recordOverpayment, attempts } = setup({ attempt: { gatewayOrderId: 'ZMP-A', failedAt: new Date() } });
    await svc.handleCallback(callbackBody({ orderId: 'ZMP-B', transId: 'T-B' }));
    expect(applyGatewayPayment).toHaveBeenCalledTimes(1);
    expect(attempts[0]!).toMatchObject({ gatewayOrderId: 'ZMP-B', gatewayTransId: 'T-B' });
    await svc.handleCallback(callbackBody({ orderId: 'ZMP-B', transId: 'T-B' }));
    expect(recordOverpayment).not.toHaveBeenCalled();
  });
});

describe('bind mã đơn Zalo sớm và đối soát (MED)', () => {
  it('bindFromClient gắn mã lên lần thử mở của đúng chủ đơn, không đổi trạng thái tiền', async () => {
    const { svc, attempts, applyGatewayPayment } = setup();
    expect(await svc.bindFromClient('u1', 'TUBU1', 'ZMP-9')).toEqual({ bound: true });
    expect(attempts[0]!.gatewayOrderId).toBe('ZMP-9');
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(attempts[0]!.succeededAt).toBeNull();
  });

  it('người khác → 404; không còn lần thử mở → bound=false; chưa cấu hình → 503', async () => {
    await expect(setup().svc.bindFromClient('u2', 'TUBU1', 'ZMP-9')).rejects.toBeInstanceOf(NotFoundException);
    expect(await setup({ attempt: { gatewayOrderId: 'ZMP-1' } }).svc.bindFromClient('u1', 'TUBU1', 'ZMP-9')).toEqual({ bound: false });
    await expect(setup({ configured: false }).svc.bindFromClient('u1', 'TUBU1', 'ZMP-9')).rejects.toMatchObject({ status: 503 });
  });

  it('mã đơn Zalo của GIAO DỊCH KHÁC gắn vào lần thử của mình: đối soát thấy extradata không khớp → không PAID', async () => {
    const { svc, applyGatewayPayment } = setup();
    axiosGet.mockResolvedValueOnce(wire({ extradata: extra('zc_NGUOIKHAC_bbbbbb') }));
    expect(await svc.reconcileAttempt('zc_TUBU1_aaaaaa', 'ZMP-CUA-NGUOI-KHAC')).toBe('PENDING');
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('đối soát: lần thử đã bind, Zalo báo thành công → PAID qua đường chung (nguồn query)', async () => {
    const { svc, applyGatewayPayment } = setup({ attempt: { gatewayOrderId: 'ZMP-1' } });
    axiosGet.mockResolvedValueOnce(wire());
    expect(await svc.reconcileAttempt('zc_TUBU1_aaaaaa', 'ZMP-1')).toBe('PAID');
    expect(applyGatewayPayment).toHaveBeenCalledWith('zc_TUBU1_aaaaaa', 250000, 'query');
  });
});

describe('get-status: bóc lớp data, error khác 0 là lỗi (MED)', () => {
  it('phản hồi bọc { error: 0, data: {...} } vẫn đọc ra kết quả', async () => {
    const { svc, applyGatewayPayment } = setup();
    axiosGet.mockResolvedValueOnce({ data: { error: 0, msg: 'ok', data: { returnCode: 1, transId: 'T-1', method: 'ZALOPAY', amount: '250000', extradata: extra() } } });
    expect(await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).toEqual({ status: 'PAID' });
    expect(applyGatewayPayment).toHaveBeenCalledWith('zc_TUBU1_aaaaaa', 250000, 'query');
  });

  it('error khác 0 → lỗi truy vấn (502), không coi là "không có giao dịch" hay thất bại', async () => {
    const { svc, attempts } = setup();
    axiosGet.mockResolvedValueOnce({ data: { error: -201, msg: 'sai mac' } });
    await expect(svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).rejects.toMatchObject({ status: 502 });
    expect(attempts[0]!.failedAt).toBeNull();
  });
});

describe('một lần trả không bao giờ thành hai (R3 HIGH 1)', () => {
  it.each([
    ['không có transId', undefined],
    ['transId null', null],
    ['transId rỗng', ''],
    ['transId chữ "null"', 'null'],
  ])('get-status %s rồi callback có transId cùng orderId → KHÔNG hoàn dư', async (_n, transId) => {
    const { svc, recordOverpayment, flagNeedsReview, attempts } = setup();
    axiosGet.mockResolvedValueOnce(wire({ transId }));
    expect(await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).toEqual({ status: 'PAID' });
    expect(attempts[0]!.gatewayTransId).toBeNull();
    await svc.handleCallback(callbackBody({ transId: 'REAL-9' }));
    expect(recordOverpayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).not.toHaveBeenCalled();
  });

  it('cùng orderId nhưng transId khác → vẫn là một lần trả', async () => {
    const { svc, recordOverpayment } = setup({ attempt: { succeededAt: new Date(), gatewayOrderId: 'ZMP-1', gatewayTransId: 'OLD' } });
    await svc.handleCallback(callbackBody({ transId: 'NEW' }));
    expect(recordOverpayment).not.toHaveBeenCalled();
  });

  it('mã đơn Zalo đã bị lần thử khác giữ (khoá mã lỗi) → không hoàn dư, kể cả khi callback gửi lại', async () => {
    const { svc, prisma, recordOverpayment } = setup({ attempt: { gatewayOrderId: 'ZMP-A' } });
    const real = prisma.paymentAttempt.updateMany.getMockImplementation()!;
    prisma.paymentAttempt.updateMany.mockImplementation(async (arg) => {
      if (arg.data.gatewayOrderId === 'ZMP-1') throw new Error('P2002');
      return real(arg);
    });
    await svc.handleCallback(callbackBody());
    await svc.handleCallback(callbackBody());
    expect(recordOverpayment).not.toHaveBeenCalled();
  });
});

describe('thiếu cách trả ở get-status thì chờ callback (R3 MED)', () => {
  it('bind → sync không có method → callback ZALOPAY: PAID, không cờ, không ghi thất bại', async () => {
    const { svc, applyGatewayPayment, flagNeedsReview, attempts } = setup();
    await svc.bindFromClient('u1', 'TUBU1', 'ZMP-1');
    axiosGet.mockResolvedValueOnce(wire({ method: undefined }));
    expect(await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).toEqual({ status: 'PENDING', held: true });
    expect(attempts[0]!.failedAt).toBeNull();
    await svc.handleCallback(callbackBody());
    expect(applyGatewayPayment).toHaveBeenCalledTimes(1);
    expect(flagNeedsReview).not.toHaveBeenCalled();
    expect(attempts[0]!.gatewayMethod).toBe('ZALOPAY');
  });

  it('callback THẤT BẠI bằng ZALOPAY rồi get-status thành công thiếu method → PENDING, không ghi tiền', async () => {
    const { svc, attempts, applyGatewayPayment } = setup({ attempt: { gatewayOrderId: 'ZMP-1' } });
    await svc.handleCallback(callbackBody({ resultCode: -1 }));
    expect(attempts[0]!.gatewayMethod).toBe('ZALOPAY');
    axiosGet.mockResolvedValueOnce(wire({ method: undefined }));
    expect(await svc.reconcileAttempt('zc_TUBU1_aaaaaa', 'ZMP-1')).toBe('PENDING');
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('cách trả đã lưu của mã đơn Zalo KHÁC không được dùng cho mã đơn này', async () => {
    const { svc, applyGatewayPayment } = setup({ attempt: { gatewayOrderId: 'ZMP-A', gatewayMethod: 'ZALOPAY' } });
    axiosGet.mockResolvedValueOnce(wire({ method: undefined }));
    expect(await svc.reconcileAttempt('zc_TUBU1_aaaaaa', 'ZMP-B')).toBe('PENDING');
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });
});

describe('hình get-status lạ → PENDING, không cờ (R3 MED)', () => {
  it.each([
    ['rỗng', {}],
    ['chuỗi', 'oops'],
    ['tên trường khác', { resultCode: 1, extradata: extra() }],
    ['thành công nhưng thiếu số tiền', { returnCode: 1, method: 'ZALOPAY', extradata: extra() }],
    ['returnCode ở vỏ ngoài, trạng thái thật nằm trong data dưới tên khác', { returnCode: 1, data: { resultCode: -1, method: 'ZALOPAY', amount: 250000, extradata: extra() } }],
  ])('%s', async (_n, data) => {
    const { svc, applyGatewayPayment, flagNeedsReview, attempts } = setup();
    axiosGet.mockResolvedValueOnce({ data });
    expect((await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).status).toBe('PENDING');
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).not.toHaveBeenCalled();
    expect(attempts[0]!.failedAt).toBeNull();
  });
});

describe('phiên mới chỉ bị chặn khi Zalo nói rõ đang xử lý (R3 MED)', () => {
  const open = { id: 'a1', appTransId: 'zc_TUBU1_aaaaaa', gatewayOrderId: 'ZMP-1' };
  const run = async (res: Record<string, unknown>) => {
    const h = setup({ attempt: { gatewayOrderId: 'ZMP-1' } });
    h.prisma.paymentAttempt.findMany.mockResolvedValueOnce([open]);
    axiosGet.mockResolvedValueOnce({ data: { extradata: extra(), ...res } });
    return h.svc.createSession('u1', 'TUBU1');
  };

  it.each([
    ['bỏ dở: code 0 không có cách trả', { returnCode: 0 }],
    ['mã lạ', { returnCode: 99, method: 'ZALOPAY' }],
    ['không có mã', {}],
    ['extradata của giao dịch khác dù đang xử lý', { returnCode: 0, isProcessing: true, extradata: extra('zc_KHAC_bbbbbb') }],
  ])('%s → vẫn mở được phiên mới', async (_n, res) => {
    await expect(run(res)).resolves.toMatchObject({ amount: 250000 });
  });

  it.each([
    ['isProcessing', { returnCode: 0, isProcessing: true }],
    ['đã chọn cách trả, code 0', { returnCode: 0, method: 'ZALOPAY' }],
    ['chuyển khoản đang giữ chờ đối soát', { returnCode: 1, method: 'BANK', amount: 250000 }],
    ['Zalo báo thành công nhưng thiếu cách trả', { returnCode: 1, amount: 250000 }],
    ['thành công bằng cách trả lạ', { returnCode: 1, method: 'WALLET_X', amount: 250000 }],
  ])('%s → chặn', async (_n, res) => {
    await expect(run(res)).rejects.toThrow(/đang được xử lý/);
  });
});

describe('R4', () => {
  it('Zalo báo COD (đã từ chối) thì khách vẫn mở được phiên mới để chọn cách khác', async () => {
    const h = setup({ attempt: { gatewayOrderId: 'ZMP-1' } });
    h.prisma.paymentAttempt.findMany.mockResolvedValueOnce([{ id: 'a1', appTransId: 'zc_TUBU1_aaaaaa', gatewayOrderId: 'ZMP-1' }]);
    axiosGet.mockResolvedValueOnce(wire({ method: 'COD' }));
    await expect(h.svc.createSession('u1', 'TUBU1')).resolves.toMatchObject({ amount: 250000 });
  });

  it('get-status cách trả lạ (WALLET_X) → PENDING, không ghi thất bại, không cờ', async () => {
    const { svc, applyGatewayPayment, flagNeedsReview, attempts } = setup();
    axiosGet.mockResolvedValueOnce(wire({ method: 'WALLET_X' }));
    expect(await svc.syncFromClient('u1', 'TUBU1', 'ZMP-1')).toEqual({ status: 'PENDING', held: true });
    expect(attempts[0]!.failedAt).toBeNull();
    expect(flagNeedsReview).not.toHaveBeenCalled();
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('khoá mã đơn đã trả bị lỗi (lần thử khác giữ mã) → đánh dấu cần xem, không im lặng', async () => {
    const { svc, prisma, flagNeedsReview, recordOverpayment } = setup({ attempt: { gatewayOrderId: 'ZMP-A' } });
    const real = prisma.paymentAttempt.updateMany.getMockImplementation()!;
    prisma.paymentAttempt.updateMany.mockImplementation(async (arg) => {
      if (arg.data.gatewayOrderId === 'ZMP-1') throw new Error('P2002');
      return real(arg);
    });
    await svc.handleCallback(callbackBody());
    expect(flagNeedsReview).toHaveBeenCalledTimes(1);
    expect(recordOverpayment).not.toHaveBeenCalled();
  });
});

describe('R5: tiền Zalo báo đã trả mà máy chủ không đọc đủ → cron báo người đối soát', () => {
  it.each([
    ['cách trả lạ', { method: 'WALLET_X' }],
    ['thiếu cách trả', { method: undefined }],
    ['thiếu số tiền', { amount: undefined }],
  ])('reconcileAttempt %s: đánh dấu 1 lần, không applyGatewayPayment', async (_n, over) => {
    const { svc, applyGatewayPayment, flagNeedsReview } = setup({ attempt: { gatewayOrderId: 'ZMP-1' } });
    axiosGet.mockResolvedValueOnce(wire(over));
    expect(await svc.reconcileAttempt('zc_TUBU1_aaaaaa', 'ZMP-1')).toBe('PENDING');
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).toHaveBeenCalledTimes(1);
    expect(flagNeedsReview.mock.calls[0]![1]).toContain('đối soát tay');
  });

  it('BANK thiếu số tiền: không rơi vào đường BANK đã báo, vẫn đánh dấu 1 lần', async () => {
    const { svc, applyGatewayPayment, flagNeedsReview } = setup({ attempt: { gatewayOrderId: 'ZMP-1' } });
    axiosGet.mockResolvedValueOnce(wire({ method: 'BANK', amount: undefined }));
    expect(await svc.reconcileAttempt('zc_TUBU1_aaaaaa', 'ZMP-1')).toBe('PENDING');
    expect(applyGatewayPayment).not.toHaveBeenCalled();
    expect(flagNeedsReview).toHaveBeenCalledTimes(1);
  });

  it('lệnh mới dưới 15 phút: chưa đánh dấu (callback còn đang tới)', async () => {
    const { svc, flagNeedsReview } = setup({ attempt: { gatewayOrderId: 'ZMP-1', createdAt: new Date(Date.now() - 5 * 60_000) } });
    axiosGet.mockResolvedValueOnce(wire({ method: 'WALLET_X' }));
    await svc.reconcileAttempt('zc_TUBU1_aaaaaa', 'ZMP-1');
    expect(flagNeedsReview).not.toHaveBeenCalled();
  });

  it('đồng bộ từ Mini App (callback còn đang tới) không đánh dấu; BANK không đánh dấu hai lần; extradata lệch không đánh dấu', async () => {
    const a = setup();
    axiosGet.mockResolvedValueOnce(wire({ method: 'WALLET_X' }));
    await a.svc.syncFromClient('u1', 'TUBU1', 'ZMP-1');
    expect(a.flagNeedsReview).not.toHaveBeenCalled();
    const b = setup({ attempt: { gatewayOrderId: 'ZMP-1' } });
    axiosGet.mockResolvedValueOnce(wire({ method: 'BANK' }));
    await b.svc.reconcileAttempt('zc_TUBU1_aaaaaa', 'ZMP-1');
    expect(b.flagNeedsReview).toHaveBeenCalledTimes(1);
    const c = setup({ attempt: { gatewayOrderId: 'ZMP-1' } });
    axiosGet.mockResolvedValueOnce(wire({ extradata: extra('zc_KHAC_bbbbbb') }));
    await c.svc.reconcileAttempt('zc_TUBU1_aaaaaa', 'ZMP-1');
    expect(c.flagNeedsReview).not.toHaveBeenCalled();
  });
});
