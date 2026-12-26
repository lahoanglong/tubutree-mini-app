import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.validation';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { MailTransportFactory } from '../../ops/smtp-transport';
import type { SystemConfigService } from '../../system-config/system-config.service';
import { ORDER_EMAIL_FALLBACK_FLAG, OrderConfirmEmailService } from './order-confirm-email.service';

/**
 * Luật email cấp đơn (wave tubu-w41-01, PO): đơn có dòng người mua `RESULT_SENT` hoặc `RESULT_UNKNOWN` (MSS có thể đã gửi tin Zalo) thì
 * không gửi email xác nhận cho sự kiện khác của đơn, kể cả khi sự kiện đó tự nó đủ điều kiện. Prisma giả theo khuôn spec MSS khác.
 */
describe('OrderConfirmEmailService: anh em RESULT_SENT/RESULT_UNKNOWN chặn email cả đơn', () => {
  const READY_SMTP: Record<string, string> = {
    SMTP_HOST: 'smtp.example.test',
    SMTP_FROM: 'Tubu Tree <no-reply@tubutree.com>',
    OPS_ALERT_EMAIL_TO: 'ops@tubutree.com',
    JWT_ACCESS_SECRET: 'unit-secret',
  };

  beforeEach(() => {
    for (const level of ['log', 'warn', 'error', 'debug'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  /** Dòng `order.created` người mua, MSS báo lỗi (RESULT_FAILED): tự nó đủ điều kiện email. */
  function setup(
    sibling: { id: string } | null,
    over: {
      eventType?: string;
      status?: string;
      resultReason?: string | null;
      orderStatus?: string;
    } = {},
  ) {
    const row = {
      orderId: 'ord-1',
      eventId: 'evt-paid',
      eventType: over.eventType ?? 'order.created',
      recipientRole: 'buyer',
      status: over.status ?? 'RESULT_FAILED',
      resultReason: over.resultReason === undefined ? 'zalo_error' : over.resultReason,
      lastHttpStatus: null,
      expiresAt: new Date(Date.now() + 3_600_000),
      order: {
        code: 'TB1A2B',
        status: over.orderStatus ?? 'CONFIRMED',
        createdAt: new Date(),
        userId: 'u1',
        guestTokenHash: null,
        total: 250_000,
        paymentMethod: 'COD',
        paymentStatus: 'PENDING',
        invoiceRequest: null,
        user: { email: 'lan@example.com', zaloId: null, phone: '0912345678', mergedIntoId: null },
        items: [{ productName: 'Nước giặt', variationName: 'Can', quantity: 1, isGift: false }],
      },
    };
    const findFirst = jest.fn(async () => sibling);
    const $transaction = jest.fn(async () => ({ kind: 'DUPLICATE' as const }));
    const prisma = {
      mssOrderEventOutbox: { findUnique: jest.fn(async () => row), findFirst },
      $transaction,
    } as unknown as PrismaService;
    const config = {
      get: jest.fn(async (k: string, fb: unknown) => (k === ORDER_EMAIL_FALLBACK_FLAG ? true : fb)),
    } as unknown as SystemConfigService;
    const env = { get: (k: string) => READY_SMTP[k] } as unknown as ConfigService<Env, true>;
    const factory = jest.fn() as unknown as jest.Mock & MailTransportFactory;
    return {
      service: new OrderConfirmEmailService(prisma, config, env, factory),
      findFirst,
      $transaction,
      factory,
    };
  }

  it('U1 có dòng anh em chặn (findFirst trả dòng): NOT_ELIGIBLE, không mở transaction, không dựng SMTP', async () => {
    const { service, $transaction, factory } = setup({ id: 'evt-created-unknown' });
    expect(await service.sendForEvent('row-paid')).toBe('NOT_ELIGIBLE');
    expect($transaction).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it('U2 câu tìm anh em lọc theo đơn, người mua và cả RESULT_SENT lẫn RESULT_UNKNOWN', async () => {
    const { service, findFirst } = setup({ id: 'evt-created-unknown' });
    await service.sendForEvent('row-paid');
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        orderId: 'ord-1',
        recipientRole: 'buyer',
        status: { in: ['RESULT_SENT', 'RESULT_UNKNOWN'] },
        NOT: { status: 'RESULT_SENT', resultReason: 'stranger' },
      },
      select: { id: true },
    });
  });

  it('U3 đối chứng: không có anh em chặn thì đi tiếp tới bước nhận việc (transaction)', async () => {
    const { service, $transaction, factory } = setup(null);
    expect(await service.sendForEvent('row-paid')).toBe('DUPLICATE');
    expect($transaction).toHaveBeenCalledTimes(1);
    expect(factory).not.toHaveBeenCalled();
  });
});

describe('OrderConfirmEmailService (R53 việc 9): lời mời kết bạn, đang giao, đã huỷ', () => {
  const READY: Record<string, string> = {
    SMTP_HOST: 'smtp.example.test',
    SMTP_FROM: 'Tubu Tree <no-reply@tubutree.com>',
    OPS_ALERT_EMAIL_TO: 'ops@tubutree.com',
    JWT_ACCESS_SECRET: 'unit-secret',
  };
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error', 'debug'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  function build(over: {
    eventType: string;
    status: string;
    resultReason: string | null;
    orderStatus: string;
    flag?: boolean;
  }) {
    const row = {
      orderId: 'ord-1',
      eventId: 'evt-1',
      eventType: over.eventType,
      recipientRole: 'buyer',
      status: over.status,
      resultReason: over.resultReason,
      lastHttpStatus: null,
      expiresAt: new Date(Date.now() + 3_600_000),
      order: {
        code: 'TB1A2B',
        status: over.orderStatus,
        createdAt: new Date(),
        userId: 'u1',
        guestTokenHash: null,
        total: 250_000,
        paymentMethod: 'COD',
        paymentStatus: 'PENDING',
        invoiceRequest: null,
        user: { email: 'lan@example.com', zaloId: null, phone: '0912345678', mergedIntoId: null },
        items: [{ productName: 'Nước giặt', variationName: 'Can', quantity: 1, isGift: false }],
      },
    };
    const findFirst = jest.fn(async () => null);
    const $transaction = jest.fn(async () => ({ kind: 'DUPLICATE' as const }));
    const prisma = {
      mssOrderEventOutbox: { findUnique: jest.fn(async () => row), findFirst },
      $transaction,
    } as unknown as PrismaService;
    const config = {
      get: jest.fn(async (k: string, fb: unknown) =>
        k === ORDER_EMAIL_FALLBACK_FLAG ? (over.flag ?? true) : fb,
      ),
    } as unknown as SystemConfigService;
    const env = { get: (k: string) => READY[k] } as unknown as ConfigService<Env, true>;
    const factory = jest.fn() as unknown as jest.Mock & MailTransportFactory;
    return {
      service: new OrderConfirmEmailService(prisma, config, env, factory),
      findFirst,
      $transaction,
    };
  }

  it('chỉ gửi được lời mời kết bạn (RESULT_SENT + stranger): email đi tiếp tới bước nhận việc', async () => {
    const { service, $transaction } = build({
      eventType: 'order.created',
      status: 'RESULT_SENT',
      resultReason: 'stranger',
      orderStatus: 'CONFIRMED',
    });
    expect(await service.sendForEvent('r')).toBe('DUPLICATE');
    expect($transaction).toHaveBeenCalledTimes(1);
  });

  it('tin Zalo thật đã gửi (RESULT_SENT, không lý do): không email', async () => {
    const { service, $transaction } = build({
      eventType: 'order.created',
      status: 'RESULT_SENT',
      resultReason: null,
      orderStatus: 'CONFIRMED',
    });
    expect(await service.sendForEvent('r')).toBe('NOT_ELIGIBLE');
    expect($transaction).not.toHaveBeenCalled();
  });

  it('cờ notify.order_email_fallback_enabled tắt: không email dù chỉ có lời mời', async () => {
    const { service, $transaction } = build({
      eventType: 'order.shipping',
      status: 'RESULT_SENT',
      resultReason: 'stranger',
      orderStatus: 'SHIPPING',
      flag: false,
    });
    expect(await service.sendForEvent('r')).toBe('FLAG_OFF');
    expect($transaction).not.toHaveBeenCalled();
  });

  it('đang giao: đơn SHIPPING đi tiếp, và không xét tin xác nhận cùng đơn (không findFirst anh em)', async () => {
    const { service, $transaction, findFirst } = build({
      eventType: 'order.shipping',
      status: 'RESULT_FAILED',
      resultReason: 'zalo_error',
      orderStatus: 'SHIPPING',
    });
    expect(await service.sendForEvent('r')).toBe('DUPLICATE');
    expect($transaction).toHaveBeenCalledTimes(1);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('đang giao nhưng đơn đã đổi trạng thái (DELIVERED): không email', async () => {
    const { service } = build({
      eventType: 'order.shipping',
      status: 'RESULT_FAILED',
      resultReason: 'zalo_error',
      orderStatus: 'DELIVERED',
    });
    expect(await service.sendForEvent('r')).toBe('NOT_ELIGIBLE');
  });

  it('đã huỷ: đơn CANCELLED đi tiếp; đơn chưa huỷ thì không email', async () => {
    const ok = build({
      eventType: 'order.cancelled',
      status: 'RESULT_SKIPPED',
      resultReason: 'no_friend',
      orderStatus: 'CANCELLED',
    });
    expect(await ok.service.sendForEvent('r')).toBe('DUPLICATE');
    const no = build({
      eventType: 'order.cancelled',
      status: 'RESULT_SKIPPED',
      resultReason: 'no_friend',
      orderStatus: 'CONFIRMED',
    });
    expect(await no.service.sendForEvent('r')).toBe('NOT_ELIGIBLE');
  });
});

describe('OrderConfirmEmailService: link xem đơn rút gọn sau cờ notify.short_order_links (W322)', () => {
  const ORDER = {
    code: 'TB7K4M',
    status: 'PENDING_PAYMENT',
    type: 'RETAIL',
    createdAt: new Date('2026-12-12T03:00:00.000Z'),
    autoCancelBlockedAt: null,
    guestTokenHash: null,
    total: 250_000,
    paymentMethod: 'COD',
    paymentStatus: 'PENDING',
    user: { zaloId: 'zalo_1234567890', phone: '0912345678', mergedIntoId: null },
    items: [{ productName: 'Nước giặt', variationName: 'Can', quantity: 1, isGift: false }],
  };
  const contentWith = async (
    shortLinks: unknown,
    order: Record<string, unknown> = {},
    cfg: Record<string, unknown> = {},
  ) => {
    const config = {
      get: jest.fn(async (k: string, fb: unknown) =>
        k === 'notify.short_order_links' ? shortLinks : k in cfg ? cfg[k] : fb,
      ),
    } as unknown as SystemConfigService;
    const env = { get: () => 'unit-secret' } as unknown as ConfigService<Env, true>;
    const service = new OrderConfirmEmailService(
      {} as unknown as PrismaService,
      config,
      env,
      jest.fn() as unknown as MailTransportFactory,
    );
    const contentOf = (
      service as unknown as {
        contentOf: (t: string, o: typeof ORDER, now: number) => Promise<unknown>;
      }
    ).contentOf.bind(service);
    return JSON.stringify(await contentOf('order.created', { ...ORDER, ...order }, Date.now()));
  };

  it('cờ bật: email của đơn tài khoản dẫn /d/<mã>; tắt, thiếu hay "true" dạng chuỗi: link dài như trước', async () => {
    const on = await contentWith(true);
    expect(on).toContain('https://tubutree.com/d/TB7K4M');
    expect(on).not.toContain('/tai-khoan/don-hang/');
    for (const v of [false, undefined, 'true']) {
      const off = await contentWith(v);
      expect(off).toContain('https://tubutree.com/tai-khoan/don-hang/TB7K4M');
      expect(off).not.toContain('/d/TB7K4M');
    }
  });

  describe('hạn chuyển khoản theo loại đơn (R62b C2)', () => {
    const DEALER_BANK = { paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', type: 'DEALER' };
    it('đơn lẻ chuyển khoản: hạn = lúc tạo + giờ cấu hình; đơn đại lý dùng hạn riêng (72h mặc định), không luôn 24h', async () => {
      const retail = await contentWith(false, { paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID' });
      expect(retail).toContain('Bạn chuyển trước 10:00 ngày 13/12/2026');
      const dealer = await contentWith(false, DEALER_BANK);
      expect(dealer).toContain('Bạn chuyển trước 10:00 ngày 15/12/2026');
    });
    it('hạn rơi ban đêm: email ghi 12:00 trưa hôm sau', async () => {
      const night = await contentWith(false, { paymentMethod: 'BANK_TRANSFER', paymentStatus: 'UNPAID', createdAt: new Date('2026-12-30T23:58:00+07:00') });
      expect(night).toContain('Bạn chuyển trước 12:00 ngày 01/01/2027');
    });
    it('đơn đã chặn tự huỷ (autoCancelBlockedAt): không ghi hạn và không hứa "tự huỷ"', async () => {
      const out = await contentWith(false, {
        paymentMethod: 'BANK_TRANSFER',
        autoCancelBlockedAt: new Date('2026-12-12T03:00:00.000Z'),
      });
      expect(out).not.toContain('Bạn chuyển trước');
      expect(out).not.toContain('tự huỷ');
    });
  });
});
