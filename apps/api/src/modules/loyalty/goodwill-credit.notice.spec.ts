import { Logger } from '@nestjs/common';
import type { GoodwillCreditResult } from '@tubutree/shared-types';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { GoodwillCreditService } from './goodwill-credit.service';
import type { GoodwillNoticeService } from './goodwill-notice.service';

jest.mock('../../config/sentry', () => ({ captureServerError: jest.fn() }));

const flush = () => new Promise((r) => setImmediate(r));

function setup(result: Partial<GoodwillCreditResult>, send: jest.Mock = jest.fn().mockResolvedValue({ inApp: 'SENT', oa: 'SENT' })) {
  const full: GoodwillCreditResult = {
    id: 'audit-1',
    kind: 'WALLET',
    amount: 50_000,
    orderCode: null,
    entryId: 'e1',
    replayed: false,
    dailyUsed: 50_000,
    dailyCap: 1_000_000,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...result,
  };
  // Transaction được thay bằng kết quả dựng sẵn: spec này chỉ kiểm bước báo khách sau commit (sổ và trần có race-spec với Postgres thật).
  const prisma = { $transaction: jest.fn().mockResolvedValue(full) };
  const config = { get: jest.fn().mockResolvedValue(12) };
  const notice = { send };
  const svc = new GoodwillCreditService(prisma as unknown as PrismaService, config as unknown as SystemConfigService, notice as unknown as GoodwillNoticeService);
  return { svc, notice, full };
}

const input = { kind: 'POINTS' as const, amount: 30_000, reason: 'Giao trễ 3 ngày, xin lỗi khách', orderCode: 'TB123' };

describe('GoodwillCreditService.grant — báo khách sau khi ghi sổ (w76-03)', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation());
  afterEach(() => jest.restoreAllMocks());

  it('lần tặng mới: báo khách đúng một lần với id audit, loại, số và mã đơn; không gửi lý do nội bộ', async () => {
    const { svc, notice } = setup({ id: 'audit-9', kind: 'POINTS', amount: 30_000, orderCode: 'TB123' });
    await svc.grant('admin-1', 'cust-1', input, 'key-1');
    expect(notice.send).toHaveBeenCalledTimes(1);
    expect(notice.send).toHaveBeenCalledWith({ grantId: 'audit-9', userId: 'cust-1', kind: 'POINTS', amount: 30_000, orderCode: 'TB123' });
    expect(JSON.stringify(notice.send.mock.calls)).not.toContain('Giao trễ');
  });

  it('gửi lại cùng Idempotency-Key (replayed): không báo lần hai', async () => {
    const { svc, notice } = setup({ replayed: true });
    const r = await svc.grant('admin-1', 'cust-1', input, 'key-1');
    expect(r.replayed).toBe(true);
    expect(notice.send).not.toHaveBeenCalled();
  });

  it('báo khách lỗi: lần tặng vẫn trả kết quả, lỗi chỉ ghi log (không unhandled rejection)', async () => {
    const send = jest.fn().mockRejectedValue(new Error('notify down'));
    const { svc, full } = setup({}, send);
    await expect(svc.grant('admin-1', 'cust-1', input, 'key-1')).resolves.toEqual(full);
    await flush();
    expect(Logger.prototype.error).toHaveBeenCalledWith(expect.stringContaining('Báo khách lần tặng thiện chí audit-1 lỗi: notify down'));
  });

  it('không chờ báo khách: grant trả về khi send còn treo', async () => {
    const { svc, full } = setup({}, jest.fn(() => new Promise(() => undefined)));
    await expect(svc.grant('admin-1', 'cust-1', input, 'key-1')).resolves.toEqual(full);
  });
});
