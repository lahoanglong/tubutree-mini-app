import { Logger } from '@nestjs/common';
import { setCronRunSink, type CronRunReport } from '../../../common/cron-run/track-cron';
import { ORDER_CONFIRM_EMAIL_TEMPLATE } from '../../notifications/order-email/order-confirm-email';
import {
  MSS_EMAIL_AFTER_ZNS_WINDOW_MS,
  MSS_EMAIL_IN_APP_RESCUE_AFTER_MS,
  MSS_ORDER_EVENTS_RECONCILE_CRON,
  MSS_ORDER_EVENTS_SWEEP_CRON,
  MSS_SWEEP_GRACE_MS,
  MssOrderEventReconcileService,
} from './mss-order-events.reconcile';
import { MSS_CLAIM_STALE_MS, MSS_FALLBACK_ZNS_GRACE_MS, MSS_RESULT_RECONCILE_AFTER_MS, MSS_RESULT_STUCK_GRACE_MS } from './mss-order-event-types';

const NOW = Date.parse('2026-12-07T03:00:00.000Z');

type Opts = {
  configured?: boolean;
  due?: string[];
  unsettled?: string[];
  stuck?: string[];
  reconcileRows?: { eventId: string; orderCode: string; eventType: string; expiresAt: Date }[];
  deliver?: Record<string, string>;
  fallbackResult?: Record<string, string | null>;
  rawRows?: { id: string }[];
  email?: { enabled?: boolean; ready?: boolean; sent?: Record<string, string> } | null;
};

function setup(o: Opts = {}) {
  const queue: unknown[][] = [(o.due ?? []).map((eventId) => ({ eventId })), (o.unsettled ?? []).map((eventId) => ({ eventId }))];
  const findMany = jest.fn(async () => queue.shift() ?? []);
  const queryRaw = jest.fn(async () => o.rawRows ?? []);
  const prisma = { mssOrderEventOutbox: { findMany }, $queryRaw: queryRaw };
  const flags = { configured: jest.fn(() => o.configured ?? true) };
  const sender = {
    deliver: jest.fn(async (id: string) => o.deliver?.[id] ?? 'RESULT_SENT'),
    applyResult: jest.fn(async () => 'applied'),
    reconcileOne: jest.fn(async () => 'applied'),
  };
  const fallback = { run: jest.fn(async (id: string) => (o.fallbackResult && id in o.fallbackResult ? o.fallbackResult[id] : 'IN_APP_ONLY')) };
  const email =
    o.email === null || o.email === undefined
      ? undefined
      : {
          enabled: jest.fn(async () => o.email!.enabled ?? true),
          ready: jest.fn(() => o.email!.ready ?? true),
          sendForEvent: jest.fn(async (id: string) => o.email!.sent?.[id] ?? 'SENT'),
        };
  const svc = new MssOrderEventReconcileService(prisma as never, flags as never, sender as never, fallback as never, email as never);
  return { svc, findMany, queryRaw, flags, sender, fallback, email };
}

const flat = (v: unknown): unknown[] => (v && typeof v === 'object' && 'values' in (v as object) ? (v as { values: unknown[] }).values.flatMap(flat) : [v]);

let errorSpy: jest.SpyInstance;
let logSpy: jest.SpyInstance;
beforeEach(() => {
  errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  errorSpy.mockRestore();
  logSpy.mockRestore();
  jest.restoreAllMocks();
});

describe('MssOrderEventReconcileService.sweepOnce: quét bù dòng mất job và đường lui dở', () => {
  it('nhịp cron: quét mỗi 5 phút, đối soát mỗi 10 phút, lệch giây để không đụng nhau', () => {
    expect(MSS_ORDER_EVENTS_SWEEP_CRON).toBe('30 */5 * * * *');
    expect(MSS_ORDER_EVENTS_RECONCILE_CRON).toBe('45 */10 * * * *');
    expect(MSS_SWEEP_GRACE_MS).toBe(60_000);
  });

  it('chọn đúng hai loại dòng: PENDING tới hạn quá 60 giây, SENDING quá hạn nhận (2 phút); cũ nhất trước, lô 50, chỉ cột eventId', async () => {
    const { svc, findMany } = setup();
    await svc.sweepOnce(NOW);
    expect(findMany.mock.calls[0]).toEqual([
      {
        where: {
          OR: [
            { status: 'PENDING', nextAttemptAt: { lte: new Date(NOW - MSS_SWEEP_GRACE_MS) } },
            { status: 'SENDING', claimedAt: { lt: new Date(NOW - MSS_CLAIM_STALE_MS) } },
          ],
        },
        select: { eventId: true },
        orderBy: { nextAttemptAt: 'asc' },
        take: 50,
      },
    ]);
  });

  it('chọn dòng cần đường lui: đúng sáu trạng thái kết thúc không gửi được, chưa có fallbackAt; cũ nhất trước, lô 50', async () => {
    const { svc, findMany } = setup();
    await svc.sweepOnce(NOW);
    expect(findMany.mock.calls[1]).toEqual([
      {
        where: { status: { in: ['RESULT_SKIPPED', 'RESULT_FAILED', 'RESULT_UNKNOWN', 'DEAD', 'EXPIRED', 'CANCELLED'] }, fallbackAt: null },
        select: { eventId: true },
        orderBy: { updatedAt: 'asc' },
        take: 50,
      },
    ]);
  });

  it('gửi từng dòng đúng cổng worker (sender.deliver); đếm trừ dòng không nhận được (not_claimable) và không còn (not_found)', async () => {
    const { svc, sender } = setup({ due: ['a', 'b', 'c', 'd'], deliver: { b: 'not_claimable', c: 'not_found', d: 'DELIVERED' } });
    const r = await svc.sweepOnce(NOW);
    expect(sender.deliver.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c', 'd']);
    expect(r.delivered).toBe(2);
  });

  it('chạy đường lui cho từng dòng chưa chốt; chỉ đếm dòng có kết quả (null = bên khác đã nhận phần việc)', async () => {
    const { svc, fallback } = setup({ unsettled: ['x', 'y', 'z'], fallbackResult: { y: null } });
    const r = await svc.sweepOnce(NOW);
    expect(fallback.run.mock.calls.map((c) => c[0])).toEqual(['x', 'y', 'z']);
    expect(r).toEqual({ delivered: 0, fallbacks: 2 });
  });

  it('không có gì để làm: không gọi sender, không gọi đường lui, không ghi log', async () => {
    const { svc, sender, fallback } = setup();
    await expect(svc.sweepOnce(NOW)).resolves.toEqual({ delivered: 0, fallbacks: 0 });
    expect(sender.deliver).not.toHaveBeenCalled();
    expect(fallback.run).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('có việc thì ghi một dòng log tóm tắt chỉ có số đếm (không mã đơn, không SĐT)', async () => {
    const { svc } = setup({ due: ['a'], unsettled: ['b'] });
    await svc.sweepOnce(NOW);
    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(String(logSpy.mock.calls[0]![0])).toBe('Quét bù tin đơn MSS: gửi lại 1, đường lui 1, email 0.');
  });

  it('hết ngân sách 2 phút giữa lượt: dừng gửi dòng còn lại (không giữ cron lượt kế)', async () => {
    const { svc, sender } = setup({ due: ['a', 'b', 'c'] });
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValueOnce(1_000).mockReturnValueOnce(1_000).mockReturnValue(1_000 + 120_001);
    await svc.sweepOnce(NOW);
    expect(sender.deliver.mock.calls.map((c) => c[0])).toEqual(['a']);
  });

  it('sau quét có chạy email bù (cùng mốc giờ)', async () => {
    const { svc, email, queryRaw } = setup({ email: { ready: true }, rawRows: [{ id: 'row-1' }] });
    await svc.sweepOnce(NOW);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(email!.sendForEvent).toHaveBeenCalledWith('row-1', NOW);
  });
});

describe('MssOrderEventReconcileService.settleStuckOnce: dòng MSS đã nhận mà quá hạn sống 2 giờ vẫn chưa có kết quả', () => {
  it('chọn DELIVERED có expiresAt cũ hơn 2 giờ; cũ nhất trước; lô 50', async () => {
    const { svc, findMany } = setup();
    findMany.mockResolvedValueOnce([]);
    await svc.settleStuckOnce(NOW);
    expect(findMany).toHaveBeenCalledWith({
      where: { status: 'DELIVERED', expiresAt: { lt: new Date(NOW - MSS_RESULT_STUCK_GRACE_MS) } },
      select: { eventId: true },
      orderBy: { expiresAt: 'asc' },
      take: 50,
    });
    expect(MSS_RESULT_STUCK_GRACE_MS).toBe(2 * 3_600_000);
  });

  it('chốt "không rõ" (chỉ tin trong app, không ZNS vì MSS có thể đã gửi): applyResult(unknown, stuck, reconcile), không gọi MSS; đếm dòng applied', async () => {
    const { svc, findMany, sender } = setup();
    findMany.mockReset();
    findMany.mockResolvedValueOnce([{ eventId: 'a' }, { eventId: 'b' }, { eventId: 'c' }]);
    sender.applyResult.mockResolvedValueOnce('applied').mockResolvedValueOnce('noop').mockResolvedValueOnce('applied');
    await expect(svc.settleStuckOnce(NOW)).resolves.toBe(2);
    expect(sender.applyResult.mock.calls).toEqual([
      ['a', {}, 'unknown', 'stuck', 'reconcile'],
      ['b', {}, 'unknown', 'stuck', 'reconcile'],
      ['c', {}, 'unknown', 'stuck', 'reconcile'],
    ]);
    expect(sender.reconcileOne).not.toHaveBeenCalled();
    expect(sender.deliver).not.toHaveBeenCalled();
  });
});

describe('MssOrderEventReconcileService.reconcileOnce: hỏi MSS kết quả của dòng đã giao quá 15 phút chưa có callback', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((eventId) => ({ eventId, orderCode: `TUBU-${eventId}`, eventType: 'order.created', expiresAt: new Date(NOW + 1000) }));

  it('chọn DELIVERED có deliveredAt cũ hơn 15 phút; cũ nhất trước; lô 50; mang đủ trường sender cần', async () => {
    const { svc, findMany } = setup();
    findMany.mockReset();
    findMany.mockResolvedValueOnce([]);
    await svc.reconcileOnce(NOW);
    expect(findMany).toHaveBeenCalledWith({
      where: { status: 'DELIVERED', deliveredAt: { lt: new Date(NOW - MSS_RESULT_RECONCILE_AFTER_MS) } },
      select: { eventId: true, orderCode: true, eventType: true, expiresAt: true },
      orderBy: { deliveredAt: 'asc' },
      take: 50,
    });
    expect(MSS_RESULT_RECONCILE_AFTER_MS).toBe(15 * 60_000);
  });

  it('đếm applied, stuck, requeued; không đếm still_open và error', async () => {
    const { svc, findMany, sender } = setup();
    findMany.mockReset();
    findMany.mockResolvedValueOnce(rows);
    for (const r of ['applied', 'still_open', 'stuck', 'error', 'requeued']) sender.reconcileOne.mockResolvedValueOnce(r);
    await expect(svc.reconcileOnce(NOW)).resolves.toBe(3);
    expect(sender.reconcileOne.mock.calls.map((c) => (c as unknown as [{ eventId: string }])[0].eventId)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('hết ngân sách 2 phút: dừng hỏi MSS ở dòng kế (MSS treo không giữ cron lượt sau)', async () => {
    const { svc, findMany, sender } = setup();
    findMany.mockReset();
    findMany.mockResolvedValueOnce(rows);
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValueOnce(1_000).mockReturnValueOnce(1_000).mockReturnValue(1_000 + 120_001);
    await svc.reconcileOnce(NOW);
    expect(sender.reconcileOne).toHaveBeenCalledTimes(1);
  });
});

describe('MssOrderEventReconcileService.emailRescueOnce: email xác nhận đơn gửi bù khi tin Zalo không tới khách', () => {
  it('chưa nối OrderConfirmEmailService (test/tắt module) → 0, không truy vấn', async () => {
    const { svc, queryRaw } = setup({ email: null });
    await expect(svc.emailRescueOnce(NOW)).resolves.toBe(0);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('cờ email đường lui tắt → 0, không truy vấn, không gửi', async () => {
    const { svc, queryRaw, email } = setup({ email: { enabled: false, ready: true }, rawRows: [{ id: 'r1' }] });
    await expect(svc.emailRescueOnce(NOW)).resolves.toBe(0);
    expect(queryRaw).not.toHaveBeenCalled();
    expect(email!.sendForEvent).not.toHaveBeenCalled();
  });

  it('SMTP chưa sẵn sàng → 0, không chạy câu chọn (dòng chưa gửi được không chiếm chỗ)', async () => {
    const { svc, queryRaw, email } = setup({ email: { enabled: true, ready: false }, rawRows: [{ id: 'r1' }] });
    await expect(svc.emailRescueOnce(NOW)).resolves.toBe(0);
    expect(queryRaw).not.toHaveBeenCalled();
    expect(email!.sendForEvent).not.toHaveBeenCalled();
  });

  it('gửi từng dòng được chọn theo id dòng outbox và mốc giờ; chỉ đếm SENT (bị từ chối/lỗi/đã gửi rồi thì không)', async () => {
    const { svc, email } = setup({
      email: { sent: { r2: 'SKIPPED', r3: 'FAILED', r4: 'DUPLICATE' } },
      rawRows: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }, { id: 'r4' }, { id: 'r5' }],
    });
    await expect(svc.emailRescueOnce(NOW)).resolves.toBe(2);
    expect(email!.sendForEvent.mock.calls).toEqual([
      ['r1', NOW],
      ['r2', NOW],
      ['r3', NOW],
      ['r4', NOW],
      ['r5', NOW],
    ]);
  });

  it('câu chọn: chỉ dòng người mua, chỉ tin đặt đơn/đã nhận tiền, đơn còn hành trình, đã bỏ trạng thái MSS có thể đã gửi Zalo, lô 50', async () => {
    const { svc, queryRaw } = setup({ email: {} });
    await svc.emailRescueOnce(NOW);
    const call = queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    const text = call[0].join('?').replace(/\s+/g, ' ');
    const values = call.slice(1).flatMap(flat);

    expect(text).toContain(`o."recipientRole" = 'buyer'`);
    expect(text).toContain('ORDER BY o."fallbackAt" ASC');
    expect(text).toContain('NOT EXISTS ( SELECT 1 FROM "mss_order_event_outbox" s');
    expect(text).toContain(`s."recipientRole" = 'buyer'`);
    expect(text).toContain(`e."channel" = 'EMAIL'`);
    // các nhánh chọn: tin Zalo MSS không tới khách (bỏ qua không phải do bị thay, hỏng, chết, hết hạn/mất), rồi đường lui ZNS lỗi hẳn hoặc chỉ trong app đã chốt
    for (const fragment of [
      `o."status" = 'RESULT_FAILED'`,
      `o."status" = 'RESULT_SKIPPED' AND (o."resultReason" IS NULL OR o."resultReason" NOT IN (?))`,
      `o."status" = 'DEAD' AND o."resultReason" IS DISTINCT FROM 'event_id_reused'`,
      `o."status" = 'EXPIRED' AND (o."resultReason" = 'mss_lost'`,
      `o."fallbackAt" >= (?::timestamptz AT TIME ZONE 'UTC')`,
      `o."expiresAt" >= (?::timestamptz AT TIME ZONE 'UTC')`,
      `o."fallbackAt" <= (?::timestamptz AT TIME ZONE 'UTC')`,
      `o."fallbackChannel" = 'ZNS'`,
      `o."fallbackChannel" = 'IN_APP_ONLY'`,
      `z."channel" = 'ZNS' AND z."status" = 'FAILED'`,
      `z."status" IN ('PENDING', 'RETRYING', 'SENT')`,
      `z."payload" ->> 'dedupeKey' = 'mss:' || o."eventId"`,
      `'mss:' || o."eventId" || ':failed:'`,
      `e."payload" ->> 'dedupeKey' = 'order-email:' || ord."code"`,
    ]) {
      expect(text).toContain(fragment);
    }

    // loại sự kiện có email
    expect(values).toEqual(expect.arrayContaining(['order.created', 'order.payment_confirmed']));
    expect(values).not.toContain('order.shipping');
    expect(values).not.toContain('order.delivered');
    // đơn còn hành trình
    for (const s of ['PENDING_PAYMENT', 'CONFIRMED', 'PACKED', 'SHIPPING']) expect(values).toContain(s);
    for (const s of ['CANCELLED', 'DELIVERED', 'RETURNED']) expect(values).not.toContain(s);
    // MSS đã/có thể đã gửi Zalo cho đơn thì không email
    expect(values).toEqual(expect.arrayContaining(['RESULT_SENT', 'RESULT_UNKNOWN']));
    // 4xx MSS có thể đã nhận (408/409/429) không tính là chắc chắn từ chối
    expect(values).toEqual(expect.arrayContaining([408, 409, 429]));
    // lý do bỏ qua mà khách đã nhận tin Zalo khác
    expect(values).toEqual(expect.arrayContaining(['superseded', 'out_of_order', 'duplicate_type', 'cancelled_before_sent']));
    // khoá chống gửi đôi email theo mẫu thật
    expect(values).toContain(ORDER_CONFIRM_EMAIL_TEMPLATE);
    // mốc giờ UTC tường minh: cửa sổ 24 giờ, hạn sống còn 15 phút, IN_APP chốt đủ 2 phút (giá trị cố định, không chỉ theo hằng của chính mã)
    expect(MSS_EMAIL_AFTER_ZNS_WINDOW_MS).toBe(24 * 3_600_000);
    expect(MSS_FALLBACK_ZNS_GRACE_MS).toBe(15 * 60_000);
    expect(MSS_EMAIL_IN_APP_RESCUE_AFTER_MS).toBe(2 * 60_000);
    expect(values).toContain(new Date(NOW - MSS_EMAIL_AFTER_ZNS_WINDOW_MS).toISOString());
    expect(values).toContain(new Date(NOW - MSS_FALLBACK_ZNS_GRACE_MS).toISOString());
    expect(values).toContain(new Date(NOW - MSS_EMAIL_IN_APP_RESCUE_AFTER_MS).toISOString());
    expect(values).toContain(50);
  });

  it('hết ngân sách 2 phút: dừng gửi email ở dòng kế', async () => {
    const { svc, email } = setup({ email: {}, rawRows: [{ id: 'r1' }, { id: 'r2' }, { id: 'r3' }] });
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValueOnce(1_000).mockReturnValue(1_000 + 120_001);
    await svc.emailRescueOnce(NOW);
    expect(email!.sendForEvent).not.toHaveBeenCalled();
  });
});

describe('MssOrderEventReconcileService: cron bọc lỗi, không ném và báo đúng kết cục', () => {
  const reports: CronRunReport[] = [];
  beforeEach(() => setCronRunSink({ record: (r) => void reports.push(r) }));
  afterEach(() => {
    setCronRunSink(undefined);
    reports.length = 0;
  });

  it('sweep: chưa cấu hình MSS mà không có gì làm → SKIPPED NOT_CONFIGURED (không tính là thành công)', async () => {
    const { svc } = setup({ configured: false });
    await svc.sweep();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ outcome: 'SKIPPED', skipReason: 'NOT_CONFIGURED', alertAfter: 3 });
  });

  it('sweep: đã cấu hình và không có gì làm → OK', async () => {
    const { svc } = setup({ configured: true });
    await svc.sweep();
    expect(reports[0]).toMatchObject({ outcome: 'OK' });
  });

  it('sweep: chưa cấu hình nhưng vẫn chạy được đường lui dở → không bị gắn SKIPPED', async () => {
    const { svc } = setup({ configured: false, unsettled: ['x'] });
    await svc.sweep();
    expect(reports[0]).toMatchObject({ outcome: 'OK' });
  });

  it('sweep: truy vấn lỗi → nuốt lỗi, ghi log error và báo ERRORS kèm câu lỗi (cron lượt kế vẫn chạy)', async () => {
    const { svc, findMany } = setup();
    findMany.mockReset();
    findMany.mockRejectedValue(new Error('db chết'));
    await expect(svc.sweep()).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(String(errorSpy.mock.calls[0]![0])).toBe('Quét bù tin đơn MSS lỗi: db chết');
    expect(reports[0]).toMatchObject({ outcome: 'ERRORS', errorCount: 1, errorLine: 'Quét bù tin đơn MSS lỗi: db chết' });
  });

  it('sweep: lỗi không phải Error vẫn thành chuỗi, không ném', async () => {
    const { svc, findMany } = setup();
    findMany.mockReset();
    findMany.mockRejectedValue('chuỗi lỗi');
    await expect(svc.sweep()).resolves.toBeUndefined();
    expect(String(errorSpy.mock.calls[0]![0])).toBe('Quét bù tin đơn MSS lỗi: chuỗi lỗi');
  });

  it('reconcile: chưa cấu hình MSS và không có dòng kẹt → SKIPPED NOT_CONFIGURED, KHÔNG hỏi MSS', async () => {
    const { svc, findMany, sender } = setup({ configured: false });
    findMany.mockReset();
    findMany.mockResolvedValue([]);
    await svc.reconcile();
    expect(reports[0]).toMatchObject({ outcome: 'SKIPPED', skipReason: 'NOT_CONFIGURED' });
    expect(sender.reconcileOne).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledTimes(1); // chỉ câu chốt dòng kẹt, không có câu hỏi MSS
  });

  it('reconcile: chưa cấu hình mà vẫn chốt được dòng kẹt → không SKIPPED và vẫn không hỏi MSS', async () => {
    const { svc, findMany, sender } = setup({ configured: false });
    findMany.mockReset();
    findMany.mockResolvedValueOnce([{ eventId: 'a' }]);
    await svc.reconcile();
    expect(reports[0]).toMatchObject({ outcome: 'OK' });
    expect(sender.applyResult).toHaveBeenCalledTimes(1);
    expect(sender.reconcileOne).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('reconcile: đã cấu hình → chốt dòng kẹt TRƯỚC rồi mới hỏi MSS', async () => {
    const { svc, findMany, sender } = setup({ configured: true });
    findMany.mockReset();
    findMany.mockResolvedValueOnce([{ eventId: 'stuck-1' }]).mockResolvedValueOnce([{ eventId: 'e1', orderCode: 'T1', eventType: 'order.created', expiresAt: new Date(NOW) }]);
    const order: string[] = [];
    sender.applyResult.mockImplementation(async () => (order.push('settle'), 'applied'));
    sender.reconcileOne.mockImplementation(async () => (order.push('ask'), 'applied'));
    await svc.reconcile();
    expect(order).toEqual(['settle', 'ask']);
    expect(reports[0]).toMatchObject({ outcome: 'OK' });
  });

  it('reconcile: lỗi giữa chừng → nuốt lỗi, ghi log error, báo ERRORS', async () => {
    const { svc, findMany } = setup({ configured: true });
    findMany.mockReset();
    findMany.mockRejectedValue(new Error('redis chết'));
    await expect(svc.reconcile()).resolves.toBeUndefined();
    expect(String(errorSpy.mock.calls[0]![0])).toBe('Đối soát tin đơn MSS lỗi: redis chết');
    expect(reports[0]).toMatchObject({ outcome: 'ERRORS', alertAfter: 3 });
  });
});
