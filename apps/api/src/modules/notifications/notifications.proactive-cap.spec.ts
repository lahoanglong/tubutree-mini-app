import { NotificationsService } from './notifications.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { ZnsClient } from '../integrations/zns/zns.client';
import type { AnalyticsEventsService } from '../analytics/analytics-events.service';
import type { SystemConfigService } from '../system-config/system-config.service';
import { isPreemptedZnsLog, proactiveDayKey } from './notification-proactive-cap';

// Giờ VN = UTC+7.
const AT_1200_VN = new Date('2026-11-17T05:00:00.000Z');
const AT_2059_VN = new Date('2026-11-17T13:59:00.000Z');
const AT_2130_VN = new Date('2026-11-17T14:30:00.000Z');
const AT_0759_VN = new Date('2026-11-17T00:59:00.000Z');

/** `perDay`: số đặt ở Cấu hình; `'default'` = chưa có dòng, dùng mặc định trong mã. */
function setup(opts: { mergedSources?: string[]; templateCode: string; capOn?: boolean; usedToday?: number; usedWeek?: number; pending?: unknown[]; noQueue?: boolean; perDay?: number | 'default' }) {
  let seq = 0;
  const create = jest.fn().mockImplementation(async () => ({ id: `log-${++seq}` }));
  const queryRaw = jest.fn().mockImplementation(async (strings: TemplateStringsArray) => {
    const sql = strings.join('?');
    if (sql.includes('SUM("count")')) return [{ day: opts.usedToday ?? 0, week: opts.usedWeek ?? opts.usedToday ?? 0 }];
    if (sql.includes('INSERT INTO "notification_proactive_counters"')) return [{ count: 1 }];
    return [];
  });
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = {
    notificationTemplate: {
      findUnique: jest.fn().mockResolvedValue({ code: opts.templateCode, channel: 'ZNS', bodyTemplate: 'x', zaloTemplateId: 'zt-1' }),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', phone: '0900000000', notifyPromo: true, notifyGarden: true, notifySocial: true }), findMany: jest.fn(async ({ where }: { where: { mergedIntoId: { in: string[] } } }) => (where.mergedIntoId.in.includes('u1') ? (opts.mergedSources ?? []).map((id) => ({ id })) : [])) },
    accountDeletionRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    notificationLog: {
      create,
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue(opts.pending ?? []),
      update: jest.fn(),
      updateMany,
    },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: queryRaw,
  } as Record<string, unknown>;
  prisma.$transaction = jest.fn((fn: (t: unknown) => unknown) => fn(prisma));
  const add = jest.fn().mockResolvedValue({});
  const remove = jest.fn().mockResolvedValue(1);
  const record = jest.fn().mockResolvedValue(undefined);
  // Trần 1 tin/ngày để mỗi ca thử cơ chế hết lượt bằng một tin có sẵn; mặc định 2 tin/ngày thử ở notifications.fatigue-guard.spec.
  const values: Record<string, unknown> = { 'notify.proactive_cap_enabled': opts.capOn ?? false };
  if (opts.perDay !== 'default') values['notify.proactive_per_day'] = opts.perDay ?? 1;
  const config = { get: async <T>(k: string, fb?: T): Promise<T> => (k in values ? (values[k] as T) : (fb as T)) } as unknown as SystemConfigService;
  const send = jest.fn().mockResolvedValue({ ok: true });
  const svc = new NotificationsService(
    prisma as unknown as PrismaService,
    { sendTemplate: send } as unknown as ZnsClient,
    { recordBestEffort: record } as unknown as AnalyticsEventsService,
    opts.noQueue ? undefined : ({ add, remove } as never),
    config,
  );
  const logs = (channel: string) => create.mock.calls.map((c) => c[0].data).filter((d) => d.channel === channel);
  const suppressed = () => record.mock.calls.map((c) => c[0]).filter((e) => e.eventName === 'notification_suppressed');
  return { svc, add, remove, send, prisma, queryRaw, updateMany, logs, suppressed };
}

describe('trần tin chủ động: cờ notify.proactive_cap_enabled tắt (mặc định)', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(AT_1200_VN));
  afterEach(() => jest.useRealTimers());

  it('tin chủ động gửi ZNS như cũ: không đếm, không đánh dấu payload, không ghi notification_suppressed', async () => {
    const t = setup({ templateCode: 'CART_ABANDONED', usedToday: 99 });
    await t.svc.notify('u1', 'CART_ABANDONED', { product: 'X' });
    expect(t.logs('ZNS')).toHaveLength(1);
    expect(t.logs('ZNS')[0].payload).not.toHaveProperty('proactive');
    expect(t.queryRaw).not.toHaveBeenCalled();
    expect(t.suppressed()).toEqual([]);
    expect(t.add).toHaveBeenCalledTimes(1);
  });
});

describe('trần tin chủ động: đếm cả bộ đếm của tài khoản đã gộp (C-T-NOTIFY-DEDUPE-ALL)', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(AT_1200_VN));
  afterEach(() => jest.useRealTimers());

  it('đọc bộ đếm ngày/tuần theo tập đích + nguồn (IN), ghi thêm vẫn vào đích', async () => {
    const t = setup({ templateCode: 'CART_ABANDONED', capOn: true, mergedSources: ['src1'] });
    await t.svc.notify('u1', 'CART_ABANDONED', { product: 'X' });
    const sumCall = t.queryRaw.mock.calls.find((c) => (c[0] as TemplateStringsArray).join('?').includes('SUM("count")'))!;
    const flat = sumCall.slice(1).flatMap((v: unknown) => (v && typeof v === 'object' && 'values' in (v as object) ? (v as { values: unknown[] }).values : [v]));
    expect(flat).toEqual(expect.arrayContaining(['u1', 'src1']));
    const insert = t.queryRaw.mock.calls.find((c) => (c[0] as TemplateStringsArray).join('?').includes('INSERT INTO "notification_proactive_counters"'))!;
    expect(insert.slice(1)[0]).toBe('u1');
  });

  it('không ai gộp vào: truy vấn đếm chỉ có đúng id đích', async () => {
    const t = setup({ templateCode: 'CART_ABANDONED', capOn: true });
    await t.svc.notify('u1', 'CART_ABANDONED', { product: 'X' });
    const sumCall = t.queryRaw.mock.calls.find((c) => (c[0] as TemplateStringsArray).join('?').includes('SUM("count")'))!;
    const flat = sumCall.slice(1).flatMap((v: unknown) => (v && typeof v === 'object' && 'values' in (v as object) ? (v as { values: unknown[] }).values : [v]));
    expect(flat).toContain('u1');
    expect(flat).not.toContain('src1');
  });
});

describe('trần tin chủ động: cờ bật', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(AT_1200_VN));
  afterEach(() => jest.useRealTimers());

  it('tin giao dịch không bao giờ bị trần, kể cả khi khách đã dùng hết lượt trong ngày', async () => {
    const t = setup({ templateCode: 'ORDER_CONFIRMED', capOn: true, usedToday: 5, usedWeek: 20 });
    await t.svc.notify('u1', 'ORDER_CONFIRMED', { order_code: 'T1' });
    expect(t.logs('ZNS')).toHaveLength(1);
    expect(t.logs('ZNS')[0].payload).not.toHaveProperty('proactive');
    expect(t.queryRaw).not.toHaveBeenCalled();
  });

  it('còn lượt: ghi log ZNS mang dấu ngày và nhóm, tăng bộ đếm', async () => {
    const t = setup({ templateCode: 'CART_ABANDONED', capOn: true });
    await t.svc.notify('u1', 'CART_ABANDONED', { product: 'X' });
    expect(t.logs('ZNS')[0].payload.proactive).toEqual({ dayKey: '2026-11-17', group: 'cart' });
    expect(t.queryRaw.mock.calls.some((c) => (c[0] as TemplateStringsArray).join('?').includes('INSERT INTO "notification_proactive_counters"'))).toBe(true);
  });

  it('hết lượt trong ngày: không ghi log ZNS, không xếp job; tin trong app vẫn lưu; ghi notification_suppressed lý do day_cap', async () => {
    const t = setup({ templateCode: 'CART_ABANDONED', capOn: true, usedToday: 1 });
    await t.svc.notify('u1', 'CART_ABANDONED', { product: 'X' });
    expect(t.logs('ZNS')).toEqual([]);
    expect(t.logs('INAPP')).toHaveLength(1);
    expect(t.add).not.toHaveBeenCalled();
    expect(t.suppressed()).toEqual([
      expect.objectContaining({ userId: 'u1', props: { templateCode: 'CART_ABANDONED', category: 'cart', reason: 'day_cap', channel: 'ZNS' } }),
    ]);
  });

  it('mặc định 2 tin/ngày: tin chủ động thứ 2 trong ngày vẫn đi Zalo, tin thứ 3 chỉ còn trong app (day_cap)', async () => {
    const second = setup({ templateCode: 'CART_ABANDONED', capOn: true, perDay: 'default', usedToday: 1 });
    await second.svc.notify('u1', 'CART_ABANDONED', { product: 'X' });
    expect(second.logs('ZNS')).toHaveLength(1);
    expect(second.add).toHaveBeenCalledTimes(1);

    const third = setup({ templateCode: 'CART_ABANDONED', capOn: true, perDay: 'default', usedToday: 2 });
    await third.svc.notify('u1', 'CART_ABANDONED', { product: 'X' });
    expect(third.logs('ZNS')).toEqual([]);
    expect(third.logs('INAPP')).toHaveLength(1);
    expect(third.add).not.toHaveBeenCalled();
    expect(third.suppressed()[0]!.props.reason).toBe('day_cap');
  });

  it('còn lượt ngày nhưng hết lượt tuần: lý do week_cap', async () => {
    const t = setup({ templateCode: 'REORDER_REMINDER', capOn: true, usedToday: 0, usedWeek: 4 });
    await t.svc.notify('u1', 'REORDER_REMINDER', { product: 'X' });
    expect(t.logs('ZNS')).toEqual([]);
    expect(t.suppressed()[0].props.reason).toBe('week_cap');
  });

  it('hết lượt nhưng có tin kém ưu tiên cùng ngày còn chờ: tin hàng về giành lượt, tin kia đóng FAILED kèm preemptedBy và gỡ job', async () => {
    const pending = [{ id: 'log-old', templateCode: 'COMMUNITY_POST_LIKED', sentAt: new Date(), payload: { data: {}, proactive: { dayKey: '2026-11-17', group: 'social' } } }];
    const t = setup({ templateCode: 'RESTOCK_AVAILABLE', capOn: true, usedToday: 1, pending });
    await t.svc.notify('u1', 'RESTOCK_AVAILABLE', { product: 'X' });
    expect(t.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'log-old', status: 'PENDING' },
        data: expect.objectContaining({ status: 'FAILED', payload: expect.objectContaining({ proactive: { dayKey: '2026-11-17', group: 'social', preemptedBy: 'RESTOCK_AVAILABLE' } }) }),
      }),
    );
    expect(t.remove).toHaveBeenCalledWith('zns-log-old');
    expect(t.logs('ZNS')).toHaveLength(1);
    expect(t.suppressed()).toEqual([expect.objectContaining({ props: expect.objectContaining({ templateCode: 'COMMUNITY_POST_LIKED', reason: 'preempted', category: 'social' }) })]);
  });

  it('tin cùng hoặc ưu tiên cao hơn đang chờ thì không bị giành: tin kém ưu tiên mới tới bị trần', async () => {
    const pending = [{ id: 'log-old', templateCode: 'CART_ABANDONED', sentAt: new Date(), payload: { data: {}, proactive: { dayKey: '2026-11-17', group: 'cart' } } }];
    const t = setup({ templateCode: 'COMMUNITY_POST_LIKED', capOn: true, usedToday: 1, pending });
    await t.svc.notify('u1', 'COMMUNITY_POST_LIKED', { actor: 'A' });
    expect(t.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'log-old', status: 'PENDING' } }));
    expect(t.logs('ZNS')).toEqual([]);
  });
});

describe('trần tin chủ động: ngày tính trần là ngày tin tới tay khách (giờ yên tĩnh 21:00–08:00)', () => {
  afterEach(() => jest.useRealTimers());

  it.each([
    ['20:59', '2026-11-17', AT_2059_VN],
    ['21:30 (dời sang 08:00 hôm sau)', '2026-11-18', AT_2130_VN],
    ['07:59 (dời sang 08:00 cùng ngày)', '2026-11-17', AT_0759_VN],
  ])('tin tạo lúc %s VN tính vào ngày %s', async (_label, dayKey, now) => {
    jest.useFakeTimers().setSystemTime(now);
    const t = setup({ templateCode: 'CART_ABANDONED', capOn: true });
    await t.svc.notify('u1', 'CART_ABANDONED', { product: 'X' });
    expect(t.logs('ZNS')[0].payload.proactive.dayKey).toBe(dayKey);
  });

  it('proactiveDayKey theo giờ VN, không theo UTC', () => {
    expect(proactiveDayKey(new Date('2026-11-17T16:59:00.000Z'))).toBe('2026-11-17');
    expect(proactiveDayKey(new Date('2026-11-17T17:00:00.000Z'))).toBe('2026-11-18');
  });
});

describe('deliverZns: log đã nhường lượt', () => {
  it('job tới hạn của log FAILED mang preemptedBy thì SKIPPED, không gọi Zalo', async () => {
    const sendTemplate = jest.fn();
    const payload = { data: {}, proactive: { dayKey: '2026-11-17', group: 'social', preemptedBy: 'RESTOCK_AVAILABLE' } };
    const prisma = {
      notificationLog: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findUnique: jest.fn().mockResolvedValue({ status: 'FAILED', payload }),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
    } as unknown as PrismaService;
    const svc = new NotificationsService(prisma, { sendTemplate } as unknown as ZnsClient, { recordBestEffort: jest.fn() } as never);
    const out = await svc.deliverZns({ notificationLogId: 'log-old', templateId: 'zt-1', templateData: {} }, false);
    expect(out).toBe('SKIPPED');
    expect(sendTemplate).not.toHaveBeenCalled();
    expect(isPreemptedZnsLog(payload)).toBe(true);
    expect(isPreemptedZnsLog({ data: {}, proactive: { dayKey: '2026-11-17', group: 'social' } })).toBe(false);
  });
});

describe('trần tin chủ động: không có hàng đợi (gửi ZNS ngay) và thứ tự đọc cấu hình trần (C-T-NOTIFY-FOLLOW)', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(AT_1200_VN));
  afterEach(() => jest.useRealTimers());

  it('không có queue, hết lượt: không gọi Zalo, ghi notification_suppressed day_cap, tin trong app vẫn lưu', async () => {
    const t = setup({ templateCode: 'CART_ABANDONED', capOn: true, usedToday: 1, noQueue: true });
    await t.svc.notify('u1', 'CART_ABANDONED', { product: 'X' });
    expect(t.send).not.toHaveBeenCalled();
    expect(t.logs('ZNS')).toEqual([]);
    expect(t.logs('INAPP')).toHaveLength(1);
    expect(t.suppressed()[0]!.props.reason).toBe('day_cap');
  });

  it('không có queue, còn lượt: giành lượt (tăng bộ đếm) TRƯỚC khi gọi Zalo, rồi ghi log ZNS SENT mang dấu nhóm', async () => {
    const t = setup({ templateCode: 'CART_ABANDONED', capOn: true, noQueue: true });
    await t.svc.notify('u1', 'CART_ABANDONED', { product: 'X' });
    const insertOrder = t.queryRaw.mock.invocationCallOrder[t.queryRaw.mock.calls.findIndex((c) => (c[0] as TemplateStringsArray).join('?').includes('INSERT INTO "notification_proactive_counters"'))]!;
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(insertOrder).toBeLessThan(t.send.mock.invocationCallOrder[0]!);
    expect(t.logs('ZNS')[0]).toMatchObject({ status: 'SENT', payload: expect.objectContaining({ proactive: { dayKey: '2026-11-17', group: 'cart' } }) });
  });

  it('tin giao dịch (không có trần nào áp): KHÔNG tìm họ tài khoản đã gộp (không truy vấn user.findMany)', async () => {
    const t = setup({ templateCode: 'ORDER_CONFIRMED', capOn: true });
    await t.svc.notify('u1', 'ORDER_CONFIRMED', { order_code: 'T1' });
    const findMany = (t.prisma.user as { findMany: jest.Mock }).findMany;
    expect(findMany).not.toHaveBeenCalled();
  });

  it('mẫu tin chủ động KHÔNG thuộc nhóm khuyến mãi, cờ trần tắt: KHÔNG tìm họ tài khoản đã gộp', async () => {
    const t = setup({ templateCode: 'RESTOCK_AVAILABLE', capOn: false });
    await t.svc.notify('u1', 'RESTOCK_AVAILABLE', { product: 'X' });
    expect((t.prisma.user as { findMany: jest.Mock }).findMany).not.toHaveBeenCalled();
  });

  it('trần tin chủ động bật: họ đã gộp tìm đúng một lần cho cả trần khuyến mãi lẫn trần tin chủ động', async () => {
    const t = setup({ templateCode: 'CART_ABANDONED', capOn: true, mergedSources: ['src1'] });
    await t.svc.notify('u1', 'CART_ABANDONED', { product: 'X' });
    const findMany = (t.prisma.user as { findMany: jest.Mock }).findMany;
    expect(findMany.mock.calls.filter(([a]) => a.where.mergedIntoId.in.includes('u1')).length).toBe(1);
  });
});
