import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.validation';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { MailTransportFactory } from '../../ops/smtp-transport';
import type { SystemConfigService } from '../../system-config/system-config.service';
import { ORDER_EMAIL_FALLBACK_FLAG, OrderConfirmEmailService } from './order-confirm-email.service';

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

  it('thư đã gửi nhưng ghi SENT lỗi: dòng kẹt PENDING (dù đã rất cũ) vẫn chặn, lần sau là DUPLICATE và KHÔNG gửi lại (thà thiếu còn hơn gửi đôi)', async () => {
    const { service, txLog, update } = setup({ delivered: { ok: true } });
    update.mockRejectedValue(new Error('db chết khi ghi SENT'));
    const rows: { id: string; status: string; sentAt: Date }[] = [];
    txLog.create.mockImplementation(async () => {
      rows.push({ id: 'log-9', status: 'PENDING', sentAt: new Date(Date.now() - 2 * 3_600_000) });
      return { id: 'log-9' };
    });
    // Giả lập câu kiểm trùng: trả dòng nếu nó khớp điều kiện trạng thái của câu hỏi (PENDING/SENT, kể cả dạng AND/OR có ngưỡng thời gian).
    txLog.findFirst.mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
      const clause = Array.isArray(where.AND) ? (where.AND as Record<string, unknown>[]).find((c) => 'OR' in c) : undefined;
      const alts = clause ? (clause.OR as { status: string; sentAt?: { gte: Date } }[]) : [{ status: '*' }];
      const direct = (where.status as { in?: string[] } | undefined)?.in;
      return (
        rows.find((r) =>
          direct
            ? direct.includes(r.status)
            : alts.some((a) => (a.status === '*' || a.status === r.status) && (!a.sentAt || r.sentAt >= a.sentAt.gte)),
        ) ?? null
      );
    });
    expect(await service.sendForEvent('row-1')).toBe('SENT');
    const deliver = (service as unknown as { deliver: jest.Mock }).deliver;
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(error.mock.calls.map((c) => String(c[0])).join('\n')).toMatch(/ghi SENT lỗi.*log-9/);
    expect(await service.sendForEvent('row-1')).toBe('DUPLICATE');
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(txLog.create).toHaveBeenCalledTimes(1);
  });

  it('thấy PENDING còn mới hoặc SENT (findFirst trả dòng): DUPLICATE, không tạo dòng mới', async () => {
    const { service, txLog } = setup({ delivered: { ok: true } });
    txLog.findFirst.mockResolvedValueOnce({ id: 'old' });
    expect(await service.sendForEvent('row-1')).toBe('DUPLICATE');
    expect(txLog.create).not.toHaveBeenCalled();
  });
});
