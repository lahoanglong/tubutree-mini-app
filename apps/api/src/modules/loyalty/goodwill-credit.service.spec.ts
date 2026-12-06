import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { GOODWILL_DAILY_CAP_PER_ADMIN, GOODWILL_MAX_PER_GRANT } from '@tubutree/shared-types';
import type { PrismaService } from '../../prisma/prisma.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { applyWalletDelta } from '../wallet/wallet-ledger.service';
import { applyPointsDelta } from './points-ledger';
import { GoodwillCreditService } from './goodwill-credit.service';
import type { GoodwillNoticeService } from './goodwill-notice.service';

jest.mock('../../config/sentry', () => ({ captureServerError: jest.fn() }));
jest.mock('../wallet/wallet-ledger.service', () => ({ applyWalletDelta: jest.fn() }));
jest.mock('./points-ledger', () => ({ applyPointsDelta: jest.fn() }));

const NOW = new Date('2026-12-06T05:00:00.000Z');
const REASON = 'Giao trễ 3 ngày, xin lỗi khách';
const input = { kind: 'WALLET' as const, amount: 50_000, reason: REASON, orderCode: null };

/** tx giả: chỉ các bảng grant() đụng tới; `used` là số đã tặng hôm nay (đọc qua $queryRaw). */
function make(over: { prior?: unknown; user?: unknown; order?: unknown; used?: number } = {}) {
  const tx = {
    $executeRaw: jest.fn(async () => 1),
    $queryRaw: jest.fn(async () => [{ used: over.used ?? 0 }]),
    adminAuditLog: {
      findFirst: jest.fn(async () => over.prior ?? null),
      create: jest.fn(async () => ({ id: 'audit-1', createdAt: NOW })),
    },
    user: { findUnique: jest.fn(async () => ('user' in over ? over.user : { id: 'cust', role: 'CUSTOMER', mergedIntoId: null, isBlocked: false })) },
    order: { findUnique: jest.fn(async () => over.order ?? null) },
  };
  const prisma = { $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  const config = { get: jest.fn(async () => 12) };
  const notice = { sendInApp: jest.fn(async () => 'SENT'), sendOa: jest.fn(async () => 'SENT') };
  const svc = new GoodwillCreditService(prisma as unknown as PrismaService, config as unknown as SystemConfigService, notice as unknown as GoodwillNoticeService);
  return { svc, tx, prisma, notice };
}

beforeEach(() => {
  (applyWalletDelta as jest.Mock).mockReset().mockResolvedValue({ applied: true, entryId: 'w1' });
  (applyPointsDelta as jest.Mock).mockReset().mockResolvedValue({ applied: true, entryId: 'p1' });
});

describe('GoodwillCreditService.grant — kiểm đầu vào, trần, chống lặp', () => {
  it('không tự tặng cho chính mình', async () => {
    const { svc, prisma } = make();
    await expect(svc.grant('cust', 'cust', input, 'k1', NOW)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([0, -5, 1.5, GOODWILL_MAX_PER_GRANT + 1, Number.NaN])('số tiền %p bị từ chối trước khi mở giao dịch', async (amount) => {
    const { svc, prisma } = make();
    await expect(svc.grant('admin', 'cust', { ...input, amount }, 'k1', NOW)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('đúng trần mỗi lần (GOODWILL_MAX_PER_GRANT) thì qua', async () => {
    const { svc } = make();
    const r = await svc.grant('admin', 'cust', { ...input, amount: GOODWILL_MAX_PER_GRANT }, 'k1', NOW);
    expect(r.amount).toBe(GOODWILL_MAX_PER_GRANT);
  });

  it('lý do quá ngắn (sau trim) hoặc quá dài bị từ chối', async () => {
    const { svc } = make();
    await expect(svc.grant('admin', 'cust', { ...input, reason: '   ngắn   ' }, 'k1', NOW)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.grant('admin', 'cust', { ...input, reason: 'x'.repeat(501) }, 'k1', NOW)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('khách không tồn tại, là admin/nhân viên, đã gộp, đang khoá: đều từ chối, không ghi sổ', async () => {
    const bad: Array<[unknown, unknown]> = [
      [null, NotFoundException],
      [{ id: 'c', role: 'ADMIN', mergedIntoId: null, isBlocked: false }, BadRequestException],
      [{ id: 'c', role: 'STAFF', mergedIntoId: null, isBlocked: false }, BadRequestException],
      [{ id: 'c', role: 'CUSTOMER', mergedIntoId: 'other', isBlocked: false }, BadRequestException],
      [{ id: 'c', role: 'CUSTOMER', mergedIntoId: null, isBlocked: true }, BadRequestException],
    ];
    for (const [user, err] of bad) {
      const { svc } = make({ user });
      await expect(svc.grant('admin', 'cust', input, 'k1', NOW)).rejects.toBeInstanceOf(err as new () => Error);
    }
    expect(applyWalletDelta).not.toHaveBeenCalled();
    expect(applyPointsDelta).not.toHaveBeenCalled();
  });

  it('mã đơn của khách khác hoặc không có: từ chối', async () => {
    const orderCode = 'TB999';
    await expect(make({ order: null }).svc.grant('admin', 'cust', { ...input, orderCode }, 'k1', NOW)).rejects.toBeInstanceOf(BadRequestException);
    await expect(make({ order: { id: 'o1', code: orderCode, userId: 'someone-else' } }).svc.grant('admin', 'cust', { ...input, orderCode }, 'k1', NOW)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('vượt trần ngày của người tặng: từ chối; vừa khít trần thì qua', async () => {
    const over = make({ used: GOODWILL_DAILY_CAP_PER_ADMIN - 49_999 });
    await expect(over.svc.grant('admin', 'cust', input, 'k1', NOW)).rejects.toBeInstanceOf(BadRequestException);
    expect(applyWalletDelta).not.toHaveBeenCalled();
    const exact = make({ used: GOODWILL_DAILY_CAP_PER_ADMIN - 50_000 });
    const r = await exact.svc.grant('admin', 'cust', input, 'k1', NOW);
    expect(r.dailyUsed).toBe(GOODWILL_DAILY_CAP_PER_ADMIN);
  });

  it('tặng Ví: ghi sổ 1 lần với refId theo (người tặng, khoá) và loại ADJUST, rồi ghi audit cùng giao dịch', async () => {
    const { svc, tx } = make();
    const r = await svc.grant('admin', 'cust', input, 'k1', NOW);
    expect(applyWalletDelta).toHaveBeenCalledTimes(1);
    expect(applyWalletDelta).toHaveBeenCalledWith(tx, expect.objectContaining({ userId: 'cust', delta: 50_000, type: 'ADJUST', refId: 'admin:k1' }));
    expect(tx.adminAuditLog.create).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ replayed: false, entryId: 'w1', amount: 50_000 });
  });

  it('tặng Điểm: lô STANDARD có hạn, cùng refId', async () => {
    const { svc, tx } = make();
    await svc.grant('admin', 'cust', { ...input, kind: 'POINTS' }, 'k1', NOW);
    expect(applyPointsDelta).toHaveBeenCalledWith(tx, expect.objectContaining({ delta: 50_000, lot: 'STANDARD', refId: 'admin:k1', expiresAt: expect.any(Date) }));
  });

  it('Ví báo đã ghi trước đó (applied=false) hoặc Điểm không ghi được: 409, không ghi audit', async () => {
    (applyWalletDelta as jest.Mock).mockResolvedValue({ applied: false, entryId: 'w0' });
    const a = make();
    await expect(a.svc.grant('admin', 'cust', input, 'k1', NOW)).rejects.toBeInstanceOf(ConflictException);
    expect(a.tx.adminAuditLog.create).not.toHaveBeenCalled();
    (applyPointsDelta as jest.Mock).mockResolvedValue({ applied: false, entryId: null });
    const b = make();
    await expect(b.svc.grant('admin', 'cust', { ...input, kind: 'POINTS' }, 'k1', NOW)).rejects.toBeInstanceOf(ConflictException);
    expect(b.tx.adminAuditLog.create).not.toHaveBeenCalled();
  });

  it('cùng Idempotency-Key, cùng nội dung: trả lại kết quả cũ (replayed), KHÔNG ghi sổ lần hai, không gửi OA', async () => {
    const prior = { id: 'audit-0', createdAt: NOW, payload: { idempotencyKey: 'k1', userId: 'cust', kind: 'WALLET', amount: 50_000, reason: REASON, orderCode: null, orderId: null, entryId: 'w-old' } };
    const { svc, tx, notice } = make({ prior });
    const r = await svc.grant('admin', 'cust', input, 'k1', NOW);
    expect(r).toMatchObject({ replayed: true, id: 'audit-0', entryId: 'w-old' });
    expect(applyWalletDelta).not.toHaveBeenCalled();
    expect(tx.adminAuditLog.create).not.toHaveBeenCalled();
    expect(notice.sendOa).not.toHaveBeenCalled();
  });

  it('cùng Idempotency-Key nhưng khác số tiền, khách, loại hoặc lý do: 409, không ghi gì', async () => {
    const base = { idempotencyKey: 'k1', userId: 'cust', kind: 'WALLET', amount: 50_000, reason: REASON, orderCode: null, orderId: null, entryId: 'w-old' };
    for (const diff of [{ amount: 60_000 }, { userId: 'other' }, { kind: 'POINTS' }, { reason: 'Một lý do khác hẳn' }]) {
      const { svc } = make({ prior: { id: 'audit-0', createdAt: NOW, payload: { ...base, ...diff } } });
      await expect(svc.grant('admin', 'cust', input, 'k1', NOW)).rejects.toBeInstanceOf(ConflictException);
    }
    expect(applyWalletDelta).not.toHaveBeenCalled();
  });
});
