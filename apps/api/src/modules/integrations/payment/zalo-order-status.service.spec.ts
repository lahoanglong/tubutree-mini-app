import axios from 'axios';
import { createHmac } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../../prisma/prisma.service';
import { MAX_REPORT_ATTEMPTS, ZaloOrderStatusService } from './zalo-order-status.service';
import type { ZalopayService } from './zalopay.service';

jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const axiosPost = (axios as unknown as { post: jest.Mock }).post;

const KEY = 'test-private-key';
const APP = '1234567890';
const NOW = new Date('2026-12-23T05:00:00.000Z');

function setup(opts: { configured?: boolean; outcomes?: unknown[]; claimed?: unknown[]; won?: number } = {}) {
  const prisma = {
    $queryRaw: jest.fn().mockResolvedValue(opts.outcomes ?? opts.claimed ?? []),
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown): Promise<unknown> => fn(prisma)),
    paymentAttempt: {
      updateMany: jest.fn().mockResolvedValue({ count: opts.won ?? 1 }),
      findUnique: jest.fn().mockResolvedValue({ orderId: 'o1' }),
    },
    zaloOrderStatusReport: {
      createMany: jest.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const zalopay = { flagNeedsReview: jest.fn().mockResolvedValue(undefined) };
  const cfg: Record<string, string> = opts.configured === false ? {} : { ZALO_CHECKOUT_PRIVATE_KEY: KEY, ZALO_MINIAPP_ID: APP, NODE_ENV: 'test' };
  const svc = new ZaloOrderStatusService(
    prisma as unknown as PrismaService,
    zalopay as unknown as ZalopayService,
    { get: (k: string) => cfg[k] ?? '' } as unknown as ConfigService<never, true>,
  );
  return { svc, prisma, zalopay };
}

const outcome = (over: Record<string, unknown>) => ({ id: 'a1', gatewayOrderId: 'ZMP-1', previous: null, everDelivered: false, stillDelivered: false, ...over });
const claimed = (over: Record<string, unknown> = {}) => ({ id: 'r1', attemptId: 'a1', gatewayOrderId: 'ZMP-1', resultCode: 1, attempts: 0, ...over });

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation((...a: unknown[]) => void logs.push(a.map(String).join(' ')));
  }
  axiosPost.mockReset().mockResolvedValue({ data: { err: 0 } });
});
afterEach(() => jest.restoreAllMocks());

describe('ZaloOrderStatusService.collect', () => {
  it.each([
    ['huỷ, chưa từng giao', {}, [-1]],
    ['đã giao', { everDelivered: true, stillDelivered: true }, [1]],
    ['giao rồi hoàn, chưa báo gì', { everDelivered: true }, [1, 2]],
    ['đã báo giao, nay hoàn', { previous: 1, everDelivered: true }, [2]],
  ])('%s: xếp đúng mã, chống trùng bằng skipDuplicates', async (_n, over, codes) => {
    const { svc, prisma } = setup({ outcomes: [outcome(over)] });
    await expect(svc.collect(NOW)).resolves.toBe((codes as number[]).length);
    const args = prisma.zaloOrderStatusReport.createMany.mock.calls[0]![0] as unknown as { data: Array<{ resultCode: number }>; skipDuplicates: boolean };
    expect(args.data.map((d) => d.resultCode)).toEqual(codes);
    expect(args.skipDuplicates).toBe(true);
  });

  it('tiến trình khác đã nhận dòng này: không xếp thêm', async () => {
    const { svc, prisma } = setup({ outcomes: [outcome({})], won: 0 });
    await expect(svc.collect(NOW)).resolves.toBe(0);
    expect(prisma.zaloOrderStatusReport.createMany).not.toHaveBeenCalled();
  });
});

describe('ZaloOrderStatusService.send', () => {
  it('chưa cấu hình: không nhận phần, không gọi Zalo', async () => {
    const { svc, prisma } = setup({ configured: false, claimed: [claimed()] });
    await expect(svc.send(NOW)).resolves.toEqual({ sent: 0, failed: 0 });
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(axiosPost).not.toHaveBeenCalled();
  });

  it('gửi được: đúng resultCode, đánh SENT, chỉ trên dòng đang SENDING', async () => {
    const { svc, prisma } = setup({ claimed: [claimed({ resultCode: -1 })] });
    await expect(svc.send(NOW)).resolves.toEqual({ sent: 1, failed: 0 });
    expect(axiosPost).toHaveBeenCalledTimes(1);
    expect(axiosPost.mock.calls[0]![1]).toMatchObject({ appId: APP, orderId: 'ZMP-1', resultCode: -1 });
    expect(prisma.zaloOrderStatusReport.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', status: 'SENDING' },
      data: { status: 'SENT', sentAt: NOW, attempts: 1, lastError: null, claimedAt: null },
    });
  });

  it('lỗi: về PENDING, lùi lịch gấp đôi; log và lastError không lộ khoá hay chữ ký', async () => {
    const { svc, prisma } = setup({ claimed: [claimed({ attempts: 2 })] });
    axiosPost.mockRejectedValue(new Error('socket hang up'));
    await expect(svc.send(NOW)).resolves.toEqual({ sent: 0, failed: 1 });
    const data = prisma.zaloOrderStatusReport.updateMany.mock.calls[0]![0].data;
    expect(data).toMatchObject({ status: 'PENDING', attempts: 3, claimedAt: null, nextAttemptAt: new Date(NOW.getTime() + 4 * 60_000) });
    const mac = createHmac('sha256', KEY).update(`appId=${APP}&orderId=ZMP-1&resultCode=1&privateKey=${KEY}`).digest('hex');
    for (const text of [...logs, String(data.lastError)]) {
      expect(text).not.toContain(KEY);
      expect(text).not.toContain(mac);
    }
  });

  it(`lần thứ ${MAX_REPORT_ATTEMPTS} vẫn lỗi: DEAD và nhờ người cập nhật tay`, async () => {
    const { svc, prisma, zalopay } = setup({ claimed: [claimed({ attempts: MAX_REPORT_ATTEMPTS - 1 })] });
    axiosPost.mockResolvedValue({ data: { err: -1, msg: 'no' } });
    await svc.send(NOW);
    expect(prisma.zaloOrderStatusReport.updateMany.mock.calls[0]![0].data).toMatchObject({ status: 'DEAD', attempts: MAX_REPORT_ATTEMPTS });
    expect(zalopay.flagNeedsReview).toHaveBeenCalledWith('o1', expect.any(String), expect.any(String));
  });
});
