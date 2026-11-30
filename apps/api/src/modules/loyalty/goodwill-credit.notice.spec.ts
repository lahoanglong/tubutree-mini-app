import { Logger } from '@nestjs/common';
import type { GoodwillCreditResult } from '@tubutree/shared-types';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { GoodwillCreditService } from './goodwill-credit.service';
import type { GoodwillNoticeService } from './goodwill-notice.service';

jest.mock('../../config/sentry', () => ({ captureServerError: jest.fn() }));

const flush = () => new Promise((r) => setImmediate(r));

function setup(result: Partial<GoodwillCreditResult>, over: { sendInApp?: jest.Mock; sendOa?: jest.Mock } = {}) {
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
  const notice = {
    sendInApp: over.sendInApp ?? jest.fn().mockResolvedValue('SENT'),
    sendOa: over.sendOa ?? jest.fn().mockResolvedValue('SENT'),
  };
  const svc = new GoodwillCreditService(prisma as unknown as PrismaService, config as unknown as SystemConfigService, notice as unknown as GoodwillNoticeService);
  return { svc, notice, full };
}

const input = { kind: 'POINTS' as const, amount: 30_000, reason: 'Giao trễ 3 ngày, xin lỗi khách', orderCode: 'TB123' };

describe('GoodwillCreditService.grant — báo khách sau khi ghi sổ (w76-03)', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation());
  afterEach(() => jest.restoreAllMocks());

  it('lần tặng mới: tin trong app và tin OA, mỗi loại một lần, với id audit, loại, số và mã đơn; không gửi lý do nội bộ', async () => {
    const { svc, notice } = setup({ id: 'audit-9', kind: 'POINTS', amount: 30_000, orderCode: 'TB123' });
    await svc.grant('admin-1', 'cust-1', input, 'key-1');
    const g = { grantId: 'audit-9', userId: 'cust-1', kind: 'POINTS', amount: 30_000, orderCode: 'TB123' };
    expect(notice.sendInApp).toHaveBeenCalledTimes(1);
    expect(notice.sendInApp).toHaveBeenCalledWith(g);
    expect(notice.sendOa).toHaveBeenCalledTimes(1);
    expect(notice.sendOa).toHaveBeenCalledWith(g);
    expect(JSON.stringify([notice.sendInApp.mock.calls, notice.sendOa.mock.calls])).not.toContain('Giao trễ');
  });

  it('tin trong app xong rồi mới trả kết quả (tiến trình tắt ngay sau đó không làm mất tin)', async () => {
    let release!: () => void;
    const sendInApp = jest.fn(() => new Promise<string>((r) => (release = () => r('SENT'))));
    const { svc } = setup({}, { sendInApp });
    let done = false;
    const p = svc.grant('admin-1', 'cust-1', input, 'key-1').then(() => (done = true));
    await flush();
    expect(done).toBe(false);
    release();
    await p;
    expect(done).toBe(true);
  });

  it('gửi lại cùng Idempotency-Key (replayed): gọi lại tin trong app (chống trùng theo lần tặng, bù tin nếu lần đầu chết), không gửi OA lần hai', async () => {
    const { svc, notice } = setup({ id: 'audit-1', replayed: true });
    const r = await svc.grant('admin-1', 'cust-1', input, 'key-1');
    expect(r.replayed).toBe(true);
    expect(notice.sendInApp).toHaveBeenCalledWith(expect.objectContaining({ grantId: 'audit-1' }));
    expect(notice.sendOa).not.toHaveBeenCalled();
  });

  it('tin OA lỗi lạ: lần tặng vẫn trả kết quả, lỗi chỉ ghi log (không unhandled rejection)', async () => {
    const { svc, full } = setup({}, { sendOa: jest.fn().mockRejectedValue(new Error('oa down')) });
    await expect(svc.grant('admin-1', 'cust-1', input, 'key-1')).resolves.toEqual(full);
    await flush();
    expect(Logger.prototype.error).toHaveBeenCalledWith(expect.stringContaining('Tin Zalo OA báo tặng thiện chí audit-1 lỗi: oa down'));
  });

  it('không chờ tin OA: grant trả về khi Zalo còn treo', async () => {
    const { svc, full } = setup({}, { sendOa: jest.fn(() => new Promise(() => undefined)) });
    await expect(svc.grant('admin-1', 'cust-1', input, 'key-1')).resolves.toEqual(full);
  });
});
