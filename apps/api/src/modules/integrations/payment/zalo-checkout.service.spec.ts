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
}

const ORDER = { id: 'o1', code: 'TUBU1', userId: 'u1', paymentStatus: 'UNPAID', paymentMethod: 'ZALOPAY', status: 'PENDING_PAYMENT', total: 250000 };

function setup(opts: { configured?: boolean; attempt?: Partial<Attempt> | null } = {}) {
  const attempts: Attempt[] = [];
  if (opts.attempt !== null) {
    attempts.push({
      id: 'a1', orderId: 'o1', appTransId: 'zc_TUBU1_aaaaaa', amount: 250000, gatewayOrderId: null, gatewayTransId: null, gatewayMethod: null,
      succeededAt: null, failedAt: null, failMessage: null, resolvedAt: null, provider: 'ZALO_CHECKOUT', ...opts.attempt,
    });
  }
  const prisma = {
    order: {
      findUnique: jest.fn(async ({ where }: { where: { code?: string; id?: string } }) => (where.code === 'TUBU1' || where.id === 'o1' ? { ...ORDER } : null)),
      update: jest.fn().mockResolvedValue({}),
    },
    paymentAttempt: {
      findUnique: jest.fn(async ({ where }: { where: { appTransId?: string; gatewayOrderId?: string } }) =>
        attempts.find((a) => (where.appTransId ? a.appTransId === where.appTransId : a.gatewayOrderId === where.gatewayOrderId)) ?? null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Partial<Attempt> }) => {
        const hit = attempts.filter(
          (a) =>
            (where.id === undefined || a.id === where.id) &&
            (where.appTransId === undefined || a.appTransId === where.appTransId) &&
            (where.gatewayOrderId !== null || a.gatewayOrderId === null) &&
            (where.succeededAt !== null || a.succeededAt === null) &&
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
  const cfg: Record<string, string> = opts.configured === false ? {} : { ZALO_CHECKOUT_PRIVATE_KEY: KEY, ZALO_MINIAPP_ID: APP };
  const config = { get: (k: string) => cfg[k] ?? '' };
  const svc = new ZaloCheckoutService(prisma as unknown as PrismaService, { applyGatewayPayment } as unknown as ZalopayService, config as unknown as ConfigService<never, true>);
  return { svc, prisma, attempts, applyGatewayPayment };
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
    expect(attempts[0]!.resolvedAt).not.toBeNull();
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

  it('callback trùng của lần đã ghi → returnCode 2, không áp lại', async () => {
    const { svc, applyGatewayPayment } = setup({ attempt: { succeededAt: new Date(), gatewayOrderId: 'ZMP-1' } });
    expect((await svc.handleCallback(callbackBody())).returnCode).toBe(2);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
  });

  it('extradata không mang mã lần thử → nhận (không để Zalo gọi lại), không ghi', async () => {
    const { svc, applyGatewayPayment } = setup();
    expect((await svc.handleCallback(callbackBody({ extradata: 'khong-phai-json' }))).returnCode).toBe(1);
    expect(applyGatewayPayment).not.toHaveBeenCalled();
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
