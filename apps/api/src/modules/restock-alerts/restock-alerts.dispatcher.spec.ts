import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { RESTOCK_SENDS_PER_TICK, RestockAlertsDispatcher } from './restock-alerts.dispatcher';
import type { RestockAlertsService } from './restock-alerts.service';

const runExclusive = jest.fn();
jest.mock('../../common/cron-leader/run-exclusive', () => ({
  runExclusive: (...args: unknown[]) => runExclusive(...args),
}));

function setup(enabled = true) {
  const restock = { enabled: jest.fn(async () => enabled) } as unknown as RestockAlertsService;
  const d = new RestockAlertsDispatcher({} as PrismaService, restock, {} as NotificationsService);
  const dispatchRun = jest.spyOn(d, 'dispatchRun');
  return { d, dispatchRun };
}

const at = (iso: string) => new Date(iso);
const spent = (n: number, sent = n) => ({ sent, attempted: n });

beforeEach(() => {
  runExclusive.mockReset();
  runExclusive.mockImplementation(async (_p: unknown, _k: string, fn: () => Promise<number>) => ({ acquired: true, value: await fn() }));
});

describe('RestockAlertsDispatcher.kick (lượt sớm khi MSS đẩy tồn về hàng)', () => {
  it('cờ báo hàng về tắt: không chạy gì', async () => {
    const { d, dispatchRun } = setup(false);
    expect(await d.kick()).toBe(0);
    expect(runExclusive).not.toHaveBeenCalled();
    expect(dispatchRun).not.toHaveBeenCalled();
  });

  it('cùng khoá restock-alerts với cron, trả số tin đã gửi', async () => {
    const { d, dispatchRun } = setup();
    dispatchRun.mockResolvedValueOnce(spent(7));
    expect(await d.kick(at('2026-11-18T09:00:10Z'))).toBe(7);
    expect(runExclusive.mock.calls[0]![1]).toBe('restock-alerts');
    expect(dispatchRun).toHaveBeenCalledWith(at('2026-11-18T09:00:10Z'), RESTOCK_SENDS_PER_TICK);
  });

  it('ngân sách chung cho 60 giây gần nhất, không đặt lại ở ranh phút: mọi cửa sổ 60 giây ≤ trần', async () => {
    const { d, dispatchRun } = setup();
    dispatchRun.mockResolvedValueOnce(spent(60)).mockResolvedValueOnce(spent(40)).mockResolvedValueOnce(spent(5));
    await d.kick(at('2026-11-18T09:00:05Z'));
    await d.kick(at('2026-11-18T09:00:20Z'));
    expect(dispatchRun.mock.calls[1]![1]).toBe(RESTOCK_SENDS_PER_TICK - 60);
    expect(await d.kick(at('2026-11-18T09:00:40Z'))).toBe(0);
    expect(await d.kick(at('2026-11-18T09:01:00Z'))).toBe(0);
    expect(dispatchRun).toHaveBeenCalledTimes(2);
    await d.kick(at('2026-11-18T09:01:10Z'));
    expect(dispatchRun.mock.calls.at(-1)![1]).toBe(RESTOCK_SENDS_PER_TICK - 40);
  });

  it('ngân sách trừ theo số dòng đã thử gửi, kể cả lần gửi lỗi', async () => {
    const { d, dispatchRun } = setup();
    dispatchRun.mockResolvedValueOnce(spent(30, 0)).mockResolvedValueOnce(spent(1));
    expect(await d.kick(at('2026-11-18T09:00:05Z'))).toBe(0);
    await d.kick(at('2026-11-18T09:00:06Z'));
    expect(dispatchRun.mock.calls[1]![1]).toBe(RESTOCK_SENDS_PER_TICK - 30);
  });

  it('lượt khác đang giữ khoá: không chạy chồng, trả 0, không trừ ngân sách', async () => {
    const { d, dispatchRun } = setup();
    runExclusive.mockResolvedValueOnce({ acquired: false });
    expect(await d.kick(at('2026-11-18T09:00:05Z'))).toBe(0);
    expect(dispatchRun).not.toHaveBeenCalled();
    dispatchRun.mockResolvedValueOnce(spent(1));
    await d.kick(at('2026-11-18T09:00:06Z'));
    expect(dispatchRun).toHaveBeenCalledWith(at('2026-11-18T09:00:06Z'), RESTOCK_SENDS_PER_TICK);
  });
});

describe('RestockAlertsDispatcher.release: nhánh P2002 xoá dòng cũ lỗi (P-T2-424)', () => {
  afterEach(() => jest.restoreAllMocks());
  const alert = { id: 'a1', userId: 'u1', roundId: 'round1' };
  function build(deleteFails: boolean) {
    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
    const prisma = {
      restockAlert: {
        updateMany: jest.fn().mockRejectedValue(p2002),
        deleteMany: deleteFails ? jest.fn().mockRejectedValue(new Error('delete down')) : jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const d = new RestockAlertsDispatcher(prisma as unknown as PrismaService, {} as RestockAlertsService, {} as NotificationsService);
    return { d, prisma, release: () => (d as unknown as { release(a: typeof alert): Promise<void> }).release(alert) };
  }

  it('khách đã đăng ký lại (P2002): xoá dòng cũ được thì im lặng như cũ, không log', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const t = build(false);
    await t.release();
    expect(t.prisma.restockAlert.deleteMany).toHaveBeenCalledWith({ where: { id: 'a1', roundId: 'round1' } });
    expect(warn).not.toHaveBeenCalled();
  });

  it('P2002 rồi xoá dòng cũ cũng lỗi: không ném nhưng log warn có alert id và lỗi xoá', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const t = build(true);
    await expect(t.release()).resolves.toBeUndefined();
    const logged = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('a1');
    expect(logged).toContain('delete down');
  });
});

describe('RestockAlertsDispatcher.claim: phòng thủ quá trần', () => {
  it('truy vấn trả nhiều hơn trần: giữ đúng `limit` dòng, trả phần dư về chờ trong cùng giao dịch', async () => {
    const startedAt = new Date('2026-11-18T08:00:00Z');
    const updateMany = jest.fn(async () => ({ count: 1 }));
    const tx = {
      $executeRaw: jest.fn(async () => 0),
      restockAlertRound: { findFirst: jest.fn(async () => ({ id: 'rd1', startedAt })) },
      $queryRaw: jest.fn(async () => [
        { id: 'a1', userId: 'u1', roundId: 'rd1' },
        { id: 'a2', userId: 'u2', roundId: 'rd1' },
        { id: 'a3', userId: 'u3', roundId: 'rd1' },
      ]),
      restockAlert: { updateMany },
    };
    const prisma = { $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaService;
    const d = new RestockAlertsDispatcher(prisma, {} as RestockAlertsService, {} as NotificationsService);
    const claim = (d as unknown as { claim(v: string, l: number, n: Date): Promise<Array<{ id: string }>> }).claim.bind(d);
    const kept = await claim('v1', 2, new Date('2026-11-18T09:00:00Z'));
    expect(kept.map((r) => r.id)).toEqual(['a1', 'a2']);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: ['a3'] }, roundId: 'rd1' }, data: { notifiedAt: null, roundId: null } });
  });

  it('truy vấn trả đúng trần: không trả dòng nào về chờ', async () => {
    const updateMany = jest.fn();
    const tx = {
      $executeRaw: jest.fn(async () => 0),
      restockAlertRound: { findFirst: jest.fn(async () => ({ id: 'rd1', startedAt: new Date('2026-11-18T08:00:00Z') })) },
      $queryRaw: jest.fn(async () => [{ id: 'a1', userId: 'u1', roundId: 'rd1' }]),
      restockAlert: { updateMany },
    };
    const prisma = { $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx) } as unknown as PrismaService;
    const d = new RestockAlertsDispatcher(prisma, {} as RestockAlertsService, {} as NotificationsService);
    const claim = (d as unknown as { claim(v: string, l: number, n: Date): Promise<Array<{ id: string }>> }).claim.bind(d);
    expect(await claim('v1', 1, new Date('2026-11-18T09:00:00Z'))).toHaveLength(1);
    expect(updateMany).not.toHaveBeenCalled();
  });
});

