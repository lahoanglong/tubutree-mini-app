import { Logger } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { captureServerError } from '../../config/sentry';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';

jest.mock('../../config/sentry', () => ({ ...jest.requireActual('../../config/sentry'), captureServerError: jest.fn() }));

function makePrisma(over: Record<string, unknown> = {}) {
  // create trả về id khác nhau mỗi lần gọi để test phân biệt được log INAPP vs log ZNS
  // qua notificationId khi assert recordBestEffort.
  let seq = 0;
  const create = jest.fn().mockImplementation(async () => ({ id: `log-${++seq}` }));
  const base = {
    notificationTemplate: { findUnique: jest.fn().mockResolvedValue(null) },
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000000' }) },
    notificationLog: { create, findMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({}) },
  };
  return { prisma: { ...base, ...over } as unknown as PrismaService, create };
}

function makeAnalytics() {
  return { recordBestEffort: jest.fn().mockResolvedValue(undefined) } as unknown as AnalyticsEventsService;
}

describe('NotificationsService.notify — tài khoản đã gộp (P-T4-482)', () => {
  /** user.findUnique giả theo bảng id → { mergedIntoId, phone }. */
  const withUsers = (table: Record<string, { mergedIntoId: string | null; phone?: string | null }>) =>
    makePrisma({
      user: {
        findUnique: jest.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
          const u = table[where.id];
          return u ? { phone: null, isBlocked: false, notifyPromo: true, notifyGarden: true, notifySocial: true, ...u } : null;
        }),
      },
    });
  const run = async (prisma: PrismaService, userId: string, opts?: { dedupeKey?: string }) =>
    new NotificationsService(prisma, { sendTemplate: jest.fn() } as unknown as ZnsClient, makeAnalytics()).notify(userId, 'ORDER_CONFIRMED', { order_code: 'X1' }, opts);

  it('id có mergedIntoId: tin in-app ghi cho tài khoản ĐÍCH, không phải nguồn', async () => {
    const { prisma, create } = withUsers({ src: { mergedIntoId: 'dst' }, dst: { mergedIntoId: null } });
    await run(prisma, 'src');
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].data.userId).toBe('dst');
  });

  it('chuỗi gộp nhiều bước a→b→c: ghi cho c; dedupeKey giữ nguyên và tra theo c', async () => {
    const { prisma, create } = withUsers({ a: { mergedIntoId: 'b' }, b: { mergedIntoId: 'c' }, c: { mergedIntoId: null } });
    const findFirst = jest.fn().mockResolvedValue(null);
    (prisma as unknown as { notificationLog: Record<string, unknown> }).notificationLog.findFirst = findFirst;
    (prisma as unknown as { $transaction: unknown }).$transaction = jest.fn(async (fn: (tx: unknown) => unknown) =>
      fn({ $executeRaw: jest.fn(), notificationLog: { findFirst, create } }),
    );
    await run(prisma, 'a', { dedupeKey: 'ev1' });
    expect(create.mock.calls[0][0].data).toMatchObject({ userId: 'c', payload: expect.objectContaining({ dedupeKey: 'ev1' }) });
    expect(JSON.stringify(findFirst.mock.calls)).toContain('"c"');
    expect(JSON.stringify(findFirst.mock.calls)).not.toContain('"a"');
  });

  it('chuỗi vòng a→b→a không lặp vô hạn: dừng, ghi cho một id trong vòng', async () => {
    const { prisma, create } = withUsers({ a: { mergedIntoId: 'b' }, b: { mergedIntoId: 'a' } });
    await run(prisma, 'a');
    expect(create).toHaveBeenCalledTimes(1);
    expect(['a', 'b']).toContain(create.mock.calls[0][0].data.userId);
  });

  it('id không gộp: giữ nguyên userId', async () => {
    const { prisma, create } = withUsers({ u1: { mergedIntoId: null } });
    await run(prisma, 'u1');
    expect(create.mock.calls[0][0].data.userId).toBe('u1');
  });
});

describe('NotificationsService.notify', () => {
  /**
   * Thiếu template thì fallback CŨ in nguyên văn mã code cho khách — họ nhận được một thông báo
   * nội dung là "SUBSCRIPTION_ORDER_FAILED". Nay hiện câu tiếng Việt trung tính; mã code vẫn
   * được lưu ở templateCode để dò, và log warn để phát hiện template thiếu.
   */
  it('thiếu template → vẫn ghi INAPP log, nội dung là câu tiếng Việt chứ không phải mã code', async () => {
    const { prisma, create } = makePrisma();
    const zns = { sendTemplate: jest.fn() } as unknown as ZnsClient;
    const analytics = makeAnalytics();
    await new NotificationsService(prisma, zns, analytics).notify('u1', 'ORDER_CONFIRMED', { order_code: 'X1' });
    expect(create).toHaveBeenCalledTimes(1);
    const data = create.mock.calls[0][0].data;
    expect(data.channel).toBe('INAPP');
    expect(data.templateCode).toBe('ORDER_CONFIRMED');
    expect(data.payload.body).not.toContain('ORDER_CONFIRMED');
    expect(data.payload.body.length).toBeGreaterThan(0);
    expect(zns.sendTemplate).not.toHaveBeenCalled();
    // notification_sent phải bắn cho nhánh INAPP (luôn chạy), dù thiếu template.
    expect(analytics.recordBestEffort).toHaveBeenCalledTimes(1);
    expect(analytics.recordBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({
        eventName: 'notification_sent',
        userId: 'u1',
        platform: 'system',
        notificationId: 'log-1',
        props: expect.objectContaining({ templateCode: 'ORDER_CONFIRMED', channel: 'INAPP' }),
      }),
    );
  });

  it('render biến {{...}} trong template + KHÔNG gửi ZNS khi channel INAPP', async () => {
    const { prisma, create } = makePrisma({
      notificationTemplate: {
        findUnique: jest.fn().mockResolvedValue({
          code: 'ORDER_CONFIRMED',
          channel: 'INAPP',
          bodyTemplate: 'Đơn {{order_code}} đã xác nhận',
          zaloTemplateId: null,
        }),
      },
    });
    const zns = { sendTemplate: jest.fn() } as unknown as ZnsClient;
    const analytics = makeAnalytics();
    await new NotificationsService(prisma, zns, analytics).notify('u1', 'ORDER_CONFIRMED', { order_code: 'TUBU9' });
    expect(create.mock.calls[0][0].data.payload.body).toBe('Đơn TUBU9 đã xác nhận');
    expect(zns.sendTemplate).not.toHaveBeenCalled();
  });

  it('template ZNS + user có phone + zaloTemplateId → gửi ZNS và ghi log ZNS', async () => {
    const { prisma, create } = makePrisma({
      notificationTemplate: {
        findUnique: jest.fn().mockResolvedValue({
          code: 'ORDER_CONFIRMED',
          channel: 'ZNS',
          bodyTemplate: 'Đơn {{order_code}}',
          zaloTemplateId: 'zt-123',
        }),
      },
    });
    const sendTemplate = jest.fn().mockResolvedValue({ ok: true });
    const zns = { sendTemplate } as unknown as ZnsClient;
    const analytics = makeAnalytics();
    await new NotificationsService(prisma, zns, analytics).notify('u1', 'ORDER_CONFIRMED', { order_code: 'TUBU9' });
    expect(sendTemplate).toHaveBeenCalledWith('0900000000', 'zt-123', { order_code: 'TUBU9' });
    // 2 log: INAPP + ZNS
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1][0].data.channel).toBe('ZNS');
    expect(create.mock.calls[1][0].data.status).toBe('SENT');
    // notification_sent phải bắn 2 lần: 1 cho INAPP (luôn chạy), 1 cho ZNS (nhánh này có chạy).
    expect(analytics.recordBestEffort).toHaveBeenCalledTimes(2);
    expect(analytics.recordBestEffort).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        eventName: 'notification_sent',
        notificationId: 'log-1',
        props: expect.objectContaining({ channel: 'INAPP' }),
      }),
    );
    expect(analytics.recordBestEffort).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        eventName: 'notification_sent',
        userId: 'u1',
        platform: 'system',
        notificationId: 'log-2',
        props: expect.objectContaining({ templateCode: 'ORDER_CONFIRMED', channel: 'ZNS' }),
      }),
    );
  });

  it('template ZNS nhưng user không có phone → chỉ ghi INAPP, không gửi ZNS', async () => {
    const { prisma, create } = makePrisma({
      notificationTemplate: {
        findUnique: jest.fn().mockResolvedValue({
          code: 'ORDER_CONFIRMED',
          channel: 'ZNS',
          bodyTemplate: 'x',
          zaloTemplateId: 'zt-123',
        }),
      },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: null }) },
    });
    const sendTemplate = jest.fn();
    const analytics = makeAnalytics();
    await new NotificationsService(prisma, { sendTemplate } as unknown as ZnsClient, analytics).notify(
      'u1',
      'ORDER_CONFIRMED',
      {},
    );
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
    // Không có phone → nhánh ZNS không chạy → chỉ bắn notification_sent 1 lần (INAPP).
    expect(analytics.recordBestEffort).toHaveBeenCalledTimes(1);
    expect(analytics.recordBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({ props: expect.objectContaining({ channel: 'INAPP' }) }),
    );
  });

  it('ZNS gửi thất bại → log ZNS status FAILED kèm mã lỗi và lý do của Zalo', async () => {
    const { prisma, create } = makePrisma({
      notificationTemplate: {
        findUnique: jest.fn().mockResolvedValue({
          code: 'C',
          channel: 'ZNS',
          bodyTemplate: 'x',
          zaloTemplateId: 'zt',
        }),
      },
    });
    const failure = { ok: false, retryable: false, code: -124, reason: 'template not approved' };
    const zns = { sendTemplate: jest.fn().mockResolvedValue(failure) } as unknown as ZnsClient;
    const analytics = makeAnalytics();
    await new NotificationsService(prisma, zns, analytics).notify('u1', 'C', {});
    expect(create.mock.calls[1][0].data.status).toBe('FAILED');
    expect(create.mock.calls[1][0].data.error).toContain('-124');
    expect(create.mock.calls[1][0].data.error).toContain('template not approved');
    // Event notification_sent bắn cho ZNS vô điều kiện — status gửi thành công/thất bại đã nằm
    // trong NotificationLog.status riêng, không lẫn vào việc "event có xảy ra" hay không.
    expect(analytics.recordBestEffort).toHaveBeenCalledTimes(2);
    expect(analytics.recordBestEffort).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ props: expect.objectContaining({ channel: 'ZNS' }) }),
    );
  });
});

describe('NotificationsService.notify — gộp tin theo cửa sổ thời gian (dedupeWithinMs)', () => {
  const NOW = new Date('2026-10-17T10:00:00.000Z');
  beforeEach(() => jest.useFakeTimers().setSystemTime(NOW));
  afterEach(() => jest.useRealTimers());

  function build(seen: { id: string } | null, seenInTx: { id: string } | null = seen) {
    const findFirst = jest.fn().mockResolvedValue(seenInTx);
    const quickFindFirst = jest.fn().mockResolvedValue(seen);
    const create = jest.fn().mockResolvedValue({ id: 'log-1' });
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1), notificationLog: { findFirst, create } };
    const transaction = jest.fn((fn: (t: typeof tx) => unknown) => fn(tx));
    const templateFind = jest.fn().mockResolvedValue({ code: 'C', channel: 'INAPP', bodyTemplate: 'x', zaloTemplateId: null });
    const { prisma } = makePrisma({
      notificationTemplate: { findUnique: templateFind },
      notificationLog: { create: jest.fn(), findFirst: quickFindFirst, findMany: jest.fn(), updateMany: jest.fn() },
      $transaction: transaction,
    });
    const svc = new NotificationsService(prisma, { sendTemplate: jest.fn() } as unknown as ZnsClient, makeAnalytics());
    return { svc, findFirst, quickFindFirst, create, transaction, templateFind };
  }

  it('đã có tin cùng khoá trong cửa sổ → không ghi tin thứ hai', async () => {
    const { svc, quickFindFirst, create } = build({ id: 'old' });

    await svc.notify('u1', 'C', {}, { dedupeKey: 'post-activity:p1', dedupeWithinMs: 3_600_000 });

    expect(quickFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'u1',
          channel: 'INAPP',
          payload: { path: ['dedupeKey'], equals: 'post-activity:p1' },
          sentAt: { gte: new Date('2026-10-17T09:00:00.000Z') },
        }),
      }),
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('chưa có tin nào trong cửa sổ (tin cũ hơn cửa sổ không tính) → ghi tin mới kèm khoá', async () => {
    const { svc, create } = build(null);

    await svc.notify('u1', 'C', { a: 'b' }, { dedupeKey: 'post-activity:p1', dedupeWithinMs: 3_600_000 });

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 'u1', templateCode: 'C', channel: 'INAPP', payload: { body: 'x', data: { a: 'b' }, dedupeKey: 'post-activity:p1' } }),
    });
  });

  it('không có dedupeWithinMs → hành vi cũ: khoá chặn vĩnh viễn, không lọc theo thời gian', async () => {
    const { svc, findFirst } = build(null);

    await svc.notify('u1', 'C', {}, { dedupeKey: 'referral:abc' });

    expect(findFirst.mock.calls[0][0].where).not.toHaveProperty('sentAt');
  });

  it.each([0, -5, Number.NaN])('dedupeWithinMs = %s không phải cửa sổ hợp lệ → chặn vĩnh viễn như khi bỏ trống', async (ms) => {
    const { svc, quickFindFirst, findFirst } = build(null);

    await svc.notify('u1', 'C', {}, { dedupeKey: 'referral:abc', dedupeWithinMs: ms });

    expect(quickFindFirst.mock.calls[0][0].where).not.toHaveProperty('sentAt');
    expect(findFirst.mock.calls[0][0].where).not.toHaveProperty('sentAt');
  });

  it('đọc nhanh thấy tin trong cửa sổ → trả về luôn: không mở transaction, không khoá advisory, không tra template/khách', async () => {
    const { svc, transaction, templateFind, create } = build({ id: 'old' });

    await svc.notify('u1', 'C', {}, { dedupeKey: 'post-activity:p1', dedupeWithinMs: 3_600_000 });

    expect(transaction).not.toHaveBeenCalled();
    expect(templateFind).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('đọc nhanh chưa thấy nhưng lượt song song vừa ghi xong → kiểm lại trong transaction, vẫn không ghi hai tin', async () => {
    const { svc, transaction, create } = build(null, { id: 'just-written' });

    await svc.notify('u1', 'C', {}, { dedupeKey: 'post-activity:p1', dedupeWithinMs: 3_600_000 });

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
  });

  it('khoá vĩnh viễn (không cửa sổ) cũng đọc nhanh trước khi mở transaction', async () => {
    const { svc, transaction } = build({ id: 'old' });

    await svc.notify('u1', 'C', {}, { dedupeKey: 'referral:abc' });

    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('NotificationsService.notify — ZNS thử lại riêng khi tin trong app đã lưu (retryZns)', () => {
  function build(opts: { inAppSeen: boolean; znsSeen: boolean }) {
    const findFirst = jest.fn(async ({ where }: { where: { channel: string } }) =>
      where.channel === 'INAPP' ? (opts.inAppSeen ? { id: 'in-app' } : null) : opts.znsSeen ? { id: 'zns' } : null,
    );
    const create = jest.fn().mockResolvedValue({ id: 'log-1' });
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1), notificationLog: { findFirst, create } };
    const { prisma } = makePrisma({
      notificationTemplate: { findUnique: jest.fn().mockResolvedValue({ code: 'C', channel: 'INAPP', bodyTemplate: 'x', zaloTemplateId: null }) },
      notificationLog: { create, findFirst, findMany: jest.fn(), updateMany: jest.fn() },
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    });
    const sendTemplate = jest.fn().mockResolvedValue({ ok: true });
    const svc = new NotificationsService(prisma, { sendTemplate } as unknown as ZnsClient, makeAnalytics());
    return { svc, create, sendTemplate };
  }
  const opts = { dedupeKey: 'tier-drop:x', znsTemplateId: '123', retryZns: true };

  it('tin trong app đã có, ZNS chưa có log: không lưu thêm tin trong app, gửi ZNS kèm khoá', async () => {
    const { svc, create, sendTemplate } = build({ inAppSeen: true, znsSeen: false });
    await svc.notify('u1', 'C', { a: 'b' }, opts);
    expect(sendTemplate).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].data).toMatchObject({ channel: 'ZNS', payload: { data: { a: 'b' }, dedupeKey: 'tier-drop:x' } });
  });

  it('cả tin trong app lẫn ZNS đã có: không làm gì', async () => {
    const { svc, create, sendTemplate } = build({ inAppSeen: true, znsSeen: true });
    await svc.notify('u1', 'C', {}, opts);
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('không bật retryZns: tin trong app đã có thì dừng hẳn như cũ, không gửi ZNS', async () => {
    const { svc, create, sendTemplate } = build({ inAppSeen: true, znsSeen: false });
    await svc.notify('u1', 'C', {}, { dedupeKey: 'tier-drop:x', znsTemplateId: '123' });
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it('lần đầu (chưa có gì): lưu tin trong app rồi gửi ZNS, cả hai kèm khoá', async () => {
    const { svc, create, sendTemplate } = build({ inAppSeen: false, znsSeen: false });
    await svc.notify('u1', 'C', {}, opts);
    expect(create.mock.calls.map((c) => c[0].data.channel)).toEqual(['INAPP', 'ZNS']);
    expect(sendTemplate).toHaveBeenCalledTimes(1);
  });
});

describe('NotificationsService.notifySafe', () => {
  afterEach(() => jest.restoreAllMocks());

  function build(over: Record<string, unknown> = {}) {
    const { prisma, create } = makePrisma(over);
    const svc = new NotificationsService(prisma, { sendTemplate: jest.fn() } as unknown as ZnsClient, makeAnalytics());
    return { svc, create };
  }

  it('gửi bình thường → trả true, ghi một log INAPP, không log lỗi, không báo Sentry', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    (captureServerError as jest.Mock).mockClear();
    const { svc, create } = build();
    await expect(svc.notifySafe('u1', 'ORDER_CONFIRMED', { order_code: 'T1' })).resolves.toBe(true);
    expect(create).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it('chuyển nguyên opts cho notify (dedupeKey chặn lần hai, vẫn trả true)', async () => {
    const { svc } = build();
    const notify = jest.spyOn(svc, 'notify').mockResolvedValue(undefined);
    await svc.notifySafe('u1', 'ORDER_DELIVERED', { order_code: 'T1' }, { dedupeKey: 'order-delivered:T1' });
    expect(notify).toHaveBeenCalledWith('u1', 'ORDER_DELIVERED', { order_code: 'T1' }, { dedupeKey: 'order-delivered:T1' });
  });

  it('notify ném (DB lỗi) → không ném, log error có mã mẫu + userId + ngữ cảnh, báo Sentry, trả false', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    (captureServerError as jest.Mock).mockClear();
    const boom = new Error('connection pool timeout');
    const { svc } = build({ notificationTemplate: { findUnique: jest.fn().mockRejectedValue(boom) } });
    await expect(svc.notifySafe('u1', 'REFUND_COMPLETED', { order_code: 'T1' }, undefined, 'order=T1')).resolves.toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    const line = String(error.mock.calls[0]![0]);
    expect(line).toContain('REFUND_COMPLETED');
    expect(line).toContain('u1');
    expect(line).toContain('order=T1');
    expect(line).toContain('connection pool timeout');
    expect(captureServerError).toHaveBeenCalledWith(boom);
  });

  it('lỗi không phải Error vẫn không ném', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const { svc } = build();
    jest.spyOn(svc, 'notify').mockRejectedValue('chuỗi lạ');
    await expect(svc.notifySafe('u1', 'X', {})).resolves.toBe(false);
  });
});

describe('NotificationsService.notify: ZNS chỉ nhận biến mẫu có khai báo (W295)', () => {
  const run = async (bodyTemplate: string, code: string) => {
    const { prisma } = makePrisma({
      user: { findUnique: jest.fn().mockResolvedValue({ phone: '0900000000', notifyPromo: true, notifyGarden: true, notifySocial: true, isBlocked: false }) },
      notificationTemplate: {
        findUnique: jest.fn().mockResolvedValue({ code, channel: 'ZNS', bodyTemplate, zaloTemplateId: 'zt-cart' }),
      },
    });
    const sendTemplate = jest.fn().mockResolvedValue({ ok: true });
    await new NotificationsService(prisma, { sendTemplate } as unknown as ZnsClient, makeAnalytics()).notify('u1', code, {
      item_count: '2',
      product: 'Nước rửa chén',
      urgency: ' Hoàn tất đơn hôm nay nhé.',
    });
    return sendTemplate;
  };

  it('mẫu KHÔNG có {{urgency}}: ZNS không nhận khoá urgency (Zalo có thể từ chối khoá lạ)', async () => {
    const send = await run('Bạn còn {{item_count}} món ({{product}}) trong giỏ.', 'W295_NO_URGENCY');
    expect(send).toHaveBeenCalledWith('0900000000', 'zt-cart', { item_count: '2', product: 'Nước rửa chén' });
  });

  it('mẫu CÓ {{urgency}}: ZNS nhận đủ khoá như tin trong app', async () => {
    const send = await run('Bạn còn {{item_count}} món ({{product}}) trong giỏ.{{urgency}}', 'W295_WITH_URGENCY');
    expect(send).toHaveBeenCalledWith('0900000000', 'zt-cart', { item_count: '2', product: 'Nước rửa chén', urgency: ' Hoàn tất đơn hôm nay nhé.' });
  });
});
