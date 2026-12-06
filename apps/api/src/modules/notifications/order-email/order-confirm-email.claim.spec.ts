import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.validation';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { MailTransportFactory } from '../../ops/smtp-transport';
import type { SystemConfigService } from '../../system-config/system-config.service';
import { ORDER_CONFIRM_EMAIL_PENDING_STALE_MS, ORDER_EMAIL_FALLBACK_FLAG, OrderConfirmEmailService } from './order-confirm-email.service';

const SMTP: Record<string, string> = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_FROM: 'Tubu Tree <no-reply@tubutree.com>',
  OPS_ALERT_EMAIL_TO: 'ops@tubutree.com',
  JWT_ACCESS_SECRET: 'unit-secret',
};

function setup(o: { delivered: { ok: true } | { ok: false; error: string }; updateRejects?: boolean }) {
  const row = {
    orderId: 'ord-1', eventId: 'evt-1', eventType: 'order.created', recipientRole: 'buyer', status: 'RESULT_FAILED', resultReason: 'zalo_error',
    lastHttpStatus: null, expiresAt: new Date(Date.now() + 3_600_000),
    order: {
      code: 'TB1A2B', status: 'CONFIRMED', createdAt: new Date(), userId: 'u1', guestTokenHash: null, total: 250_000, paymentMethod: 'COD',
      paymentStatus: 'PENDING', invoiceRequest: null, user: { email: 'lan@example.com', zaloId: null, phone: '0912345678', mergedIntoId: null },
      items: [{ productName: 'Nước giặt', variationName: 'Can', quantity: 1, isGift: false }],
    },
  };
  const txLog = {
    findFirst: jest.fn().mockResolvedValue(null),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({ id: 'log-9' }),
  };
  const tx = { $executeRaw: jest.fn(), notificationLog: txLog };
  const update = jest.fn(async () => { if (o.updateRejects) throw new Error('db chết'); return {}; });
  const prisma = {
    mssOrderEventOutbox: { findUnique: jest.fn(async () => row), findFirst: jest.fn(async () => null) },
    $transaction: jest.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
    notificationLog: { update },
  } as unknown as PrismaService;
  const config = { get: jest.fn(async (k: string, fb: unknown) => (k === ORDER_EMAIL_FALLBACK_FLAG ? true : fb)) } as unknown as SystemConfigService;
  const env = { get: (k: string) => SMTP[k] } as unknown as ConfigService<Env, true>;
  const service = new OrderConfirmEmailService(prisma, config, env, jest.fn() as unknown as jest.Mock & MailTransportFactory);
  (service as unknown as { deliver: jest.Mock }).deliver = jest.fn().mockResolvedValue(o.delivered);
  return { service, txLog, update };
}

describe('OrderConfirmEmailService: dòng log kẹt PENDING (T-SILENT-CATCH-FIX 3)', () => {
  let error: jest.SpyInstance;
  beforeEach(() => {
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    for (const level of ['log', 'warn', 'debug'] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('gửi lỗi mà ghi FAILED cũng lỗi: kết quả vẫn FAILED nhưng PHẢI log lỗi nêu mã dòng log (không nuốt im lặng)', async () => {
    const { service, update } = setup({ delivered: { ok: false, error: 'ETIMEDOUT' }, updateRejects: true });
    expect(await service.sendForEvent('row-1')).toBe('FAILED');
    expect(update).toHaveBeenCalledWith({ where: { id: 'log-9' }, data: { status: 'FAILED', error: 'ETIMEDOUT' } });
    expect(error.mock.calls.map((c) => String(c[0])).join('\n')).toMatch(/log-9/);
  });

  it('ghi FAILED thành công: không có log lỗi thừa', async () => {
    const { service } = setup({ delivered: { ok: false, error: 'ETIMEDOUT' } });
    expect(await service.sendForEvent('row-1')).toBe('FAILED');
    expect(error).not.toHaveBeenCalled();
  });

  it('PENDING chỉ chặn gửi lại khi còn mới: câu kiểm trùng đếm PENDING trong hạn, PENDING cũ hơn ngưỡng không chặn', async () => {
    const { service, txLog } = setup({ delivered: { ok: true } });
    const before = Date.now();
    await service.sendForEvent('row-1');
    const where = txLog.findFirst.mock.calls[0]![0].where as { AND: Record<string, unknown>[] };
    const clause = where.AND.find((c) => 'OR' in c) as { OR: { status: string; sentAt?: { gte: Date } }[] };
    const sent = clause.OR.find((c) => c.status === 'SENT')!;
    const pending = clause.OR.find((c) => c.status === 'PENDING')!;
    expect(sent.sentAt).toBeUndefined();
    const cutoff = pending.sentAt!.gte.getTime();
    expect(before - cutoff).toBeGreaterThanOrEqual(ORDER_CONFIRM_EMAIL_PENDING_STALE_MS - 1_000);
    expect(before - cutoff).toBeLessThanOrEqual(ORDER_CONFIRM_EMAIL_PENDING_STALE_MS + 5_000);
  });

  it('ngưỡng PENDING cũ là 30 phút (SMTP hết giờ sau 30 giây, nên lâu hơn nữa là tiến trình đã chết)', () => {
    expect(ORDER_CONFIRM_EMAIL_PENDING_STALE_MS).toBe(30 * 60_000);
  });

  it('thấy PENDING còn mới hoặc SENT (findFirst trả dòng): DUPLICATE, không tạo dòng mới', async () => {
    const { service, txLog } = setup({ delivered: { ok: true } });
    txLog.findFirst.mockResolvedValueOnce({ id: 'old' });
    expect(await service.sendForEvent('row-1')).toBe('DUPLICATE');
    expect(txLog.create).not.toHaveBeenCalled();
  });
});
