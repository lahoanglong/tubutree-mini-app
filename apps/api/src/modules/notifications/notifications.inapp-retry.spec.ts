import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { NotificationsService, INAPP_RETRY_JOB, INAPP_RETRY_JOB_OPTIONS, type InAppRetryJobData } from './notifications.service';
import { InAppRetryProcessor, NotificationsProcessor } from './notifications.processor';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';

jest.mock('../../config/sentry', () => ({ captureServerError: jest.fn() }));
const { captureServerError } = require('../../config/sentry') as { captureServerError: jest.Mock };

const KEY = 'invoice-issued:o1';

function setup(opts: { add?: jest.Mock | null } = {}) {
  const prisma = {} as PrismaService;
  const analytics = { recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService;
  const add = opts.add === undefined ? jest.fn().mockResolvedValue({}) : opts.add;
  const znsAdd = jest.fn().mockResolvedValue({});
  // Hàng ZNS (tham số thứ 4) tách khỏi hàng thử lại tin trong app (tham số thứ 6): job thử lại không được vào hàng ZNS.
  const svc = new NotificationsService(prisma, {} as ZnsClient, analytics, { add: znsAdd } as never, undefined, add ? ({ add } as never) : undefined);
  const notify = jest.spyOn(svc, 'notify');
  const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  return { svc, notify, add, znsAdd, error, warn };
}

afterEach(() => {
  jest.restoreAllMocks();
  captureServerError.mockClear();
});

describe('NotificationsService.notifyWithRetry: tin phụ sau thao tác đã xong không được mất im lặng', () => {
  it('gửi được ngay → SENT, gọi notify với dedupeKey, không xếp hàng', async () => {
    const { svc, notify, add } = setup();
    notify.mockResolvedValue(undefined);
    await expect(svc.notifyWithRetry('u1', 'INVOICE_ISSUED', { order_code: 'T1' }, { dedupeKey: KEY }, 'order=T1')).resolves.toBe('SENT');
    expect(notify).toHaveBeenCalledWith('u1', 'INVOICE_ISSUED', { order_code: 'T1' }, { dedupeKey: KEY });
    expect(add).not.toHaveBeenCalled();
  });

  it('lỗi tạm thời (DB chập chờn) → xếp job thử lại cùng dedupeKey, không ném, ghi warn', async () => {
    const { svc, notify, add, znsAdd, warn } = setup();
    notify.mockRejectedValue(new Error('Connection terminated unexpectedly'));
    await expect(svc.notifyWithRetry('u1', 'INVOICE_ISSUED', { order_code: 'T1' }, { dedupeKey: KEY }, 'order=T1')).resolves.toBe('QUEUED');
    expect(add).toHaveBeenCalledWith(
      INAPP_RETRY_JOB,
      { userId: 'u1', templateCode: 'INVOICE_ISSUED', data: { order_code: 'T1' }, dedupeKey: KEY, context: 'order=T1' },
      INAPP_RETRY_JOB_OPTIONS,
    );
    expect(znsAdd).not.toHaveBeenCalled();
    expect(INAPP_RETRY_JOB_OPTIONS.attempts).toBeGreaterThanOrEqual(5);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('order=T1'));
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it('C-T4-MASK-FOLLOW 6: tin gửi khách có chữ tự do mang SĐT → job vào BullMQ (Redis) đã che SĐT, không nằm thô trong hàng đợi; tin vận hành giữ nguyên', async () => {
    const { svc, notify, add } = setup();
    notify.mockRejectedValue(new Error('db down'));
    await svc.notifyWithRetry('u1', 'RETURN_REJECTED', { order_code: 'T1', reason: 'gọi 0900000000 nhé' }, { dedupeKey: KEY });
    const job = add!.mock.calls[0]![1] as InAppRetryJobData;
    expect(job.data.reason).not.toContain('0900000000');
    expect(job.data.reason).toContain('000');
    expect(job.data.order_code).toBe('T1');

    add!.mockClear();
    await svc.notifyWithRetry('admin1', 'OPS_PANCAKE_ALERT', { reason: 'khách 0900000000' }, { dedupeKey: 'ops:1' });
    expect((add!.mock.calls[0]![1] as InAppRetryJobData).data.reason).toBe('khách 0900000000');
  });

  it('xếp hàng cũng lỗi (Redis) → LOST: ghi error kèm ngữ cảnh và báo Sentry, vẫn không ném', async () => {
    const { svc, notify, error } = setup({ add: jest.fn().mockRejectedValue(new Error('redis down')) });
    notify.mockRejectedValue(new Error('db down'));
    await expect(svc.notifyWithRetry('u1', 'INVOICE_ISSUED', { order_code: 'T1' }, { dedupeKey: KEY }, 'order=T1')).resolves.toBe('LOST');
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/INVOICE_ISSUED.*order=T1.*db down/));
    expect(captureServerError).toHaveBeenCalledTimes(1);
  });

  it('không có hàng đợi (khởi tạo trực tiếp) → LOST, ghi error và báo Sentry', async () => {
    const { svc, notify, error } = setup({ add: null });
    notify.mockRejectedValue(new Error('db down'));
    await expect(svc.notifyWithRetry('u1', 'INVOICE_ISSUED', { order_code: 'T1' }, { dedupeKey: KEY })).resolves.toBe('LOST');
    expect(error).toHaveBeenCalled();
    expect(captureServerError).toHaveBeenCalledTimes(1);
  });
});

describe('InAppRetryProcessor: hàng riêng của job inapp-retry', () => {
  it('xử lý job bằng notify cùng dedupeKey, ném khi lỗi để BullMQ thử lại', async () => {
    const notify = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('db down'));
    const processor = new InAppRetryProcessor({ notify } as unknown as NotificationsService);
    const data: InAppRetryJobData = { userId: 'u1', templateCode: 'INVOICE_ISSUED', data: {}, dedupeKey: KEY };
    const job = { name: INAPP_RETRY_JOB, data, opts: { attempts: 6 }, attemptsMade: 0 } as unknown as Job<InAppRetryJobData>;
    await expect(processor.process(job)).resolves.toBeUndefined();
    expect(notify).toHaveBeenCalledWith('u1', 'INVOICE_ISSUED', {}, { dedupeKey: KEY });
    await expect(processor.process(job)).rejects.toThrow('db down');
  });
});

describe('NotificationsProcessor: job inapp-retry cũ còn nằm trong hàng notifications lúc deploy', () => {
  const DATA: InAppRetryJobData = { userId: 'u1', templateCode: 'INVOICE_ISSUED', data: { order_code: 'T1' }, dedupeKey: KEY, context: 'order=T1' };

  function run(notifyImpl: jest.Mock, attemptsMade = 0) {
    const notifications = { notify: notifyImpl, quietDelayMs: jest.fn().mockResolvedValue(3_600_000), deliverZns: jest.fn() };
    const processor = new NotificationsProcessor(notifications as unknown as NotificationsService);
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const job = { name: INAPP_RETRY_JOB, data: DATA, opts: { attempts: 6 }, attemptsMade, moveToDelayed: jest.fn() };
    return { result: processor.process(job as unknown as Job<InAppRetryJobData>), notifications, error, job };
  }

  it('gửi lại bằng notify cùng dedupeKey (lượt trước đã ghi thì notify tự bỏ qua); không dời theo giờ yên tĩnh ZNS', async () => {
    const { result, notifications, job } = run(jest.fn().mockResolvedValue(undefined));
    await expect(result).resolves.toBeUndefined();
    expect(notifications.notify).toHaveBeenCalledWith('u1', 'INVOICE_ISSUED', { order_code: 'T1' }, { dedupeKey: KEY });
    expect(notifications.quietDelayMs).not.toHaveBeenCalled();
    expect(notifications.deliverZns).not.toHaveBeenCalled();
    expect(job.moveToDelayed).not.toHaveBeenCalled();
  });

  it('còn lượt → ném để BullMQ thử lại, chưa ghi error', async () => {
    const { result, error } = run(jest.fn().mockRejectedValue(new Error('db down')), 0);
    await expect(result).rejects.toThrow('db down');
    expect(error).not.toHaveBeenCalled();
  });

  it('lượt cuối vẫn lỗi → ghi error THẤT BẠI kèm ngữ cảnh và báo Sentry', async () => {
    const { result, error } = run(jest.fn().mockRejectedValue(new Error('db down')), 5);
    await expect(result).rejects.toThrow('db down');
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/INVOICE_ISSUED.*order=T1.*THẤT BẠI sau 6 lượt/));
    expect(captureServerError).toHaveBeenCalledTimes(1);
  });
});

describe('inAppOnly đi theo đường thử lại (w76-03: tin quà thiện chí không bao giờ thành ZNS)', () => {
  it('notifyWithRetry chuyển inAppOnly xuống notify, và vào job thử lại khi lỗi', async () => {
    const { svc, notify, add } = setup();
    notify.mockRejectedValueOnce(new Error('db down'));
    await expect(svc.notifyWithRetry('u1', 'GOODWILL_WALLET_CREDITED', { amount: '50.000đ', order_note: '' }, { dedupeKey: 'goodwill:g1', inAppOnly: true }, 'goodwill=g1')).resolves.toBe('QUEUED');
    expect(notify).toHaveBeenCalledWith('u1', 'GOODWILL_WALLET_CREDITED', { amount: '50.000đ', order_note: '' }, { dedupeKey: 'goodwill:g1', inAppOnly: true });
    expect(add).toHaveBeenCalledWith(
      INAPP_RETRY_JOB,
      { userId: 'u1', templateCode: 'GOODWILL_WALLET_CREDITED', data: { amount: '50.000đ', order_note: '' }, dedupeKey: 'goodwill:g1', context: 'goodwill=g1', inAppOnly: true },
      INAPP_RETRY_JOB_OPTIONS,
    );
  });

  it('job thử lại mang inAppOnly: notify nhận inAppOnly; job cũ không mang trường này thì như trước', async () => {
    const notify = jest.fn().mockResolvedValue(undefined);
    const processor = new InAppRetryProcessor({ notify } as unknown as NotificationsService);
    const base = { userId: 'u1', templateCode: 'GOODWILL_POINTS_CREDITED', data: { points: '1.000', order_note: '' }, dedupeKey: 'goodwill:g2' };
    await processor.process({ name: INAPP_RETRY_JOB, data: { ...base, inAppOnly: true }, opts: { attempts: 6 }, attemptsMade: 0 } as unknown as Job<InAppRetryJobData>);
    await processor.process({ name: INAPP_RETRY_JOB, data: base, opts: { attempts: 6 }, attemptsMade: 0 } as unknown as Job<InAppRetryJobData>);
    expect(notify.mock.calls[0]![3]).toEqual({ dedupeKey: 'goodwill:g2', inAppOnly: true });
    expect(notify.mock.calls[1]![3]).toEqual({ dedupeKey: 'goodwill:g2' });
  });
});

describe('NotificationsService.renderBody: lời tin cho kênh ngoài app nơi gọi tự gửi (Zalo OA)', () => {
  it('dựng như tin trong app; thiếu mẫu thì null (không gửi câu mặc định ra ngoài app)', async () => {
    const findUnique = jest.fn(async ({ where }: { where: { code: string } }) =>
      where.code === 'GOODWILL_WALLET_CREDITED' ? { code: where.code, channel: 'INAPP', zaloTemplateId: null, bodyTemplate: 'Tặng {{amount}} vào Ví Tubu{{order_note}}.' } : null,
    );
    const prisma = { notificationTemplate: { findUnique } } as unknown as PrismaService;
    const svc = new NotificationsService(prisma, {} as ZnsClient, { recordBestEffort: jest.fn() } as unknown as AnalyticsEventsService);
    await expect(svc.renderBody('GOODWILL_WALLET_CREDITED', { amount: '50.000đ', order_note: ' cho đơn TB1' })).resolves.toBe('Tặng 50.000đ vào Ví Tubu cho đơn TB1.');
    await expect(svc.renderBody('GOODWILL_MISSING_X', {})).resolves.toBeNull();
  });
});

describe('C-T-ZALOPAY-NOTIFY-RETRY-2: job thử lại của tin gắn đơn đọc lại trạng thái đơn trước khi gửi', () => {
  it('notifyWithRetry với orderId đưa orderId vào job thử lại; không có orderId thì job không mang trường này', async () => {
    const { svc, notify, add } = setup();
    notify.mockRejectedValue(new Error('db down'));
    await svc.notifyWithRetry('u1', 'ORDER_CONFIRMED', { order_code: 'T1' }, { dedupeKey: 'ORDER_CONFIRMED:o1', orderId: 'o1' }, 'order=T1');
    expect(add).toHaveBeenLastCalledWith(INAPP_RETRY_JOB, expect.objectContaining({ orderId: 'o1' }), INAPP_RETRY_JOB_OPTIONS);
    await svc.notifyWithRetry('u1', 'INVOICE_ISSUED', { order_code: 'T1' }, { dedupeKey: KEY });
    expect(add!.mock.calls[1][1]).not.toHaveProperty('orderId');
  });

  const JOB: InAppRetryJobData = { userId: 'u1', templateCode: 'ORDER_CONFIRMED', data: { order_code: 'T1' }, dedupeKey: 'ORDER_CONFIRMED:o1', orderId: 'o1' };
  it.each(['CANCELLED', 'RETURNED'])('đơn đã %s ngay lúc thử lại → bỏ qua, không gửi "đã xác nhận"', async (status) => {
    const { svc, notify } = setup();
    (svc as unknown as { prisma: unknown }).prisma = { order: { findUnique: jest.fn().mockResolvedValue({ status }) } };
    notify.mockResolvedValue(undefined);
    const processor = new InAppRetryProcessor(svc);
    await expect(processor.process({ name: INAPP_RETRY_JOB, data: JOB, opts: { attempts: 6 }, attemptsMade: 1 } as unknown as Job<InAppRetryJobData>)).resolves.toBeUndefined();
    expect(notify).not.toHaveBeenCalled();
  });

  it('đọc đơn ném ở lượt cuối (attemptsMade=5, attempts=6) → ghi error + Sentry và ném lại; không gửi tin', async () => {
    const { svc, notify } = setup();
    const boom = new Error('db down');
    (svc as unknown as { prisma: unknown }).prisma = { order: { findUnique: jest.fn().mockRejectedValue(boom) } };
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    captureServerError.mockClear();
    const processor = new InAppRetryProcessor(svc);
    await expect(processor.process({ name: INAPP_RETRY_JOB, data: JOB, opts: { attempts: 6 }, attemptsMade: 5 } as unknown as Job<InAppRetryJobData>)).rejects.toBe(boom);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/ORDER_CONFIRMED.*THẤT BẠI sau 6 lượt/));
    expect(captureServerError).toHaveBeenCalledTimes(1);
    expect(captureServerError).toHaveBeenCalledWith(boom);
    expect(notify).not.toHaveBeenCalled();
  });

  it('đọc đơn ném khi còn lượt → chỉ ném lại cho BullMQ, chưa ghi error/Sentry', async () => {
    const { svc } = setup();
    (svc as unknown as { prisma: unknown }).prisma = { order: { findUnique: jest.fn().mockRejectedValue(new Error('db down')) } };
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    captureServerError.mockClear();
    const processor = new InAppRetryProcessor(svc);
    await expect(processor.process({ name: INAPP_RETRY_JOB, data: JOB, opts: { attempts: 6 }, attemptsMade: 1 } as unknown as Job<InAppRetryJobData>)).rejects.toThrow('db down');
    expect(error).not.toHaveBeenCalled();
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it.each(['CONFIRMED', 'PACKED'])('đơn còn %s → vẫn gửi như cũ', async (status) => {
    const { svc, notify } = setup();
    (svc as unknown as { prisma: unknown }).prisma = { order: { findUnique: jest.fn().mockResolvedValue({ status }) } };
    notify.mockResolvedValue(undefined);
    const processor = new InAppRetryProcessor(svc);
    await processor.process({ name: INAPP_RETRY_JOB, data: JOB, opts: { attempts: 6 }, attemptsMade: 1 } as unknown as Job<InAppRetryJobData>);
    expect(notify).toHaveBeenCalledWith('u1', 'ORDER_CONFIRMED', { order_code: 'T1' }, { dedupeKey: 'ORDER_CONFIRMED:o1' });
  });

  it('job không mang orderId (tin cũ) → không đọc đơn, gửi như trước', async () => {
    const { svc, notify } = setup();
    const findUnique = jest.fn();
    (svc as unknown as { prisma: unknown }).prisma = { order: { findUnique } };
    notify.mockResolvedValue(undefined);
    const processor = new InAppRetryProcessor(svc);
    await processor.process({ name: INAPP_RETRY_JOB, data: { ...JOB, orderId: undefined }, opts: { attempts: 6 }, attemptsMade: 1 } as unknown as Job<InAppRetryJobData>);
    expect(findUnique).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
  });
});
